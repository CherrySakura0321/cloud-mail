import { t } from '../i18n/i18n';
import { bodyLimit } from 'hono/body-limit';
import { protocol, challenge } from './oauth';
import { current, hash, audit, requireAccess } from './access';
import { catalog, validate } from './tools';
import { changes } from './mail';
import { eventMethod } from './events';
import { CallbackError } from './event-webhook';
import { one, run, day } from './schema';
import settingService from '../service/setting-service';
import BizError from '../error/biz-error';

const uri = 'cloudmail://inbox/new';
const modern = '2026-07-28',
	legacy = ['2025-11-25', '2025-06-18', '2025-03-26'];
const serverInfo = { name: 'Cloud Mail', version: '1.0.0' };
const jsonrpc = '2.0';
function failure(c, id, status, code, message) {
	if (status === 401) c.header('WWW-Authenticate', challenge(c));
	return c.json({ jsonrpc, id: id ?? null, error: { code, message } }, status);
}
const session = (c, a, s) => one(c, 'SELECT subscribed FROM agent_session WHERE id=? AND link=? AND expires>?', s, a.id, Date.now());
async function subscribe(c, a, s, listen) {
	if (!c.env.ws) return c.body(null, 405);
	// This internal socket only wakes the stream. Never pipe the hub payload to the client.
	const hub = c.env.ws.getByName(String(a.owner));
	const { webSocket: ws } = await hub.fetch(new Request('https://mail-ws/agent', { headers: { Upgrade: 'websocket' } }));
	if (!ws) return c.body(null, 503);
	const encoder = new TextEncoder();
	const _meta = listen ? { 'io.modelcontextprotocol/subscriptionId': listen.id } : undefined;
	let timer,
		closed = false;
	function close() {
		if (closed) return;
		closed = true;
		clearInterval(timer);
		ws.close(1000, 'done');
	}
	const body = new ReadableStream({
		start(controller) {
			const write = (line) => {
				if (!closed) controller.enqueue(encoder.encode(line));
			};
			const emit = (data) => write('event: message\ndata: ' + JSON.stringify({ jsonrpc, ...data }) + '\n\n');
			const end = () => {
				if (closed) return;
				if (listen) emit({ id: listen.id, result: { resultType: 'complete', _meta } });
				close();
				controller.close();
			};
			async function check(event) {
				try {
					const live = await current(c, a.digest);
					const state = listen || (await session(c, a, s));
					if (!state || live.ids.length !== a.ids.length || !a.ids.every((id) => live.ids.includes(id))) return end();
					if (!event) return write(': keep-alive\n\n');
					const data = JSON.parse(event.data);
					if (
						data.type === 'new_message' &&
						(listen || state.subscribed) &&
						live.ids.includes(data.accountId) &&
						(await one(
							c,
							'SELECT 1 FROM email WHERE email_id=? AND account_id=? AND user_id=? AND type=0 AND is_del=0 AND status!=6',
							data.emailId,
							data.accountId,
							a.owner,
						))
					) {
						emit({ method: 'notifications/resources/updated', params: { uri, _meta } });
					}
				} catch {
					end();
				}
			}
			ws.addEventListener('message', check);
			ws.addEventListener('close', end);
			ws.addEventListener('error', end);
			ws.accept();
			if (listen)
				emit({ method: 'notifications/subscriptions/acknowledged', params: { _meta, notifications: { resourceSubscriptions: [uri] } } });
			else write(': connected\n\n');
			timer = setInterval(() => check(), 25000);
		},
		cancel: close,
	});
	return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
}
protocol.use('/mcp', bodyLimit({ maxSize: 16 * 1024 * 1024 }));
protocol.all('/mcp', async (c) => {
	let id, actor, action;
	try {
		const bearer = /^Bearer ((?:cm|ca)_[a-f0-9]{64})$/i.exec(c.req.header('Authorization') || '');
		if (!bearer) return failure(c, null, 401, -32001, t('agent.connect'));
		await settingService.query(c);
		const a = (actor = await current(c, await hash(bearer[1])));
		const s = c.req.header('Mcp-Session-Id');
		const version = c.req.header('MCP-Protocol-Version');
		if (s && !(await session(c, a, s))) return c.body(null, 404);
		if (c.req.method === 'DELETE' && s) {
			await run(c, 'DELETE FROM agent_session WHERE id=? AND link=?', s, a.id);
			return c.body(null, 204);
		}
		if (c.req.method === 'GET' && s && version !== modern) return await subscribe(c, a, s);
		if (c.req.method !== 'POST') {
			c.header('Allow', 'POST');
			return c.body(null, 405);
		}
		if (!c.req.header('Content-Type')?.startsWith('application/json')) return c.body(null, 415);
		const msg = await c.req.json().catch(() => null);
		if (msg?.jsonrpc !== jsonrpc || typeof msg.method !== 'string') return failure(c, null, 400, -32600, t('agent.format'));
		const { method, params: p = {} } = msg;
		id = msg.id;
		const meta = p?._meta?.['io.modelcontextprotocol/protocolVersion'];
		const latest = meta !== undefined || version === modern;
		if (meta !== undefined && meta !== modern) return failure(c, id, 400, -32020, t('agent.headers'));
		if (latest) {
			const name = method === 'tools/call' ? p.name : method === 'resources/read' ? p.uri : null;
			if (meta !== version || c.req.header('Mcp-Method') !== method || (name && c.req.header('Mcp-Name') !== name))
				return failure(c, id, 400, -32020, t('agent.headers'));
		}
		if (version && ![modern, ...legacy].includes(version)) return failure(c, id, 400, -32000, t('agent.version'));
		if (id === undefined && method.startsWith('notifications/')) return c.body(null, 202);
		if (typeof id !== 'string' && !Number.isSafeInteger(id)) return failure(c, null, 400, -32600, t('agent.id'));
		const ok = (data) => c.json({ jsonrpc, id, result: latest ? { resultType: 'complete', ...data } : data });
		// Background refresh, pings and automatic discovery do not count as mailbox use.
		if (
			['tools/call', 'resources/read', 'resources/subscribe', 'subscriptions/listen'].includes(method) &&
			Date.now() - (a.used || 0) > 30000
		) {
			await run(c, 'UPDATE agent_link SET used=? WHERE id=? AND revoked=0', Date.now(), a.id);
		}
		const instructions = t('agent.instructions');
		const capabilities = { tools: {}, resources: { subscribe: !!c.env.ws }, events: {} };
		if (method === 'server/discover' && latest)
			return ok({ supportedVersions: [modern], capabilities, _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo }, instructions });
		if (method === 'initialize' && !latest) {
			const sid = crypto.randomUUID();
			await run(c, 'INSERT INTO agent_session(id,link,expires) VALUES(?,?,?)', sid, a.id, Date.now() + day);
			c.header('Mcp-Session-Id', sid);
			return ok({
				protocolVersion: legacy.includes(p.protocolVersion) ? p.protocolVersion : legacy[0],
				serverInfo,
				capabilities,
				instructions,
			});
		}
		if (!latest && !s) return failure(c, id, 400, -32600, t('agent.init'));
		if (['events/list', 'events/subscribe', 'events/unsubscribe'].includes(method)) {
			action = method;
			const result = await eventMethod(c, a, method, p);
			await audit(c, a.owner, a.id, action);
			return ok(result);
		}
		if (method === 'ping') return ok({});
		if (method === 'resources/list') return ok({ resources: [{ name: t('agent.resource'), uri, mimeType: 'application/json' }] });
		if (method === 'resources/templates/list') return ok({ resourceTemplates: [] });
		if (method === 'subscriptions/listen' && latest) {
			requireAccess(Array.isArray(p.notifications?.resourceSubscriptions) && p.notifications.resourceSubscriptions.includes(uri));
			return await subscribe(c, a, null, msg);
		}
		if (method === 'resources/read') {
			requireAccess(p.uri === uri);
			action = 'resources/read';
			const { list } = await changes(c, a);
			await audit(c, a.owner, a.id, action);
			return ok({ contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(list) }] });
		}
		if (!latest && ['resources/subscribe', 'resources/unsubscribe'].includes(method)) {
			requireAccess(p.uri === uri && c.env.ws);
			await run(c, 'UPDATE agent_session SET subscribed=? WHERE id=? AND link=?', +(method === 'resources/subscribe'), s, a.id);
			return ok({});
		}
		const tools = catalog(c, a);
		if (method === 'tools/list') return ok({ tools: Array.from(tools.values(), (t) => t.info) });
		if (method !== 'tools/call') return failure(c, id, 200, -32601, t('agent.missing'));
		const tool = tools.get(p.name);
		action = tool ? tool.info.name : 'denied';
		requireAccess(tool);
		validate(tool.info, p.arguments ?? {});
		const result = await tool.call(p.arguments ?? {});
		await audit(c, a.owner, a.id, action);
		return ok({ content: [{ type: 'text', text: JSON.stringify(result) }] });
	} catch (err) {
		if (action && actor) await audit(c, actor.owner, actor.id, action, 'failed').catch(() => {});
		if (err instanceof CallbackError)
			return c.json({
				jsonrpc,
				id,
				error: {
					code: -32015,
					message: t(err.reason === 'unavailable' ? 'agent.eventsUnavailable' : 'agent.callback'),
					data: { reason: err.reason },
				},
			});
		const status = err instanceof BizError ? ([401, 403].includes(err.code) ? err.code : 400) : 500;
		if (action && status === 400 && err instanceof BizError && err.code !== 400) {
			return c.json({
				jsonrpc,
				id,
				result: {
					...(c.req.header('MCP-Protocol-Version') === modern ? { resultType: 'complete' } : {}),
					isError: true,
					content: [{ type: 'text', text: err.message }],
				},
			});
		}
		return failure(c, id, status, -32000, err instanceof BizError ? err.message : t('agent.failed'));
	}
});
export { protocol };
