// node test/agent-sdk-smoke.mjs <wrangler dry-run index.js> <directory containing @modelcontextprotocol/sdk>
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const sdk = (path) => import(pathToFileURL(resolve(process.argv[3], '@modelcontextprotocol/sdk/dist/esm', path + '.js')));
const { Client } = await sdk('client/index');
const { StreamableHTTPClientTransport } = await sdk('client/streamableHttp');
const { ResourceUpdatedNotificationSchema } = await sdk('types');
const scriptPath = resolve(process.argv[2]);
const callbacks = [];
const bothCallbacks = Promise.withResolvers();
const callback = 'https://chat.example.test/callback';
const outbound = [];
const options = {
	host: '127.0.0.1',
	port: 0,
	telemetry: { enabled: false },
	scriptPath,
	modules: true,
	modulesRoot: dirname(scriptPath),
	compatibilityDate: '2026-12-07',
	compatibilityFlags: ['nodejs_als'],
	d1Databases: ['db'],
	kvNamespaces: ['kv'],
	durableObjects: { ws: { className: 'MailHub', useSQLite: true } },
	bindings: {
		password: 'isolated-password',
		admin: 'admin@example.test',
		jwt_secret: 'isolated-worker',
		domain: ['example.test'],
		mcp_events: { network: 'cloudflare', hosts: ['chat.example.test'] },
	},
	async outboundService(request) {
		outbound.push(request.url);
		if (request.url === callback + '/redirect') return Response.redirect('https://blocked.example.test/', 307);
		if (request.url !== callback || request.method !== 'POST' || request.headers.has('authorization'))
			return new Response(null, { status: 403 });
		const raw = await request.text();
		const mid = request.headers.get('webhook-id');
		const ts = request.headers.get('webhook-timestamp');
		const signature = createHmac('sha256', Buffer.alloc(32, 1))
			.update(mid + '.' + ts + '.' + raw)
			.digest('base64');
		if (request.headers.get('webhook-signature') !== 'v1,' + signature) return new Response(null, { status: 401 });
		const message = JSON.parse(raw);
		if (message.type === 'verification') return Response.json({ challenge: message.challenge });
		if (message.eventId !== mid || message.name !== 'mail.received') return new Response(null, { status: 400 });
		callbacks.push(request.headers.get('X-MCP-Subscription-Id'));
		if (callbacks.length === 2) bothCallbacks.resolve();
		return new Response(null, { status: 204 });
	},
};
const mf = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);
const clients = [];
let browserSocket;
try {
	const base = (await mf.ready).origin,
		url = new URL('/mcp', base);
	const db = await mf.getD1Database('db');
	let token;
	async function web(path, body) {
		const r = await fetch(base + '/api/' + path, {
			method: body ? 'POST' : 'GET',
			headers: { Authorization: token || '', 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		});
		const data = await r.json();
		assert.equal(data.code, 200, path + ' ' + data.message);
		return data.data;
	}
	const login = { email: 'admin@example.test', password: 'isolated-password' };
	await web('setting/websiteConfig');
	token = (await web('login', login)).token;
	const { accounts } = await web('agent/list');
	const accountId = accounts[0].id;
	const agent = (await web('agent/create', { name: 'Mobile', accounts: [accountId] })).id;
	const grant = { agent, accounts: [accountId] };
	const key = await web('agent/link', { ...grant, label: 'Desktop' });
	let info, tokens, authUrl, verifier;
	const redirectUrl = 'http://127.0.0.1:7654/callback';
	const provider = {
		redirectUrl,
		clientMetadata: {
			client_name: 'SDK',
			redirect_uris: [redirectUrl],
			grant_types: ['authorization_code', 'refresh_token'],
			response_types: ['code'],
			token_endpoint_auth_method: 'none',
		},
		clientInformation: () => info,
		saveClientInformation: (v) => {
			info = v;
		},
		tokens: () => tokens,
		saveTokens: (v) => {
			tokens = v;
		},
		redirectToAuthorization: (v) => {
			authUrl = v;
		},
		saveCodeVerifier: (v) => {
			verifier = v;
		},
		codeVerifier: () => verifier,
		state: () => 'example-state',
	};
	async function connect(oauth) {
		const transport = new StreamableHTTPClientTransport(
			url,
			oauth ? { authProvider: provider } : { requestInit: { headers: { Authorization: 'Bearer ' + key.token } } },
		);
		const client = new Client({ name: 'local-sdk', version: '1.0' });
		clients.push(client);
		if (oauth) {
			await assert.rejects(client.connect(transport));
			assert.equal(authUrl.origin, base);
			const wrong = new URL(authUrl);
			wrong.searchParams.set('redirect_uri', 'https://wrong.invalid/');
			assert.equal((await fetch(wrong, { redirect: 'manual' })).status, 400);
			for (const allow of [false, true]) {
				const res = await fetch(authUrl, { redirect: 'manual' });
				assert.equal(res.status, 302);
				const flow = new URL(res.headers.get('location'), base).searchParams.get('flow');
				assert.equal((await web('agent/consent', { flow })).name, 'SDK');
				const { redirect } = await web('agent/consent', { flow, allow, ...grant });
				const params = new URL(redirect).searchParams;
				assert.equal(params.get('state'), 'example-state');
				if (!allow) assert.equal(params.get('error'), 'access_denied');
				else await transport.finishAuth(params.get('code'));
			}
			await client.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
		} else await client.connect(transport);
		assert.ok((await client.listTools()).tools.some((t) => t.name === 'mail_changes'));
		return client;
	}
	const first = await connect(false),
		second = await connect(true);
	console.log('PASS SDK Token + OAuth discovery, DCR, redirect, cancel, PKCE and tools/list');
	async function subscribe(auth) {
		const headers = { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' };
		async function rpc(method, params = {}, rejected = false) {
			const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 8, method, params }) });
			if (method === 'initialize') headers['Mcp-Session-Id'] = res.headers.get('Mcp-Session-Id');
			const reply = await res.json();
			if (rejected) {
				assert.equal(reply.error?.code, -32015);
				return;
			}
			assert.ok(reply.result, JSON.stringify(reply.error));
			return reply.result;
		}
		assert.deepEqual((await rpc('initialize', { protocolVersion: '2025-11-25' })).capabilities.events, {});
		const { events } = await rpc('events/list');
		const delivery = { mode: 'webhook', url: callback, secret: 'whsec_' + Buffer.alloc(32, 1).toString('base64') };
		if (!outbound.length) {
			for (const target of ['https://blocked.example.test/', callback + '/redirect']) {
				await rpc('events/subscribe', { name: events[0].name, arguments: { accountId }, delivery: { ...delivery, url: target } }, true);
			}
			assert.deepEqual(outbound, [callback + '/redirect']);
			console.log('PASS direct fetch blocks unlisted destinations and never follows a 307');
		}
		return (
			await rpc('events/subscribe', {
				name: events[0].name,
				arguments: { accountId },
				delivery,
			})
		).id;
	}
	const links = [await subscribe(key.token), await subscribe(tokens.access_token)];
	assert.notEqual(...links);
	const uri = (await first.listResources()).resources[0].uri;
	const received = [0, 0];
	for (const [i, client] of [first, second].entries()) {
		client.setNotificationHandler(ResourceUpdatedNotificationSchema, (n) => {
			if (n.params.uri === uri) received[i]++;
		});
		await client.subscribeResource({ uri });
	}
	await db.prepare('UPDATE setting SET send=0').run();
	const kv = await mf.getKVNamespace('kv');
	const stored = await kv.list();
	for (const { name } of stored.keys) if (name.toLowerCase().includes('setting')) await kv.delete(name);
	async function send() {
		await web('email/send', {
			accountId,
			subject: 'Local',
			receiveEmail: [login.email],
			ccEmail: [],
			bccEmail: [],
			text: 'local',
			content: 'local',
			attachments: [],
		});
	}
	browserSocket = new WebSocket(base.replace('http:', 'ws:') + '/realtime?token=' + encodeURIComponent(token));
	await new Promise((resolve, reject) => {
		browserSocket.onopen = resolve;
		browserSocket.onerror = () => reject(Error('WebSocket handshake failed'));
	});
	const browserNotice = Promise.race([
		new Promise((resolve) => {
			browserSocket.onmessage = (e) => resolve(JSON.parse(e.data));
		}),
		new Promise((_, reject) => setTimeout(() => reject(Error('No browser notice')), 4000).unref()),
	]);
	await send();
	assert.equal((await browserNotice).accountId, accountId);
	browserSocket.close();
	console.log('PASS browser realtime WebSocket alongside MCP subscriptions');
	await Promise.race([
		bothCallbacks.promise,
		new Promise((_, reject) => setTimeout(() => reject(Error('Missing MailHub event')), 10000).unref()),
	]);
	assert.deepEqual(received, [1, 1]);
	assert.deepEqual([...callbacks].sort(), [...links].sort());
	console.log('PASS Token and OAuth received one signed MCP event each through MailHub');
	await first.close();
	await db
		.prepare(
			`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<56) INSERT INTO email(user_id,account_id,subject) SELECT 1,?,'offline' FROM n`,
		)
		.bind(accountId)
		.run();
	const reconnected = await connect(false);
	for (const client of [reconnected, second]) {
		let ack,
			total = 0;
		for (let n = 0; n < 4; n++) {
			const res = JSON.parse((await client.callTool({ name: 'mail_changes', arguments: ack ? { ack } : {} })).content[0].text);
			total += res.list.length;
			ack = res.ack;
			if (!ack) break;
		}
		assert.equal(total, 57);
		assert.equal(ack, null);
	}
	console.log('PASS real MailHub updates and independent 57-message catch-up after reconnect');
	const previous = tokens.refresh_token;
	await db.prepare("UPDATE agent_link SET expires=0 WHERE kind='oauth'").run();
	await second.listTools();
	assert.notEqual(tokens.refresh_token, previous);
	assert.equal(await subscribe(tokens.access_token), links[1]);
	const revoke = await fetch(base + '/oauth/revoke', {
		method: 'POST',
		body: new URLSearchParams({ client_id: info.client_id, token: tokens.refresh_token }),
	});
	assert.equal(revoke.status, 200);
	assert.equal((await db.prepare('SELECT count(*) n FROM agent_event').first()).n, 1);
	const status = async (value) => (await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + value } })).status;
	assert.equal(await status(tokens.access_token), 401);
	assert.equal(await status(token), 401);
	// 2026 transport uses a POST-scoped event stream instead of SDK 1.x GET.
	const version = '2026-07-28';
	const signal = AbortSignal.timeout(10000);
	const listen = await fetch(url, {
		method: 'POST',
		signal,
		headers: {
			Authorization: 'Bearer ' + key.token,
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
			'Mcp-Method': 'subscriptions/listen',
			'MCP-Protocol-Version': version,
		},
		body: JSON.stringify({
			jsonrpc: '2.0',
			id: 777,
			method: 'subscriptions/listen',
			params: {
				_meta: {
					'io.modelcontextprotocol/protocolVersion': version,
					'io.modelcontextprotocol/clientInfo': { name: 'smoke', version: '1' },
					'io.modelcontextprotocol/clientCapabilities': {},
				},
				notifications: { resourceSubscriptions: [uri] },
			},
		}),
	});
	assert.equal(listen.status, 200);
	const reader = listen.body.pipeThrough(new TextDecoderStream()).getReader();
	let pending = '';
	async function event() {
		while (!pending.includes('\n\n')) {
			const { done, value } = await reader.read();
			assert.ok(!done);
			pending += value;
		}
		const i = pending.indexOf('\n\n'),
			frame = pending.slice(0, i);
		pending = pending.slice(i + 2);
		return JSON.parse(frame.split('data: ')[1]);
	}
	const ack = await event();
	assert.equal(ack.method, 'notifications/subscriptions/acknowledged');
	assert.equal(ack.params._meta['io.modelcontextprotocol/subscriptionId'], 777);
	await send();
	const notification = await event();
	assert.equal(notification.params.uri, uri);
	assert.ok(!JSON.stringify(notification).includes('Local'));
	await web('agent/change', { agent, action: 'remove', account: accountId });
	assert.equal((await db.prepare('SELECT count(*) n FROM agent_event').first()).n, 0);
	assert.equal((await event()).result.resultType, 'complete');
	assert.equal(await status(key.token), 403);
	await reader.cancel();
	console.log(
		'PASS modern subscription acknowledgement and closure on address withdrawal, remaining client still worked after OAuth revocation',
	);
	await web('agent/change', { agent, action: 'disconnect', link: key.id });
	assert.equal(await status(key.token), 401);
	console.log('PASS SDK automatic refresh, rotation, revocation and session separation');
} finally {
	browserSocket?.close();
	for (const c of clients) await c.close().catch(() => {});
	await mf.dispose();
}
