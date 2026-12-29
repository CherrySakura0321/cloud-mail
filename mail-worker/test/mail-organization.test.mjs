import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dbInit, fixture } from './fixture.mjs';

test('clean install and repeat initialization preserve permissions and the one settings row', async t => {
	const { env, init, sqlite, request } = fixture(t);
	env.password = 'fixture-administrator-password';
	for (const path of ['/init/fixture', '/int/fixture']) {
		const response = await request(path);
		assert.equal(response.status, 200);
		assert.match(await response.text(), /initializes automatically/);
	}
	assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'setting'").get(), undefined);
	await init();
	await init();
	assert.equal(sqlite.prepare('SELECT count(*) AS n FROM setting').get().n, 1);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM perm WHERE perm_key LIKE 'ai:%'").get().n, 5);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM account WHERE email = 'admin@example.test'").get().n, 1);
	assert.ok(sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_email_folder'").get());
	env.admin = 'next-admin@example.test';
	assert.equal((await request('/setting/websiteConfig')).code, 200);
	assert.equal(sqlite.prepare("SELECT count(*) AS n FROM account WHERE email = 'next-admin@example.test'").get().n, 1);
});

test('partial historical schema upgrades preserve values, owners, links and mail IDs', async t => {
	const { env, init, sqlite } = fixture(t);
	await dbInit.intDB({ env });
	sqlite.exec(`
		ALTER TABLE setting RENAME COLUMN auto_refresh TO auto_refresh_time;
		ALTER TABLE setting ADD COLUMN ai_api_url TEXT NOT NULL DEFAULT '';
		ALTER TABLE setting ADD COLUMN webhook_url TEXT NOT NULL DEFAULT '';
		ALTER TABLE email ADD COLUMN folder_id INTEGER DEFAULT NULL;
		CREATE TABLE folder (folder_id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, icon TEXT, sort INTEGER, create_time TEXT);
		CREATE TABLE email_tag (id INTEGER PRIMARY KEY, email_id INTEGER NOT NULL, tag_id INTEGER NOT NULL);
		INSERT INTO folder VALUES (9, 1, 'Archive', 'mdi:archive', 4, '2020-01-01');
		INSERT INTO email (email_id, user_id, account_id, subject, folder_id) VALUES (11, 1, 1, 'Original', 9);
		INSERT INTO email (email_id, user_id, account_id, subject, folder_id) VALUES (12, 1, 1, 'Unfiled', NULL);
		INSERT INTO email_tag VALUES (15, 11, 3), (18, 11, 3);
		UPDATE setting SET ai_api_url = 'https://ai.example.test', auto_refresh_time = 1;
	`);
	await init();
	sqlite.exec('UPDATE email SET unread = 0 WHERE email_id = 11');
	await init();
	const config = sqlite.prepare('SELECT auto_refresh, ai_api_url, ai_api_key, webhook_status FROM setting').get();
	assert.deepEqual({ ...config }, { auto_refresh: 1, ai_api_url: 'https://ai.example.test', ai_api_key: '', webhook_status: 1 });
	assert.equal(sqlite.prepare('SELECT icon FROM folder WHERE folder_id = 9').get().icon, 'mdi:archive');
	assert.equal(sqlite.prepare('SELECT folder_id FROM email WHERE email_id = 12').get().folder_id, null);
	assert.equal(sqlite.prepare('SELECT unread FROM email WHERE email_id = 11').get().unread, 0);
	assert.equal(sqlite.prepare('SELECT id FROM email_tag').get().id, 15);
});

test('folder and tag reads and writes respect ownership, including mixed batches', async t => {
	const { init, session, request, sqlite } = fixture(t);
	await init();
	sqlite.exec(`
		INSERT INTO user (user_id, email, password, salt) VALUES
			(1, 'one@example.test', 'unused', ''), (2, 'two@example.test', 'unused', '');
		INSERT INTO account (account_id, user_id, email) VALUES
			(1, 1, 'one@example.test'), (2, 2, 'two@example.test');
		INSERT INTO email (email_id, user_id, account_id, subject, text) VALUES
			(1, 1, 1, 'First', 'First preview'), (2, 1, 1, 'Second', 'Second preview'), (3, 2, 2, 'Private', '');
		UPDATE setting SET sync_delete = 1;
	`);
	await init();
	const one = await session(1, 'one@example.test');
	const two = await session(2, 'two@example.test');
	const as = (authorization, path, method = 'GET', body) => request(path, { authorization, method, body });
	const folderResult = await as(one, '/folder/add', 'POST', { name: 'Archive', icon: 'mdi:archive' });
	assert.equal(folderResult.code, 200, folderResult.message);
	const { folderId } = folderResult.data;
	const { data: { tagId } } = await as(one, '/tag/add', 'POST', { name: 'Follow up' });
	const { data: { tagId: otherTag } } = await as(two, '/tag/add', 'POST', { name: 'Private' });

	assert.equal((await as(one, '/email/move-folder', 'PUT', { emailIds: '1,3', folderId })).code, 404);
	assert.equal((await as(two, '/email/move-folder', 'PUT', { emailIds: [3], folderId })).code, 404);
	assert.equal((await as(one, '/email/move-folder', 'PUT', { emailIds: '1,2', folderId })).code, 200);
	assert.equal((await as(two, '/folder/delete?folderId=' + folderId, 'DELETE')).code, 404);
	assert.equal((await as(two, '/email/list-by-folder?folderId=' + folderId)).data.total, 0);
	const page = await as(one, '/email/list-by-folder?size=1&full=0&folderId=' + folderId);
	assert.equal(page.data.total, 2);
	assert.equal(page.data.list[0].listText, 'Second preview');
	assert.equal(page.data.list[0].content, undefined);

	assert.equal((await as(one, '/email/set-tags', 'PUT', { emailId: 1, tagIds: [otherTag] })).code, 404);
	assert.equal((await as(one, '/email/set-tags', 'PUT', { emailIds: [1, 3], tagIds: [tagId], mode: 'add' })).code, 404);
	for (let attempt = 0; attempt < 2; attempt++) {
		assert.equal((await as(one, '/email/set-tags', 'PUT', { emailIds: [1, 2], tagIds: [tagId], mode: 'add' })).code, 200);
	}
	assert.equal(sqlite.prepare('SELECT count(*) AS n FROM email_tag').get().n, 2);
	assert.equal((await as(two, '/email/list-by-tag?tagId=' + tagId)).data.total, 0);
	assert.equal((await as(one, '/email/set-tags', 'PUT', { emailIds: [2], tagIds: [tagId], mode: 'remove' })).code, 200);
	assert.equal((await as(two, '/email/delete?emailIds=1', 'DELETE')).code, 200);
	assert.equal((await as(one, '/email/list-by-tag?tagId=' + tagId)).data.total, 1);

	assert.equal((await as(one, '/folder/delete?folderId=' + folderId, 'DELETE')).code, 200);
	assert.equal((await as(one, '/email/list?accountId=1&folderId=0')).data.total, 2);
	assert.equal((await as(one, '/email/delete?emailIds=1', 'DELETE')).code, 200);
	assert.equal(sqlite.prepare('SELECT count(*) AS n FROM email_tag').get().n, 1);
	sqlite.exec('DELETE FROM email WHERE email_id = 1');
	assert.equal(sqlite.prepare('SELECT count(*) AS n FROM email_tag').get().n, 0);
});

test('AI routes require their own permissions and keep request languages separate', async t => {
	const { init, sqlite, session, request } = fixture(t);
	await init();
	sqlite.exec("INSERT INTO user (user_id, email, password, salt) VALUES (1, 'one@example.test', '', '')");
	const authorization = await session(1, 'one@example.test');
	const options = { authorization, method: 'POST', body: { emailId: 1 } };
	const [zh, en] = await Promise.all([
		request('/ai/classify', { ...options, language: 'zh-CN' }),
		request('/ai/tag', { ...options, language: 'en-US' })
	]);
	assert.deepEqual(zh, { code: 403, message: '没有操作权限' });
	assert.deepEqual(en, { code: 403, message: "You don't have permission to perform this action." });
});
