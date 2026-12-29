// node test/agent-sdk-smoke.mjs <wrangler dry-run index.js> <directory containing @modelcontextprotocol/sdk>
import assert from 'node:assert/strict';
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
	bindings: { password: 'isolated-password', admin: 'admin@example.test', jwt_secret: 'isolated-worker', domain: ['example.test'] },
	outboundService: () => new Response(null, { status: 502 }),
};
const mf = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);
const clients = [];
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
	await send();
	await new Promise((r) => setTimeout(r, 600));
	assert.deepEqual(received, [1, 1]);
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
	const revoke = await fetch(base + '/oauth/revoke', {
		method: 'POST',
		body: new URLSearchParams({ client_id: info.client_id, token: tokens.refresh_token }),
	});
	assert.equal(revoke.status, 200);
	const status = async (value) => (await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + value } })).status;
	assert.equal(await status(tokens.access_token), 401);
	assert.equal(await status(token), 401);
	await web('agent/change', { agent, action: 'disconnect', link: key.id });
	assert.equal(await status(key.token), 401);
	console.log('PASS SDK automatic refresh, rotation, revocation and session separation');
} finally {
	for (const c of clients) await c.close().catch(() => {});
	await mf.dispose();
}
