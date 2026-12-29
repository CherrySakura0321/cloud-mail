import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const name = 'mail.received',
	url = 'https://chat.example.test/secret-path?private=1';
const secret = (n) => 'whsec_' + Buffer.alloc(32, n).toString('base64');
const event = (app, accountId = 1, options = {}, method = 'events/subscribe') =>
	app.rpc(method, name, { accountId }, undefined, 'zh', { delivery: { mode: 'webhook', url, secret: secret(1) }, ...options });
const signature = (packet, n) => {
	const h = packet.headers;
	return (
		'v1,' +
		createHmac('sha256', Buffer.alloc(32, n))
			.update(h['webhook-id'] + '.' + h['webhook-timestamp'] + '.' + packet.body)
			.digest('base64')
	);
};

async function scenario(t, setup) {
	const f = await setup(t);
	const { enqueueEvents, drainEvents } = await import('../src/agent/event-queue.js');
	const { env, db } = f;
	const storage = {
		async put(k, v) {
			this[k] = v;
		},
		async getAlarm() {
			return this.alarm;
		},
		async setAlarm(at) {
			this.alarm = at;
		},
	};
	const hub = { env, ctx: { storage } };
	const inbox = [],
		calls = [];
	env.mcp_events = { network: 'cloudflare', hosts: ['chat.example.test'] };
	env.ws = {
		getByName: (key) => ({
			async notify(p, incoming) {
				if (key === '1' && incoming) {
					inbox.push(p);
					await enqueueEvents(hub, p);
				}
			},
		}),
	};
	const mock = { status: 204 };
	t.mock.method(globalThis, 'fetch', async (target, opts) => {
		const { headers, body } = opts;
		const packet = { headers, body, target, redirect: opts.redirect, method: opts.method };
		calls.push(packet);
		if (target !== url || opts.redirect !== 'manual') throw Error('Unexpected outbound request');
		const signatures = headers['webhook-signature'].split(' ');
		if (![1, 2].some((key) => signatures.includes(signature(packet, key)))) return new Response(null, { status: 401 });
		const message = JSON.parse(body);
		if (mock.respond) return mock.respond(message);
		if (message.type === 'verification') return Response.json({ challenge: mock.echo ?? message.challenge });
		return new Response(null, { status: mock.status });
	});
	const send = async (to = 'one@example.test') => {
		const work = [];
		const { email } = await import('../src/email/email.js');
		await email(
			{
				from: 'outside@example.test',
				to,
				raw: new TextEncoder().encode('To: ' + to + '\r\nSubject: private subject\r\n\r\nprivate body\r\n'),
				setReject(reason) {
					assert.fail(reason);
				},
			},
			env,
			{ waitUntil: (p) => work.push(p) },
		);
		await Promise.all(work);
		return inbox.at(-1);
	};
	const drain = async () => {
		storage.alarm = null;
		await drainEvents(hub, 1);
	};
	const retry = async () => {
		db.exec('UPDATE agent_event_job SET due=0 WHERE due IS NOT NULL');
		await drain();
	};
	return { ...f, send, drain, retry, mock, calls, storage, duplicate: (p) => enqueueEvents(hub, p) };
}

export function testEvents(setup) {
	test('MCP Events fails closed without a deployed policy, including stale challenges and retries', async (t) => {
		const { grant, env, calls, send, drain, retry, mock } = await scenario(t, setup);
		const app = await grant();
		const policy = env.mcp_events;
		for (const value of [
			undefined,
			{ hosts: policy.hosts },
			{ network: 'local', hosts: policy.hosts },
			{ network: 'cloudflare', hosts: ['*'] },
			JSON.stringify(policy),
		]) {
			env.mcp_events = value;
			assert.equal((await event(app)).failure.data.reason, 'unavailable');
		}
		env.mcp_events = policy;
		for (const target of [
			'https://chat.example.test.other.test/',
			'https://sub.chat.example.test/',
			'https://chat.example.test:444/',
			'https://other.test/?chat.example.test',
		]) {
			const r = await event(app, 1, { delivery: { url: target, mode: 'webhook', secret: secret(1) } });
			assert.equal(r.failure.data.reason, 'invalid_url');
		}
		assert.equal(calls.length, 0);
		assert.ok((await event(app)).data.id);
		mock.status = 503;
		await send();
		await drain();
		assert.equal(calls.length, 2);
		env.mcp_events = { network: 'cloudflare', hosts: ['another.example.test'] };
		assert.equal((await event(app)).failure.data.reason, 'invalid_url');
		await retry();
		await send();
		await drain();
		assert.equal(calls.length, 2);
		delete env.mcp_events;
		assert.equal((await event(app, 1, {}, 'events/unsubscribe')).status, 200);
	});

	test('MCP Events limits the verification response and never forwards redirects or credentials', async (t) => {
		const { grant, calls, mock, send, drain } = await scenario(t, setup);
		const app = await grant();
		for (const respond of [
			() => Response.redirect('https://other.example.test', 302),
			() => new Response('not JSON'),
			({ challenge }) => Response.json({ challenge, padding: 'x'.repeat(4096) }),
			({ challenge }) => Response.json({ challenge }, { status: 403 }),
		]) {
			mock.respond = respond;
			assert.equal((await event(app)).failure.data.reason, 'challenge_failed');
		}
		mock.respond = () => {
			throw Error(url);
		};
		const response = await event(app);
		assert.equal(response.failure.data.reason, 'timeout');
		assert.ok(!JSON.stringify(response).includes('secret-path'));
		delete mock.respond;
		assert.ok((await event(app)).data.id);
		await send();
		await drain();
		assert.equal(calls.length, 7);
		for (const call of calls) {
			assert.equal(call.target, url);
			assert.equal(call.method, 'POST');
			assert.equal(call.redirect, 'manual');
			assert.deepEqual(Object.keys(call.headers).sort(), [
				'Content-Type',
				'X-MCP-Subscription-Id',
				'webhook-id',
				'webhook-signature',
				'webhook-timestamp',
			]);
			assert.equal(call.headers['Content-Type'], 'application/json');
			for (const value of [url, secret(1), app.token, 'private body']) assert.ok(!call.body.includes(value));
		}
	});
	test('MCP Events checks URL, challenge, grants, expiration and idempotent renewal across migration', async (t) => {
		const { grant, env, db, calls, mock, send, drain, delivered } = await scenario(t, setup);
		const app = await grant({ readonly: true });
		assert.deepEqual((await app.rpc('server/discover')).data.capabilities.events, {});
		const [schema] = (await app.rpc('events/list')).data.events;
		assert.deepEqual(schema.inputSchema.properties.accountId.enum, [1]);
		assert.equal(schema.name, name);
		assert.equal((await event(app, 2)).status, 403);
		assert.equal((await event(app, 4)).status, 403);
		for (const u of [
			'http://chat.example.test',
			'https://127.1/',
			'https://[::1]/',
			'https://user@chat.example.test/',
			'https://chat.example.test/#x',
		]) {
			assert.equal((await event(app, 1, { delivery: { mode: 'webhook', url: u, secret: secret(1) } })).failure.data.reason, 'invalid_url');
		}
		for (const s of ['bad', 'whsec_eA==', 'whsec_' + Buffer.alloc(65).toString('base64')]) {
			assert.equal((await event(app, 1, { delivery: { mode: 'webhook', url, secret: s } })).status, 400);
		}
		assert.equal(calls.length, 0);
		mock.echo = 'bad';
		const bad = await event(app);
		assert.equal(bad.failure.code, -32015);
		assert.equal(bad.failure.data.reason, 'challenge_failed');
		assert.equal(db.prepare('SELECT count(*) n FROM agent_event').get().n, 0);
		mock.echo = undefined;
		const sub = (await event(app, 1, { ttlMs: 60000 })).data;
		assert.ok(sub.id.startsWith('sub_'));
		assert.equal(sub.cursor, null);
		assert.equal(sub.truncated, false);
		assert.equal(calls.length, 2);
		const challenge = calls[1];
		assert.notEqual(JSON.parse(calls[0].body).challenge, JSON.parse(challenge.body).challenge);
		assert.equal(challenge.headers['webhook-signature'], signature(challenge, 1));
		assert.notEqual(challenge.headers['webhook-signature'], signature({ ...challenge, body: challenge.body + ' ' }, 1));
		assert.equal(challenge.headers['X-MCP-Subscription-Id'], sub.id);
		const { migrateAgents, cleanupAgents } = await import('../src/agent/schema.js');
		await migrateAgents(env.db);
		await migrateAgents(env.db);
		const renewed = (await event(app, 1, { delivery: { url, mode: 'webhook', secret: secret(2) } })).data;
		assert.equal(renewed.id, sub.id);
		assert.ok(renewed.refreshBefore > sub.refreshBefore);
		assert.equal(calls.length, 2);
		const rows =
			JSON.stringify(db.prepare('SELECT * FROM agent_event').all()) + JSON.stringify(db.prepare('SELECT * FROM agent_log').all());
		for (const value of [secret(1), secret(2), 'secret-path']) assert.ok(!rows.includes(value));
		await send('two@example.test');
		await drain();
		assert.equal(calls.length, 2);
		const { emailId } = await send();
		await drain();
		assert.equal(calls.length, 3);
		const packet = calls[2];
		const body = JSON.parse(packet.body);
		assert.deepEqual(body, {
			eventId: packet.headers['webhook-id'],
			name,
			timestamp: new Date(body.timestamp).toISOString(),
			data: { accountId: 1, emailId },
			cursor: null,
		});
		assert.equal(packet.headers['webhook-signature'], signature(packet, 2) + ' ' + signature(packet, 1));
		assert.equal(delivered.length, 0);
		assert.equal(db.prepare('SELECT cursor FROM agent_link').get().cursor, 0);
		await send();
		db.exec('UPDATE agent_event SET expires=0');
		await drain();
		await send();
		await drain();
		assert.equal(calls.length, 3);
		await cleanupAgents(env);
		assert.equal(db.prepare('SELECT count(*) n FROM agent_event_job').get().n, 0);
	});

	test('MCP Events retries only transient failures, deduplicates, and cancels queued deliveries', async (t) => {
		const { grant, db, calls, mock, send, drain, retry, duplicate, storage } = await scenario(t, setup);
		const app = await grant();
		const id = (await event(app)).data.id;
		mock.status = 503;
		const message = await send();
		await duplicate(message);
		await drain();
		assert.ok(storage.alarm > Date.now());
		assert.equal(calls.length, 2);
		mock.status = 204;
		const clock = Date.now();
		t.mock.method(Date, 'now', () => clock + 10000);
		await retry();
		await duplicate(message);
		await drain();
		assert.equal(calls.length, 3);
		assert.equal(calls[1].body, calls[2].body);
		assert.notEqual(calls[1].headers['webhook-timestamp'], calls[2].headers['webhook-timestamp']);
		assert.equal(calls[2].headers['webhook-signature'], signature(calls[2], 1));
		for (const status of [302, 413, 429]) {
			mock.status = status;
			const before = calls.length;
			await send();
			await drain();
			for (let i = 0; i < 5; i++) await retry();
			assert.equal(calls.length - before, status === 429 ? 4 : 1);
		}
		await send();
		await drain();
		const count = calls.length;
		for (let i = 0; i < 2; i++)
			assert.equal((await event(app, 1, { delivery: { url, mode: 'webhook' } }, 'events/unsubscribe')).status, 200);
		await retry();
		assert.equal(calls.length, count);
		assert.equal((await event(app)).data.id, id);
		mock.status = 410;
		await send();
		await drain();
		assert.equal(db.prepare('SELECT count(*) n FROM agent_event').get().n, 0);
	});

	test('MCP Events requires configuration, rechecks site ownership and confines delivery to the owner addresses', async (t) => {
		const { grant, env, db, calls, duplicate } = await scenario(t, setup);
		const site = await grant({ site: true });
		assert.equal((await event(site, 1)).status, 403);
		const policy = env.mcp_events;
		delete env.mcp_events;
		assert.equal((await event(site, 4)).failure.data.reason, 'unavailable');
		assert.equal(calls.length, 0);
		env.mcp_events = policy;
		assert.ok((await event(site, 4)).data.id);
		db.exec('INSERT INTO email(email_id,user_id,account_id) VALUES(101,2,4)');
		await duplicate({ userId: 2, accountId: 4, emailId: 101 });
		env.admin = 'new-admin@example.test';
		const { drainEvents } = await import('../src/agent/event-queue.js');
		await drainEvents({ env, ctx: { storage: { async getAlarm() {}, async setAlarm() {} } } }, 2);
		assert.equal(calls.length, 1);
	});

	test('MCP Events delivers a burst as separate requests and re-verifies after cache expiry', async (t) => {
		const { grant, db, calls, send, drain } = await scenario(t, setup);
		const app = await grant();
		const first = await event(app);
		db.exec('UPDATE agent_event SET verified=1');
		assert.equal((await event(app)).data.id, first.data.id);
		assert.equal(calls.length, 2);
		for (let n = 0; n < 5; n++) await send();
		for (let n = 0; n < 3; n++) await drain();
		assert.equal(new Set(calls.slice(2).map((packet) => JSON.parse(packet.body).eventId)).size, 5);
	});
	for (const change of [
		'UPDATE agent_link SET expires=0',
		'UPDATE agent_link SET revoked=1',
		'UPDATE agent SET disabled=1',
		'DELETE FROM agent_scope',
		'UPDATE account SET user_id=2 WHERE account_id=1',
		'UPDATE user SET status=1 WHERE user_id=1',
		'UPDATE email SET is_del=2',
	]) {
		test('MCP Events stops retries on ' + change, async (t) => {
			const { grant, db, calls, mock, send, drain, retry } = await scenario(t, setup);
			await event(await grant());
			mock.status = 503;
			await send();
			await drain();
			assert.equal(calls.length, 2);
			db.exec(change);
			await retry();
			assert.equal(calls.length, 2);
		});
	}
}

test('MCP Events requires explicit Cloudflare policy and exact DNS hostnames', async () => {
	const { callbackUrl, trustedHosts } = await import('../src/agent/event-url.js');
	assert.equal(callbackUrl('https://CHAT.example.test:443/ok').hostname, 'chat.example.test');
	for (const raw of [
		'http://chat.example.test/',
		'https://chat.example.test:8080/',
		'https://chat.example.test./',
		'https://@chat.example.test/',
		'https://user:pass@chat.example.test/',
		'https://chat%2eexample.test/',
		'https://127.0.0.1/',
		'https://2130706433/',
		'https://0x7f000001/',
		'https://[::ffff:7f00:1]/',
		'https://chat.example.test/#token',
		'https://chat.example.test\\@elsewhere.test/',
	])
		assert.equal(callbackUrl(raw), null, raw);
	for (const host of [
		'*.example.test',
		'https://chat.example.test',
		'127.0.0.1',
		'localhost',
		'foo.local',
		'host.internal',
		'a..b',
		'foo:443',
		'foo.example/test',
	]) {
		assert.deepEqual(trustedHosts({ mcp_events: { network: 'cloudflare', hosts: [host] } }), []);
	}
});
