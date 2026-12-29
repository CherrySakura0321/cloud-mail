import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './fixture.mjs';
const { default: userService } = await import('../src/service/user-service.js');
const { default: emailService } = await import('../src/service/email-service.js');

test('D1 sessions override stale legacy KV after logout and keep active permissions current', async t => {
	const { env, init, request, sqlite, session } = fixture(t);
	await init();
	const account = { email: 'one@example.test', password: 'fixture-password' };
	const post = (path, body) => request(path, { method: 'POST', body });
	assert.equal((await post('/register', account)).code, 200);
	const legacy = await session(1, account.email);
	const stale = await env.kv.get('auth-uid:1');
	assert.equal((await request('/folder/list', { authorization: legacy })).code, 200);
	assert.equal((await request('/logout', { method: 'DELETE', authorization: legacy })).code, 200);
	assert.ok(sqlite.prepare("SELECT 1 FROM cache WHERE key = 'auth-uid:1'").get());
	await env.kv.put('auth-uid:1', stale);
	assert.equal((await request('/folder/list', { authorization: legacy })).code, 401);

	const { data: { token } } = await post('/login', account);
	assert.equal((await request('/my/loginUserInfo', { authorization: token })).data.account.userId, 1);
	sqlite.exec("DELETE FROM role_perm WHERE perm_id = (SELECT perm_id FROM perm WHERE perm_key = 'folder:add')");
	const denied = await request('/folder/add', { method: 'POST', authorization: token, body: { name: 'Denied' } });
	assert.equal(denied.code, 403);
	assert.equal((await request('/public/genToken', { authorization: token })).status, 404);
});

test('reactivation requires the original owner and revokes older sessions', async t => {
	const { init, request, sqlite } = fixture(t);
	await init();
	sqlite.exec('UPDATE setting SET sync_delete = 1');
	await init();
	const post = (path, body, authorization) => request(path, { method: 'POST', body, authorization });
	const one = { email: 'one@example.test', password: 'test-password' };
	const other = { email: 'two@example.test', password: 'other-password' };
	assert.equal((await post('/register', one)).code, 200);
	assert.equal((await post('/register', other)).code, 200);
	const { data: { token: previous } } = await post('/login', one);
	const { data: { token: otherToken } } = await post('/login', other);
	const { data: alias } = await post('/account/add', { email: 'alias@example.test' }, previous);
	assert.ok(alias?.accountId);
	assert.equal((await request('/account/delete?accountId=' + alias.accountId, { method: 'DELETE', authorization: previous })).code, 200);
	assert.notEqual((await post('/account/add', { email: 'alias@example.test' }, otherToken)).code, 200);
	assert.notEqual((await post('/register', { ...other, email: 'alias@example.test' })).code, 200);
	const restoredAlias = await post('/account/add', { email: 'ALIAS@example.test' }, previous);
	assert.equal(restoredAlias.data.accountId, alias.accountId);

	assert.equal((await request('/my/delete', { method: 'DELETE', authorization: previous })).code, 200);
	const owner = sqlite.prepare("SELECT user_id FROM user WHERE email = 'one@example.test'").get().user_id;
	assert.equal((await post('/register', { ...one, password: 'different-password' })).code, 403);
	assert.equal((await post('/register', { ...one, email: 'ONE@example.test' })).code, 200);
	assert.equal(sqlite.prepare("SELECT user_id FROM user WHERE email = 'one@example.test'").get().user_id, owner);
	assert.equal((await request('/folder/list', { authorization: previous })).code, 401);
	const { data: { token: next } } = await post('/login', one);
	assert.equal((await request('/folder/list', { authorization: next })).code, 200);

	sqlite.exec("CREATE TRIGGER reject_test_account BEFORE INSERT ON account WHEN NEW.email = 'rollback@example.test' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
	assert.equal((await post('/register', { ...one, email: 'rollback@example.test' })).code, 500);
	assert.equal(sqlite.prepare("SELECT 1 FROM user WHERE email = 'rollback@example.test'").get(), undefined);
});

test('concurrent sends reserve daily quota and failed recipients release their reservation', async t => {
	const { env, init, request, sqlite, session } = fixture(t);
	await init();
	sqlite.exec(`
		UPDATE role SET send_type = 'day', send_count = 1 WHERE role_id = 1;
		INSERT INTO role_perm (role_id, perm_id) SELECT 1, perm_id FROM perm WHERE perm_key = 'email:send';
		INSERT INTO user (user_id, email, password, salt, send_count, send_count_day)
		VALUES (1, 'one@example.test', '', '', 1, '2000-01-01');
		INSERT INTO account (account_id, user_id, email) VALUES (1, 1, 'one@example.test');
	`);
	const authorization = await session(1, 'one@example.test');
	const deliveries = [];
	env.email = {
		async send(data) {
			deliveries.push(data.to[0]);
			if (data.to[0] === 'fail@external.test') throw new Error('fixture provider failure');
			return { messageId: 'fixture-message-' + deliveries.length };
		}
	};
	const send = (receiveEmail, manyType) => request('/email/send', {
		method: 'POST', authorization,
		body: { accountId: 1, receiveEmail, manyType, subject: 'Fixture', content: '<p>Sent</p>', text: 'Sent' }
	});
	const first = await Promise.all([send(['first@external.test']), send(['second@external.test'])]);
	assert.deepEqual(first.map(result => result.code).sort(), [200, 403]);
	assert.equal(deliveries.length, 1);
	assert.equal(sqlite.prepare('SELECT send_count AS n FROM user WHERE user_id = 1').get().n, 1);

	sqlite.exec('UPDATE role SET send_count = 3 WHERE role_id = 1');
	const partial = await send(['third@external.test', 'fail@external.test'], 'divide');
	assert.equal(partial.code, 200, partial.message);
	assert.deepEqual(partial.data.failedRecipients, ['fail@external.test']);
	assert.equal(partial.data.emails.length, 1);
	assert.equal(sqlite.prepare('SELECT send_count AS n FROM user WHERE user_id = 1').get().n, 2);
	assert.equal(sqlite.prepare('SELECT total FROM mail_send_daily').get().total, 2);
	const context = { env };
	const role = { roleId: 1, sendType: 'day', sendCount: 3 };
	const oldReservation = await userService.reserveSendCount(context, 1, role, 1);
	await userService.resetSendCount(context, { userId: 1 });
	await userService.reserveSendCount(context, 1, role, 1);
	await userService.releaseSendCount(context, oldReservation, 1);
	assert.equal(sqlite.prepare('SELECT send_count AS n FROM user WHERE user_id = 1').get().n, 1);
});

test('mail and attachment rows commit together, and sent recipient names stay within the owner', async t => {
	const { env, init, request, sqlite, session } = fixture(t);
	await init();
	sqlite.exec(`
		INSERT INTO role_perm (role_id, perm_id) SELECT 1, perm_id FROM perm WHERE perm_key = 'email:send';
		INSERT INTO user (user_id, email, password, salt) VALUES
			(1, 'one@example.test', '', ''), (2, 'two@example.test', '', '');
		INSERT INTO account (account_id, user_id, email) VALUES
			(1, 1, 'one@example.test'), (2, 2, 'two@example.test');
		INSERT INTO email (account_id, user_id, send_email, name) VALUES
			(1, 1, 'outside@external.test', 'Own contact'),
			(2, 2, 'outside@external.test', 'Other user contact');
		CREATE TRIGGER reject_fixture_attachment BEFORE INSERT ON attachments WHEN NEW.filename = 'blocked.txt'
			BEGIN SELECT RAISE(ABORT, 'fixture attachment failure'); END;
	`);
	env.email = { async send() { return { messageId: 'fixture-provider-id' }; } };
	const uploads = [];
	env.r2 = { async put(key) { uploads.push(key); } };
	const authorization = await session(1, 'one@example.test');
	const send = filename => request('/email/send', {
		method: 'POST', authorization, body: {
			accountId: 1, receiveEmail: ['outside@external.test'], subject: 'Fixture sent',
			content: '<p>Sent text</p>', text: 'Sent text',
			attachments: [{ content: 'YQ==', filename, type: 'text/plain' }]
		}
	});
	assert.equal((await send('blocked.txt')).code, 500);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM email WHERE type = 1").get().n, 0);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM mail_send_daily").get().n, 0);
	assert.deepEqual(uploads, []);

	const sent = await send('good.txt');
	assert.equal(sent.code, 200, sent.message);
	const [row] = sent.data;
	assert.equal(JSON.parse(row.recipient)[0].name, 'Own contact');
	assert.equal(row.attList[0].emailId, row.emailId);
	assert.equal(row.summary, 'Sent text');
	assert.equal(uploads.length, 1);

	const inbound = { subject: 'Fixture received', userId: 1, accountId: 1, text: 'Received text', recipient: '[]' };
	const file = { content: Uint8Array.of(98), filename: 'blocked.txt', mimeType: 'text/plain' };
	await assert.rejects(() => emailService.receive({ env }, inbound, [file], ''), /fixture attachment failure/);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM email WHERE subject = 'Fixture received'").get().n, 0);
	const received = await emailService.receive({ env }, inbound, [{ ...file, filename: 'received.txt' }], '');
	assert.equal(sqlite.prepare('SELECT filename FROM attachments WHERE email_id = ?').get(received.emailId).filename, 'received.txt');
	assert.equal(uploads.length, 2);
});

test('deleting a role moves its users and disables invitations without erasing registration history', async t => {
	const { env, init, request, sqlite, session } = fixture(t);
	await init();
	sqlite.exec(`
		INSERT INTO user (user_id, email, password, salt, type) VALUES
			(1, 'admin@example.test', '', '', 1), (2, 'two@example.test', '', '', 2);
		INSERT INTO role (role_id, name) VALUES (2, 'Temporary');
		INSERT INTO reg_key (rege_key_id, code, count, role_id) VALUES (3, 'fixture', 10, 2);
		INSERT INTO role_perm (role_id, perm_id) VALUES (2, 3);
	`);
	const authorization = await session(1, env.admin);
	const updated = await request('/role/set', { method: 'PUT', authorization, body: {
		roleId: 2, name: 'Temporary', permIds: [14], banEmail: [], availDomain: [], isDefault: 1
	} });
	assert.equal(updated.code, 200, updated.message);
	assert.equal(sqlite.prepare('SELECT is_default FROM role WHERE role_id = 2').get().is_default, 0);
	assert.equal(sqlite.prepare('SELECT perm_id FROM role_perm WHERE role_id = 2').get().perm_id, 14);
	assert.equal((await request('/role/delete?roleId=2', { method: 'DELETE', authorization })).code, 200);
	assert.equal(sqlite.prepare('SELECT type FROM user WHERE user_id = 2').get().type, 1);
	assert.equal(sqlite.prepare('SELECT count FROM reg_key WHERE rege_key_id = 3').get().count, 0);
	assert.equal(sqlite.prepare('SELECT 1 FROM role_perm WHERE role_id = 2').get(), undefined);
	assert.equal((await request('/role/delete?roleId=1', { method: 'DELETE', authorization })).code, 409);
});
