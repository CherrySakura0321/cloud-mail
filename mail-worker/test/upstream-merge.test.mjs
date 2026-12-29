import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dbInit, fixture } from './fixture.mjs';

const { default: emailService } = await import('../src/service/email-service.js');
const { default: oauthService } = await import('../src/service/oauth-service.js');
const { default: proxyService } = await import('../src/service/proxy-service.js');
const { email: receiveEmail } = await import('../src/email/email.js');

async function mailFixture(t) {
	const setup = fixture(t);
	assert.equal((await setup.request('/setting/websiteConfig')).code, 200);
	setup.sqlite.exec(`
		INSERT INTO user (user_id, email, password, salt) VALUES
			(1, 'admin@example.test', '', ''), (2, 'one@example.test', '', ''), (3, 'two@example.test', '', '');
		INSERT INTO account (account_id, user_id, email) VALUES
			(1, 1, 'admin@example.test'), (2, 2, 'one@example.test'), (3, 3, 'two@example.test');
	`);
	const owner = await setup.session(2, 'one@example.test');
	const other = await setup.session(3, 'two@example.test');
	const admin = await setup.session(1, 'admin@example.test');
	const api = (path, method = 'GET', body, authorization = owner) => setup.request(path, { method, body, authorization });
	return { ...setup, api, other, admin };
}

test('trash, read state, keyset paging, folder removal and restore share owner and state rules', async t => {
	const { sqlite, api, other, admin } = await mailFixture(t);
	const { data: folder } = await api('/folder/add', 'POST', { name: 'Filed', icon: 'mdi:archive' });
	const { data: tag } = await api('/tag/add', 'POST', { name: 'Follow up' });
	sqlite.exec(`
		INSERT INTO email (email_id, user_id, account_id, subject, create_time) VALUES
			(1, 2, 2, 'Search first', '2020-02-01'), (2, 2, 2, 'Search second', '2020-02-01'),
			(3, 2, 2, 'Inbox', '2020-03-01'), (4, 3, 3, 'Search private', '2020-01-01'),
			(5, 2, 2, 'Legacy deleted', '2020-01-01');
		UPDATE email SET is_del = 1 WHERE email_id = 5;
	`);
	const ids = [1, 2];
	assert.deepEqual((await api('/email/move', 'PUT', { emailIds: ids, folderId: folder.folderId })).data, ids);
	assert.equal((await api('/email/list?accountId=2&full=0')).data.total, 1);
	await api('/email/set-tags', 'PUT', { emailIds: ids, tagIds: [tag.tagId] });
	await api('/star/add', 'POST', { emailId: 1 });
	assert.equal((await api('/email/delete?emailIds=1,2,4', 'DELETE')).code, 200);
	const state = id => sqlite.prepare('SELECT is_del, trash_time, unread, folder_id FROM email WHERE email_id = ?').get(id);
	assert.equal(state(4).is_del, 0);
	assert.equal(state(1).is_del, 2);
	assert.ok(state(1).trash_time);
	sqlite.exec("UPDATE email SET trash_time = '2020-01-02' WHERE email_id = 1");
	await api('/email/delete?emailIds=1', 'DELETE');
	assert.equal(state(1).trash_time, '2020-01-02');
	assert.equal((await api('/email/detail?emailId=1')).code, 404);
	assert.equal((await api('/email/detail?folder=trash&emailId=1', 'GET', undefined, other)).code, 404);
	const detail = (await api('/email/detail?folder=trash&emailId=1')).data;
	assert.equal(detail.folderId, folder.folderId);
	assert.equal(detail.tagList[0].tagId, tag.tagId);
	assert.equal(detail.isStar, 1);
	assert.equal((await api('/email/message?emailId=1')).data.folderId, folder.folderId);
	assert.equal((await api('/email/message?emailId=1', 'GET', undefined, other)).code, 404);
	const trashUrl = '/email/list?folder=trash&size=1&full=0&text=Search&searchType=subject';
	const page = (await api(trashUrl)).data;
	assert.equal(page.total, 2);
	assert.equal(page.list[0].emailId, 2);
	const next = (await api(trashUrl + '&emailId=2&createTime=' + encodeURIComponent(page.list[0].createTime))).data;
	assert.equal(next.total, 2);
	assert.equal(next.list[0].emailId, 1);
	const lightPage = (await api(trashUrl + '&emailId=2&count=0&createTime=' + encodeURIComponent(page.list[0].createTime))).data;
	assert.equal(lightPage.total, undefined);
	assert.equal(lightPage.list[0].emailId, 1);
	await api('/email/read', 'PUT', { emailIds: [1, 4], unread: 1 });
	assert.equal(state(1).unread, 1);
	assert.equal(state(4).unread, 0);
	await api('/email/read', 'PUT', { emailIds: [1], unread: 0 });
	assert.equal(state(1).unread, 0);

	await api('/email/restore', 'PUT', { emailIds: [1] });
	assert.equal(state(1).folder_id, folder.folderId);
	assert.equal(state(1).trash_time, null);
	assert.equal((await api('/star/list?full=0&text=first&searchType=subject')).data.list[0].emailId, 1);
	await api('/folder/delete?folderId=' + folder.folderId, 'DELETE');
	assert.equal(state(2).folder_id, 0);
	await api('/user/restore', 'PUT', { userId: 2, type: 1 }, admin);
	assert.equal(state(5).is_del, 0);
	assert.equal(state(2).is_del, 2);
	await api('/email/restore', 'PUT', { emailIds: [2] });
	assert.equal(state(2).folder_id, 0);
	assert.equal((await api('/email/list-by-tag?tagId=' + tag.tagId)).data.total, 2);
});

test('purge expires only stamped trash and atomically cleans dependent rows', async t => {
	const { sqlite, env, api, admin } = await mailFixture(t);
	const removed = [];
	env.r2 = { async delete(keys) { removed.push(...keys); } };
	sqlite.exec(`
		INSERT INTO email (email_id, user_id, account_id, subject, is_del, trash_time) VALUES
			(1, 2, 2, 'Expired', 2, '2000-01-01'), (2, 2, 2, 'Restored', 0, NULL),
			(3, 2, 2, 'Unstamped', 2, NULL), (4, 2, 2, 'Recent', 2, CURRENT_TIMESTAMP);
		INSERT INTO star (user_id, email_id) VALUES (2, 1);
		INSERT INTO email_tag (email_id, tag_id) VALUES (1, 9);
		INSERT INTO attachments (email_id, user_id, account_id, key) VALUES
			(1, 2, 2, 'attachments/sole'), (1, 2, 2, 'attachments/shared'),
			(2, 2, 2, 'attachments/shared');
	`);
	assert.equal(await emailService.cleanTrash({ env }, 30, 0), undefined);
	assert.deepEqual(sqlite.prepare('SELECT email_id FROM email ORDER BY email_id').all().map(row => row.email_id), [2, 3, 4]);
	assert.deepEqual(removed, ['attachments/sole']);
	for (const table of ['star', 'email_tag', 'attachments']) {
		assert.equal(sqlite.prepare('SELECT 1 FROM ' + table + ' WHERE email_id = 1').get(), undefined);
	}
	assert.equal((await api('/setting/set', 'PUT', { trashCleanDays: 3651 }, admin)).code, 400);
	sqlite.exec("UPDATE email SET trash_time = '2000-01-01' WHERE email_id = 4");
	await emailService.cleanTrash({ env }, 30, 1);
	assert.deepEqual({ ...sqlite.prepare('SELECT is_del, trash_time FROM email WHERE email_id = 4').get() }, {
		is_del: 1, trash_time: null
	});
});

test('folder quota, names and ordering remain consistent for legacy sort ties and simultaneous writes', async t => {
	const { sqlite, api, other } = await mailFixture(t);
	sqlite.exec('UPDATE role SET folder_count = 3 WHERE role_id = 1');
	const requests = ['Alpha', 'alpha', 'Beta', 'Gamma', 'Delta'].map(name => api('/folder/add', 'POST', { name }));
	const result = await Promise.all(requests);
	assert.equal(result.filter(row => row.code === 200).length, 3);
	assert.ok(result.some(row => row.code === 409));
	assert.ok(result.some(row => row.code === 403));
	sqlite.exec('UPDATE folder SET sort = 0');
	const folders = (await api('/folder/list')).data;
	const [first, second, last] = folders.map(row => row.folderId);
	await api('/folder/sort', 'PUT', { folderId: first, direction: 'down' }, other);
	assert.equal((await api('/folder/list')).data[0].folderId, first);
	assert.equal((await api('/folder/sort', 'PUT', { folderId: first, direction: 'down' })).code, 200);
	assert.deepEqual((await api('/folder/list')).data.map(row => row.folderId), [second, first, last]);
});

test('first-request initialization preserves an upstream role with its folder entitlement revoked', async t => {
	const { env, request, sqlite } = fixture(t);
	await dbInit.intDB({ env });
	sqlite.exec(`
		ALTER TABLE role ADD COLUMN folder_count INTEGER NOT NULL DEFAULT 5;
		ALTER TABLE email ADD COLUMN folder_id INTEGER NOT NULL DEFAULT 0;
		ALTER TABLE email ADD COLUMN trash_time TEXT;
		CREATE TABLE folder (folder_id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, sort INTEGER, create_time TEXT);
		INSERT INTO folder VALUES (5, 1, 'Upstream', 0, '2020-01-01');
		INSERT INTO perm (perm_id, name, perm_key, pid, type, sort) VALUES
			(37, '文件夹', NULL, 0, 0, 1.1), (38, '文件夹添加', 'folder:add', 37, 2, 0);
		UPDATE role SET folder_count = 7;
	`);
	const replies = await Promise.all([request('/setting/websiteConfig'), request('/setting/websiteConfig')]);
	for (const reply of replies) assert.equal(reply.code, 200);
	assert.equal(sqlite.prepare('SELECT 1 FROM role_perm WHERE perm_id = 38').get(), undefined);
	assert.equal(sqlite.prepare('SELECT folder_count FROM role WHERE role_id = 1').get().folder_count, 7);
	assert.equal(sqlite.prepare('SELECT icon FROM folder WHERE folder_id = 5').get().icon, '');
});

test('OAuth binding requires the provider ticket and creates only one account for it', async t => {
	const { env, request, sqlite } = fixture(t);
	await request('/setting/websiteConfig');
	sqlite.exec('UPDATE setting SET github_switch = 0, google_switch = 0');
	await env.kv.delete('setting:');
	const profile = { oauthUserId: 'same-provider-number', platform: 'github', username: 'local-fixture' };
	const { userInfo } = await oauthService.saveAndLogin({ env }, profile);
	await oauthService.saveAndLogin({ env }, { ...profile, platform: 'google' });
	assert.equal(sqlite.prepare('SELECT count(*) AS total FROM oauth').get().total, 2);
	const bind = (email, oauthUserId) => request('/oauth/bindUser', { method: 'PUT', body: { email, oauthUserId } });
	assert.equal((await bind('invalid@example.test', profile.oauthUserId)).code, 401);
	const outcomes = await Promise.all([
		bind('first@example.test', userInfo.oauthUserId), bind('second@example.test', userInfo.oauthUserId)
	]);
	assert.equal(outcomes.filter(outcome => outcome.code === 200).length, 1, JSON.stringify(outcomes));
	assert.equal(sqlite.prepare('SELECT count(*) AS total FROM user').get().total, 1);
	assert.equal(sqlite.prepare('SELECT count(*) AS total FROM account').get().total, 1);
	assert.equal(sqlite.prepare("SELECT user_id FROM oauth WHERE platform = 'google'").get().user_id, 0);
});

test('signed image links survive redirects and serve only sanitized SVG', async t => {
	const { env } = fixture(t);
	const destinations = [];
	t.mock.method(globalThis, 'fetch', async (url, options) => {
		destinations.push(url);
		assert.equal(options.redirect, 'manual');
		assert.match(options.headers.Accept, /image\/svg\+xml/);
		if (url.endsWith('/image')) {
			return new Response(null, { status: 302, headers: { location: '/logo.svg' } });
		}
		return new Response(
			'<svg viewBox="0 0 20 20"><rect width="10" height="10"/><image href="https://fixture.example.test/inline.png"/></svg>',
			{ headers: { 'content-type': 'image/svg+xml' } }
		);
	});
	const target = 'https://fixture.example.test/image';
	const html = await proxyService.rewriteHtml({ env }, '<img src="' + target + '">');
	const signed = new URL(html.match(/src="([^"]+)"/)[1].replaceAll('&amp;', '&'), 'http://local.test');
	assert.equal(new URLSearchParams(signed.search).get('url'), target);
	assert.equal((await proxyService.fetchImage(env, new URLSearchParams({ url: target, emailId: '1' }))).status, 403);
	assert.equal(destinations.length, 0);
	const response = await proxyService.fetchImage(env, signed.searchParams);
	assert.equal(response.status, 200);
	assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
	assert.deepEqual(destinations, [target, 'https://fixture.example.test/logo.svg']);
	const body = await response.text();
	assert.match(body, /<rect\b/);
	assert.doesNotMatch(body, /inline\.png|<image\b/);
});

test('incoming mail falls back to the envelope sender and AI respects the folder limit', async t => {
	const { sqlite, env, api } = await mailFixture(t);
	const { data: folder } = await api('/folder/add', 'POST', { name: 'Existing folder' });
	sqlite.exec(`
		UPDATE role SET folder_count = 1 WHERE role_id = 1;
		INSERT INTO role_perm (role_id, perm_id) SELECT 1, perm_id FROM perm WHERE perm_key = 'ai:classify';
	`);
	await receiveEmail({
		from: 'bounce@example.test',
		to: 'one+fixture@example.test',
		raw: new TextEncoder().encode('To: one@example.test\r\nSubject: Fixture delivery\r\n\r\nFixture content.\r\n'),
		setReject(reason) { assert.fail(reason); }
	}, env);
	const received = (await api('/email/list?accountId=2&full=0')).data.list[0];
	assert.equal(received.sendEmail, 'bounce@example.test');
	assert.equal(received.listText, 'Fixture content.');
	let proposed = 'Other folder';
	env.ai = { async run() { return { response: JSON.stringify({ folderName: proposed }) }; } };
	env.ai_model = '@cf/fixture';
	const classify = () => api('/ai/classify', 'POST', { emailId: received.emailId });
	assert.equal((await classify()).code, 403);
	proposed = 'Existing folder';
	assert.equal((await classify()).data.folder.folderId, folder.folderId);
});
