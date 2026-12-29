import { t, translateRequest } from '../i18n/i18n';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { audit, createLink, hash, issuer, label, random, recheckStreams, requireAccess } from './access';
import { day, one, run } from './schema';
import settingService from '../service/setting-service';

export const protocol = new Hono();
const scope = 'mcp';
const protectedPath = '/.well-known/oauth-protected-resource/mcp';
const authPath = '/.well-known/oauth-authorization-server';
const error = (c, code = 'invalid_request') => c.json({ error: code }, 400);
protocol.use('*', (c, next) => translateRequest(c, next));
protocol.onError((_, c) => error(c));
protocol.use('*', cors({ exposeHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'MCP-Protocol-Version'] }));
protocol.use('*', async (c, next) => {
	c.header('Cache-Control', 'no-store');
	c.header('Referrer-Policy', 'no-referrer');
	if (c.req.path === '/mcp' && c.req.header('origin') && c.req.header('origin') !== issuer(c)) return c.body(null, 403);
	await next();
});
protocol.use('/oauth/*', bodyLimit({ maxSize: 16384 }));
protocol.get(protectedPath, (c) =>
	c.json({
		resource: issuer(c) + '/mcp',
		authorization_servers: [issuer(c)],
		scopes_supported: [scope],
		bearer_methods_supported: ['header'],
	}),
);
export const challenge = (c) => 'Bearer resource_metadata="' + issuer(c) + protectedPath + '", scope="mcp"';
protocol.get(authPath, (c) => {
	const base = issuer(c);
	return c.json({
		issuer: base,
		authorization_endpoint: base + '/oauth/authorize',
		token_endpoint: base + '/oauth/token',
		registration_endpoint: base + '/oauth/register',
		revocation_endpoint: base + '/oauth/revoke',
		response_types_supported: ['code'],
		grant_types_supported: ['authorization_code', 'refresh_token'],
		token_endpoint_auth_methods_supported: ['none'],
		code_challenge_methods_supported: ['S256'],
		scopes_supported: [scope],
		authorization_response_iss_parameter_supported: true,
		client_id_metadata_document_supported: !!c.env.mcp_metadata_origins?.length,
	});
});
function validRedirect(value) {
	if (typeof value !== 'string' || value.length > 2048 || /[\s#\\]/.test(value)) return false;
	const u = new URL(value);
	return (
		!['code', 'error', 'state', 'iss'].some((k) => u.searchParams.has(k)) &&
		!u.username &&
		!u.password &&
		(u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
	);
}
function metadata(p, id) {
	requireAccess(
		Array.isArray(p.redirect_uris) && p.redirect_uris.length > 0 && p.redirect_uris.length <= 10 && p.redirect_uris.every(validRedirect),
	);
	return {
		client_id: id,
		client_name: label(p.client_name || 'MCP'),
		redirect_uris: p.redirect_uris,
		token_endpoint_auth_method: 'none',
		grant_types: ['authorization_code', 'refresh_token'],
		response_types: ['code'],
	};
}
// Public native clients use PKCE. Only fetch identity documents on operator-approved origins.
async function client(c, id) {
	const registered = c.env.mcp_clients?.find((x) => x.client_id === id);
	if (registered) return metadata(registered, id);
	if (id.startsWith('https://')) {
		const url = new URL(id);
		requireAccess(
			!url.username &&
				!url.password &&
				!url.hash &&
				url.pathname !== '/' &&
				Array.isArray(c.env.mcp_metadata_origins) &&
				c.env.mcp_metadata_origins.includes(url.origin),
		);
		const resp = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4000) });
		requireAccess(resp.ok && Number(resp.headers.get('content-length') || 0) <= 16384);
		const reader = resp.body.getReader();
		let data = '',
			n = 0;
		const decoder = new TextDecoder();
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			n += value.length;
			if (n > 16384) {
				await reader.cancel();
				throw Error();
			}
			data += decoder.decode(value, { stream: true });
		}
		const p = JSON.parse(data + decoder.decode());
		requireAccess(p.client_id === id);
		return metadata(p, id);
	}
	const row = await one(c, 'SELECT metadata FROM agent_client WHERE id=? AND expires>?', id, Date.now());
	requireAccess(row);
	return JSON.parse(row.metadata);
}
protocol.use('/oauth/*', async (c, next) => {
	await settingService.query(c);
	await next();
});
protocol.post('/oauth/register', async (c) => {
	const info = metadata(await c.req.json(), crypto.randomUUID());
	await run(c, 'INSERT INTO agent_client VALUES(?,?,?)', info.client_id, JSON.stringify(info), Date.now() + 365 * day);
	return c.json(info, 201);
});
function unique(params) {
	const data = Object.fromEntries(params);
	requireAccess(Object.keys(data).length === params.size);
	return data;
}
protocol.get('/oauth/authorize', async (c) => {
	const p = unique(new URL(c.req.url).searchParams);
	const info = await client(c, p.client_id);
	if (
		!info.redirect_uris.includes(p.redirect_uri) ||
		p.resource !== issuer(c) + '/mcp' ||
		p.response_type !== 'code' ||
		p.code_challenge_method !== 'S256' ||
		!/^[\w-]{43}$/.test(p.code_challenge || '') ||
		(p.scope && p.scope !== scope) ||
		c.req.url.length > 8192
	)
		return error(c);
	const id = random();
	await run(
		c,
		'INSERT INTO agent_flow VALUES(?,?,?,NULL)',
		await hash(id),
		JSON.stringify({
			client_id: p.client_id,
			redirect_uri: p.redirect_uri,
			state: p.state,
			code_challenge: p.code_challenge,
			iss: issuer(c),
			name: info.client_name,
		}),
		Date.now() + 600000,
	);
	return c.redirect('/agent-consent?flow=' + id, 302);
});

export async function consent(c, p) {
	const id = await hash(p.flow);
	const row = await one(c, `SELECT data FROM agent_flow WHERE id=? AND link IS NULL AND expires>?`, id, Date.now());
	requireAccess(row, t('agent.flow'), 400);
	const data = JSON.parse(row.data);
	requireAccess(data.iss === issuer(c));
	const { client_id, name, redirect_uri, state } = data;
	if (p.allow === undefined) return { name, client_id, redirect_uri };
	requireAccess(await one(c, 'DELETE FROM agent_flow WHERE id=? RETURNING id', id));
	const url = new URL(redirect_uri);
	if (p.allow === true) {
		const code = random();
		await createLink(c, p, { code, name, client_id, data });
		url.searchParams.set('code', code);
	} else url.searchParams.set('error', 'access_denied');
	if (state !== undefined) url.searchParams.set('state', state);
	url.searchParams.set('iss', issuer(c));
	return { redirect: url.href };
}

const form = async (c) => unique(new URLSearchParams(await c.req.text()));
protocol.post('/oauth/token', async (c) => {
	const p = await form(c),
		now = Date.now();
	if (p.resource !== issuer(c) + '/mcp' || !p.client_id || p.client_secret || (p.scope && p.scope !== scope))
		return error(c, 'invalid_target');
	const access_token = 'ca_' + random(),
		refresh_token = 'cr_' + random(),
		expires_in = 900;
	let where, value;
	if (p.grant_type === 'authorization_code') {
		if (!p.code || !/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier || '')) return error(c, 'invalid_grant');
		const row = await one(
			c,
			'DELETE FROM agent_flow WHERE id=? AND expires>? AND link IS NOT NULL RETURNING data,link',
			await hash(p.code),
			now,
		);
		if (!row) return error(c, 'invalid_grant');
		const data = JSON.parse(row.data);
		if (
			data.iss !== issuer(c) ||
			data.redirect_uri !== p.redirect_uri ||
			data.client_id !== p.client_id ||
			data.code_challenge !== (await hash(p.code_verifier))
		)
			return error(c, 'invalid_grant');
		where = 'id=? AND digest IS NULL';
		value = row.link;
	} else if (p.grant_type === 'refresh_token' && p.refresh_token) {
		where = 'refresh=?';
		value = await hash(p.refresh_token);
	} else return error(c, 'unsupported_grant_type');
	const link = await one(
		c,
		`UPDATE agent_link SET digest=?,refresh=?,expires=? WHERE ${where}
 AND client=? AND issuer=? AND kind='oauth' AND revoked=0 AND coalesce(used,created)>?
 AND agent IN (SELECT a.id FROM agent a JOIN user u ON a.owner=u.user_id WHERE a.disabled=0 AND u.status=0 AND u.is_del=0 AND (a.site=0 OR u.email=?)
 AND EXISTS (SELECT 1 FROM agent_scope g JOIN account m ON m.account_id=g.account
 WHERE g.agent=a.id AND m.user_id=a.owner AND m.is_del=0 AND m.status=0
 AND g.account IN (SELECT value FROM json_each(agent_link.accounts))))
 RETURNING id`,
		await hash(access_token),
		await hash(refresh_token),
		now + expires_in * 1000,
		value,
		p.client_id,
		issuer(c),
		now - 30 * day,
		c.env.admin || '',
	);
	if (!link) return error(c, 'invalid_grant');
	return c.json({ access_token, refresh_token, expires_in, scope, token_type: 'Bearer' });
});
protocol.post('/oauth/revoke', async (c) => {
	const p = await form(c);
	if (!p.token) return error(c);
	const digest = await hash(p.token);
	const row = await one(
		c,
		`UPDATE agent_link SET revoked=1 WHERE kind='oauth' AND issuer=? AND client=? AND (digest=? OR refresh=?) RETURNING id,agent`,
		issuer(c),
		p.client_id || '',
		digest,
		digest,
	);
	if (row) {
		const a = await one(c, 'SELECT owner FROM agent WHERE id=?', row.agent);
		if (a) {
			await audit(c, a.owner, row.id, 'disconnect');
			await recheckStreams(c, a.owner);
		}
	}
	return c.body(null, 200);
});
