import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixture.mjs';
const { protocol } = await import('../src/agent/transport.js');
const { cleanupAgents, day } = await import('../src/agent/schema.js');
const { hash } = await import('../src/agent/access.js');
async function setup(t) {
	const f = fixture(t),
		{ env, sqlite: db, session, request } = f;
	await f.init();
	db.exec(`
 INSERT INTO user(user_id,email,password,salt) VALUES(1,'one@example.test','',''),(2,'admin@example.test','','');
 INSERT INTO account(account_id,user_id,email) VALUES(1,1,'one@example.test'),(2,1,'two@example.test'),(3,1,'three@example.test'),(4,2,'admin@example.test'),(5,2,'agent@example.test');
 INSERT OR IGNORE INTO role_perm(role_id,perm_id) SELECT 1,perm_id FROM perm WHERE perm_key IN ('email:send','email:delete','setting:query');
 UPDATE role SET send_type='count',send_count=0 WHERE role_id=1;
 UPDATE setting SET send=0;`);
	await f.init();
	const user = await session(1, 'one@example.test'),
		admin = await session(2, env.admin);
	const web = (path, body, who = user) => request('/agent/' + path, { authorization: who, method: body ? 'POST' : 'GET', body });
	const delivered = [];
	env.email = {
		async send(p) {
			delivered.push(p);
			return { messageId: 'fake' };
		},
	};
	const stored = new Map([['private-key', new Uint8Array([97, 98, 99])]]);
	env.r2 = {
		async get(k) {
			return { body: stored.get(k) };
		},
		async put(k, v) {
			stored.set(k, v);
		},
		async delete(k) {
			stored.delete(k);
		},
	};
	async function grant({ site = false, readonly = false, accounts = site ? [5] : [1], who = site ? admin : user, agent } = {}) {
		const p = { site, accounts };
		if (!agent) {
			const result = await web('create', { ...p, name: 'agent' }, who);
			assert.equal(result.code, 200, result.message);
			agent = result.data.id;
		}
		const { data, code, message } = await web('link', { ...p, agent, label: 'app', readonly }, who);
		assert.equal(code, 200, message);
		const { id, token } = data;
		const rpc = async (method, name, args, bearer = token, lang = 'zh', params = {}) => {
			const version = '2026-07-28';
			const response = await protocol.request(
				'http://localhost/mcp',
				{
					method: 'POST',
					headers: {
						Authorization: 'Bearer ' + bearer,
						'Accept-Language': lang,
						'Mcp-Method': method,
						'MCP-Protocol-Version': version,
						...(name ? { 'Mcp-Name': name } : {}),
						'Content-Type': 'application/json',
					},
					body: JSON.stringify({
						jsonrpc: '2.0',
						id: 1,
						method,
						params: { name, arguments: args, ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': version } },
					}),
				},
				env,
			);
			const r = await response.json();
			if (r.result?.isError) return { status: response.status, error: r.result.content[0].text };
			return {
				status: response.status,
				error: r.error?.message,
				...(method.startsWith('events/') ? { failure: r.error } : {}),
				data: r.result?.content ? JSON.parse(r.result.content[0].text) : r.result,
			};
		};
		const call = (name, p = {}) => rpc('tools/call', name, p);
		const ok = async (name, p) => {
			const r = await call(name, p);
			assert.equal(r.status, 200, name + ' ' + r.error);
			assert.equal(r.error, undefined, name + ' ' + r.error);
			return r.data;
		};
		return { id, agent, token, call, ok, rpc };
	}
	function receive() {
		db.exec(`INSERT INTO email(email_id,user_id,account_id,subject,send_email,text,message_id)
  VALUES(1,1,1,'visible','from@external.test','untrusted body','original'),(2,1,2,'hidden','other@test.test','hidden','hidden'),(3,2,4,'admin subject','secret@test.test','admin','admin');
  INSERT INTO attachments(att_id,user_id,account_id,email_id,key,filename,mime_type) VALUES(1,1,1,1,'private-key','file.txt','text/plain'),(2,1,2,2,'other-key','hidden.txt','text/plain');
  INSERT INTO tag(tag_id,user_id,name) VALUES(1,1,'shown'),(2,1,'private');
  INSERT INTO email_tag(email_id,tag_id) VALUES(1,1),(2,2);`);
	}
	return { grant, db, env, web, receive, user, admin, delivered };
}
import { testEvents } from './event-cases.mjs';
testEvents(setup);
test('personal scope intersects current ownership, client selection, role, state and expiry', async (t) => {
	const { grant, db, web, receive, env } = await setup(t);
	const rw = await grant({ accounts: [1, 2] }),
		ro = await grant({ agent: rw.agent, readonly: true });
	receive();
	assert.equal((await web('create', { site: true, name: 'site', accounts: [2] })).code, 403);
	assert.equal((await web('link', { site: true, agent: rw.agent, label: 'elevate', accounts: [1] })).code, 403);
	assert.equal((await ro.ok('mail_search')).total, 1);
	assert.equal((await ro.ok('mail_search', { query: 'hidden' })).total, 0);
	assert.deepEqual((await ro.ok('mail_changes')).list, [{ emailId: 1, accountId: 1 }]);
	assert.equal((await ro.ok('mail_read', { emailId: 1 })).text, 'untrusted body');
	assert.equal(db.prepare('select unread from email where email_id=1').get().unread, 0);
	assert.equal((await ro.ok('mail_folders')).tags.length, 1);
	assert.equal((await ro.call('mail_read', { emailId: 2 })).status, 403);
	assert.equal((await ro.call('mail_attachment', { emailId: 2, attId: 2 })).status, 403);
	assert.equal((await ro.call('mail_organize', { action: 'read', emailIds: [1] })).status, 403);
	assert.equal((await rw.call('mail_organize', { action: 'read', emailIds: [1, 3] })).status, 403);
	assert.equal(db.prepare('select sum(unread) n from email').get().n, 0);
	assert.deepEqual(await ro.ok('mail_attachment', { emailId: 1, attId: 1 }), { filename: 'file.txt', type: 'text/plain', content: 'YWJj' });
	assert.ok(!JSON.stringify(await web('list')).includes(ro.token));
	assert.equal((await rw.call('admin_users')).status, 403);
	await rw.ok('mail_organize', { emailIds: [1], action: 'trash' });
	await rw.ok('mail_organize', { emailIds: [1], action: 'restore' });
	db.exec('UPDATE account SET user_id=2 WHERE account_id=1; UPDATE account SET user_id=1 WHERE account_id=1');
	for (const name of ['mail_changes', 'mail_attachment', 'mail_search']) assert.equal((await ro.call(name)).status, 403);
	assert.equal((await rw.ok('mail_search')).total, 1);
	db.exec('UPDATE account SET is_del=1 WHERE account_id=2;UPDATE account SET is_del=0 WHERE account_id=2');
	assert.equal((await rw.call('mail_search')).status, 403);
	const again = await grant();
	env.admin = 'one@example.test';
	assert.equal((await again.call('admin_users')).status, 403);
	db.exec('UPDATE agent_link SET expires=0');
	assert.equal((await again.call('mail_search')).status, 401);
	const last = await grant();
	db.exec('UPDATE user SET status=1 WHERE user_id=1');
	assert.equal((await last.call('mail_search')).status, 401);
});
test('admin operates site tools directly but cannot grant access, impersonate or leak settings', async (t) => {
	const { grant, web, db, admin, receive, delivered, env } = await setup(t);
	const { ok, call } = await grant({ site: true });
	receive();
	assert.equal((await web('create', { name: 'reused', site: true, accounts: [5] }, admin)).code, 403);
	assert.equal((await ok('site_search')).total, 3);
	assert.equal((await ok('site_attachment', { emailId: 1, attId: 1 })).content, 'YWJj');
	assert.equal((await call('mail_organize', { emailIds: [1], action: 'read' })).status, 403);
	assert.equal((await call('admin_create_link')).status, 403);
	const msg = { receiveEmail: ['to@external.test'], text: 'hey', subject: 'hello' };
	await ok('mail_send', { ...msg, requestId: 'first' });
	await ok('mail_send', { ...msg, requestId: 'second', accountId: 4 });
	assert.deepEqual(
		delivered.map((v) => v.from.email),
		['agent@example.test', 'admin@example.test'],
	);
	assert.equal((await call('mail_send', { ...msg, requestId: 'third', accountId: 1 })).status, 403);
	await ok('admin_create_user', { data: { email: 'new@example.test', password: 'localpass' } });
	assert.equal((await ok('admin_users')).total, 3);
	await ok('admin_create_role', { data: { name: 'new role', permIds: [], banEmail: [], availDomain: [] } });
	const role = (await ok('admin_roles')).find((r) => r.name === 'new role');
	await ok('admin_create_key', { data: { code: 'fixture', count: 1, roleId: role.roleId, expireTime: '2099-01-01 00:00:00' } });
	assert.equal((await ok('admin_registration_keys')).length, 1);
	await ok('admin_update_settings', { data: { aiApiKey: 'private-value', webhookSecret: 'private-value', aiModel: 'model' } });
	const settings = await ok('admin_settings');
	assert.equal(settings.aiModel, 'model');
	assert.equal(settings.aiApiKey, true);
	assert.ok(!JSON.stringify(settings).includes('private-value'));
	await ok('admin_purge', { data: { subject: 'hidden' } });
	assert.equal(db.prepare('SELECT 1 FROM email WHERE email_id=2').get(), undefined);
	await ok('admin_delete_users', { data: { userIds: '3' } });
	env.admin = 'one@example.test';
	assert.equal((await call('admin_users')).status, 401);
	env.admin = 'admin@example.test';
	assert.equal((await call('admin_users')).status, 401);
});
test('deduplication, reply selection, forward attachment, timeout, rejection and quota', async (t) => {
	const { grant, db, receive, delivered, env } = await setup(t);
	const { ok, call } = await grant({ accounts: [1, 2] });
	receive();
	const p = { requestId: 'req', text: 'body', subject: 'subject', receiveEmail: ['recipient@external.test'] };
	const tries = await Promise.all([call('mail_send', p), call('mail_send', p)]);
	assert.ok(
		tries.some((x) => x.status === 200),
		JSON.stringify(tries),
	);
	assert.equal(delivered.length, 1);
	await ok('mail_send', p);
	assert.match((await call('mail_send', { ...p, text: 'other' })).error, /请求编号/);
	assert.equal((await call('mail_reply', { emailId: 1, requestId: 'r', accountId: 2 })).status, 403);
	await ok('mail_reply', { emailId: 1, requestId: 'r', text: 'yes' });
	assert.equal(delivered.at(-1).headers['in-reply-to'], 'original');
	await ok('mail_forward', { ...p, emailId: 1, requestId: 'f' });
	assert.equal(delivered.at(-1).attachments, undefined);
	await ok('mail_forward', { ...p, emailId: 1, attIds: [1], requestId: 'fa' });
	assert.equal(delivered.at(-1).attachments[0].filename, 'file.txt');
	assert.match(delivered.at(-1).text, /untrusted body/);
	db.exec('UPDATE role SET send_count=1;UPDATE user SET send_count=1');
	assert.ok((await call('mail_send', { ...p, requestId: 'over' })).error);
	assert.equal(delivered.length, 4);
	db.exec('UPDATE role SET send_count=0');
	let attempts = 0;
	env.email.send = async () => {
		attempts++;
		throw new Error('timeout after accept');
	};
	for (let i = 0; i < 2; i++) assert.match((await call('mail_send', { ...p, requestId: 'timeout' })).error, /发送结果未知/);
	assert.equal(attempts, 1);
	env.email.send = async () => {
		attempts++;
		throw Object.assign(new Error('rejected'), { status: 422 });
	};
	for (let i = 0; i < 2; i++) assert.match((await call('mail_send', { ...p, requestId: 'reject' })).error, /拒收/);
	assert.equal(attempts, 2);
});
test('draft isolation, revision races, limited audit history and cleanup', async (t) => {
	const { grant, web, db, admin, env } = await setup(t);
	const a = await grant(),
		b = await grant({ accounts: [2] });
	const d = await a.ok('draft_save', {
		text: 'private-text',
		subject: 'private-subject',
		attachments: [{ filename: 'a.txt', content: 'YWJj' }],
	});
	assert.equal((await b.call('draft_read', { id: d.id })).status, 403);
	assert.deepEqual(await b.ok('draft_list'), []);
	assert.equal((await a.ok('draft_read', { id: d.id })).attachments[0].content, 'YWJj');
	const copies = await Promise.all(['web', 'agent'].map((text) => a.ok('draft_save', { ...d, text })));
	assert.equal(copies.filter((x) => x.message).length, 1);
	assert.equal((await a.ok('draft_list')).length, 2);
	await a.ok('mail_search', { query: 'private-query' });
	await grant({ site: true });
	assert.ok((await web('log?site=true')).data.every((r) => r.actor === 1));
	const logs = (await web('log?site=true', undefined, admin)).data;
	assert.ok(logs.some((r) => r.actor === 2));
	assert.ok(!JSON.stringify(logs).includes('private-'));
	db.exec('UPDATE agent_log SET at=0');
	await cleanupAgents(env);
	assert.equal(db.prepare('SELECT count(*) n FROM agent_log').get().n, 0);
	await web('change', { action: 'disable', agent: a.agent });
	assert.equal((await a.call('draft_list')).status, 401);
	assert.equal((await web('draft', { action: 'list' })).data.length, 2);
});
test('refresh is single-use, audience-bound and cannot extend the 30 day idle window', async (t) => {
	const { grant, db, env } = await setup(t);
	const a = await grant();
	const refresh = async (token = 'refresh', resource = 'http://localhost/mcp') =>
		protocol.request(
			'http://localhost/oauth/token',
			{ method: 'POST', body: new URLSearchParams({ resource, grant_type: 'refresh_token', client_id: 'client', refresh_token: token }) },
			env,
		);
	const used = Date.now() - 29 * day;
	db.prepare("UPDATE agent_link SET kind='oauth',client='client',refresh=?,used=?").run(await hash('refresh'), used);
	assert.equal((await refresh('refresh', 'https://other.invalid/mcp')).status, 400);
	const res = await refresh();
	assert.equal(res.status, 200);
	assert.equal((await refresh()).status, 400);
	const data = await res.json();
	assert.equal(db.prepare('select used from agent_link').get().used, used);
	db.prepare('UPDATE agent_link SET used=?').run(Date.now() - 30 * day);
	assert.equal((await refresh(data.refresh_token)).status, 400);
	assert.equal((await a.call('mail_search')).status, 401);
});
test('metadata documents stay on approved origins and bind the code to the exact public client, redirect and issuer', async (t) => {
	const { env, web, grant } = await setup(t);
	const client_id = 'https://client.invalid/identity.json',
		redirect_uri = 'https://client.invalid/callback';
	env.mcp_metadata_origins = ['https://client.invalid'];
	const calls = [];
	t.mock.method(globalThis, 'fetch', async (url, init) => {
		calls.push(String(url));
		assert.equal(init.redirect, 'error');
		return Response.json({ client_id, client_name: 'Browser', redirect_uris: [redirect_uri] });
	});
	const verifier = 'x'.repeat(48),
		resource = 'http://localhost/mcp';
	const args = {
		response_type: 'code',
		client_id,
		redirect_uri,
		resource,
		code_challenge_method: 'S256',
		code_challenge: await hash(verifier),
	};
	const begin = (p) => protocol.request('http://localhost/oauth/authorize?' + new URLSearchParams({ ...args, ...p }), {}, env);
	assert.equal((await begin({ client_id: 'https://not-approved.invalid/name' })).status, 400);
	assert.deepEqual(calls, []);
	const { agent } = await grant();
	async function issue() {
		const r = await begin({});
		assert.equal(r.status, 302);
		const flow = new URL(r.headers.get('location'), 'http://localhost').searchParams.get('flow');
		const result = await web('consent', { flow, agent, accounts: [1], allow: true });
		assert.equal(result.code, 200);
		return new URL(result.data.redirect).searchParams.get('code');
	}
	const redeem = (code, p = {}) =>
		protocol.request(
			'http://localhost/oauth/token',
			{
				method: 'POST',
				body: new URLSearchParams({
					grant_type: 'authorization_code',
					code,
					client_id,
					resource,
					redirect_uri,
					code_verifier: verifier,
					...p,
				}),
			},
			env,
		);
	assert.equal((await redeem(await issue(), { code_verifier: 'y'.repeat(48) })).status, 400);
	assert.equal((await redeem(await issue(), { redirect_uri: redirect_uri + '/extra' })).status, 400);
	const code = await issue();
	const r = await redeem(code);
	assert.equal(r.status, 200);
	assert.equal((await redeem(code)).status, 400);
	const { access_token } = await r.json();
	const headers = { Authorization: 'Bearer ' + access_token };
	assert.equal((await protocol.request('https://other.invalid/mcp', { headers }, env)).status, 401);
	assert.equal((await protocol.request(resource, { headers: { ...headers, Origin: 'https://other.invalid' } }, env)).status, 403);
	assert.equal((await protocol.request(resource + '?token=' + access_token, {}, env)).status, 401);
	assert.ok(calls.every((url) => url === client_id));
});
test('Resend errors stay private and unsupported or invalid attachments are not silently removed', async (t) => {
	const { grant, env, web, admin } = await setup(t);
	const site = await grant({ site: true });
	await site.ok('admin_update_settings', { data: { resendTokens: { 'example.test': 'isolated-value' } } });
	delete env.email;
	const service = (await import('../src/service/email-service.js')).default;
	const mocked = t.mock.method(service, 'sendByResend', async (_, p) => {
		assert.equal(p.attachments[0].content, 'YWJj');
		return { error: { statusCode: 422, message: 'rejected private-value' } };
	});
	const args = {
		requestId: 'file',
		subject: 'document',
		text: 'contents',
		receiveEmail: ['other@external.test'],
		attachments: [{ filename: 'hello.txt', content: 'YWJj' }],
	};
	const rejected = await site.call('mail_send', args);
	assert.match(rejected.error, /拒收/);
	assert.doesNotMatch(rejected.error, /private/);
	assert.match(
		(await site.call('mail_send', { ...args, requestId: 'empty', attachments: [{ filename: 'empty', content: '' }] })).error,
		/附件/,
	);
	assert.equal(mocked.mock.callCount(), 1);
	assert.ok(!JSON.stringify((await web('log?site=true', undefined, admin)).data).includes('other@external.test'));
});
test('editing a secondary mailbox draft never publishes it to the default mailbox', async (t) => {
	const { grant } = await setup(t);
	const both = await grant({ accounts: [1, 2] });
	const first = await grant({ agent: both.agent });
	const original = await both.ok('draft_save', { accountId: 2, text: 'private' });
	await both.ok('draft_save', { ...original, text: 'updated' });
	await both.ok('draft_save', { ...original, text: 'copy' });
	assert.deepEqual(await first.ok('draft_list'), []);
	assert.deepEqual((await both.ok('draft_list')).map(d => d.accountId), [2, 2]);
});
test('mail attachment ownership must agree with the parent message', async (t) => {
	const { grant, db, receive } = await setup(t);
	const a = await grant();
	receive();
	db.exec('UPDATE attachments SET user_id=2 WHERE att_id=1');
	assert.deepEqual((await a.ok('mail_read', { emailId: 1 })).attachments, []);
	assert.equal((await a.call('mail_attachment', { emailId: 1, attId: 1 })).status, 403);
});
test('recipient names in sent mail stay within the selected addresses', async (t) => {
	const { grant, db, receive } = await setup(t);
	const a = await grant();
	receive();
	db.exec("UPDATE email SET name='other address contact' WHERE email_id=2");
	const { emailIds } = await a.ok('mail_send', { requestId: 'private', receiveEmail: ['other@test.test'], text: 'Hello' });
	assert.doesNotMatch((await a.ok('mail_read', { emailId: emailIds[0] })).recipient, /other address contact/);
});
test('OAuth page acknowledgements survive access token rotation but stay bound to the link', async (t) => {
	const { grant, db, receive, env, web } = await setup(t);
	const a = await grant(), b = await grant();
	receive();
	const { ack } = await a.ok('mail_changes');
	assert.equal((await b.call('mail_changes', { ack })).status, 403);
	db.prepare("UPDATE agent_link SET kind='oauth',client='client',refresh=? WHERE id=?").run(await hash('refresh'), a.id);
	const refresh = token => protocol.request('http://localhost/oauth/token', {
		method: 'POST', body: new URLSearchParams({ resource: 'http://localhost/mcp', grant_type: 'refresh_token', client_id: 'client', refresh_token: token }),
	}, env);
	const { access_token, refresh_token } = await (await refresh('refresh')).json();
	assert.equal((await a.call('mail_changes')).status, 401);
	assert.deepEqual((await a.rpc('tools/call', 'mail_changes', { ack }, access_token)).data, { list: [], ack: null });
	await web('change', { action: 'remove', account: 1, agent: a.agent });
	assert.equal((await refresh(refresh_token)).status, 400);
});
test('draft uploads cannot recreate an old grant after ownership changes', async (t) => {
	const { grant, db, env } = await setup(t);
	const a = await grant();
	env.r2.put = async () => db.exec('UPDATE account SET user_id=2 WHERE account_id=1; UPDATE account SET user_id=1 WHERE account_id=1');
	const r = await a.call('draft_save', { text: 'old', attachments: [{ filename: 'a', content: 'YWJj' }] });
	assert.equal(r.status, 403);
	assert.deepEqual(await (await grant()).ok('draft_list'), []);
});
test('MCP descriptions follow the request language and revocations are audited without credentials', async (t) => {
	const { grant, db, env, web } = await setup(t);
	const a = await grant();
	const names = async lang => (await a.rpc('tools/list', undefined, undefined, a.token, lang)).data.tools[0].description;
	assert.match(await names('en'), /List available addresses/);
	assert.match(await names('zh'), /列出可用邮箱/);
	db.prepare("UPDATE agent_link SET kind='oauth',client='client' WHERE id=?").run(a.id);
	const response = await protocol.request('http://localhost/oauth/revoke', {
		method: 'POST', body: new URLSearchParams({ client_id: 'client', token: a.token }),
	}, env);
	assert.equal(response.status, 200);
	const logs = (await web('log?action=disconnect')).data;
	assert.equal(logs[0].link, a.id);
	assert.ok(!JSON.stringify(logs).includes(a.token));
});
test('a private tag or folder cannot be exposed by filing a visible message into it', async (t) => {
	const { grant, db, receive } = await setup(t);
	const a = await grant();
	receive();
	db.exec("INSERT INTO folder(folder_id,user_id,name) VALUES(2,1,'private'); UPDATE email SET folder_id=2 WHERE email_id=2");
	for (const args of [{ action: 'tags', tagIds: [2] }, { action: 'move', folderId: 2 }]) {
		assert.equal((await a.call('mail_organize', { emailIds: [1], ...args })).status, 403);
	}
	await a.ok('mail_organize', { emailIds: [1], action: 'tags', tagIds: [] });
	assert.deepEqual(await a.ok('mail_folders'), { folders: [], tags: [] });
});
test('bad attachment content returns a validation error before delivery', async (t) => {
	const { grant, delivered } = await setup(t);
	const a = await grant();
	for (const file of [null, { filename: 'bad', content: '%%%' }]) {
		const r = await a.call('mail_send', { requestId: 'invalid-file', receiveEmail: ['to@external.test'], attachments: [file] });
		assert.equal(r.status, 400);
	}
	assert.equal(delivered.length, 0);
});
