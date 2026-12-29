import cryptoUtils from '../src/utils/crypto-utils.js';
import assert from 'node:assert/strict';
import { protocol } from '../src/agent/transport.js';
import { hash } from '../src/agent/access.js';
export async function agentWeb({ page, base, env, sqlite }) {
	const button = (name) => page.getByRole('button', { name, exact: true });
	const text = (name) => page.getByText(name, { exact: true });
	await page.goto(base + '/settings', { waitUntil: 'domcontentloaded' });
	await button('新建智能体').click();
	await page.getByPlaceholder('智能体名称').fill('Web fixture');
	await button('创建').click();
	await button('添加连接').click();
	await page.getByRole('dialog', { name: '添加连接' }).waitFor();

	await text('Token').click();
	await page.getByPlaceholder('客户端名称').fill('Laptop');
	await button('创建 Token').click();
	await button('复制 Token').click();
	const secret = await page.evaluate(() => window.fixtureClipboard.text);
	assert.ok(secret.startsWith('cm_'));
	await page.keyboard.press('Escape');
	await text('Laptop').waitFor();
	await page.goto(base + '/system-settings', { waitUntil: 'domcontentloaded' });
	await button('新建智能体').click();
	await text('管理全站').click();
	await button('新建专用地址').click();

	const address = page.locator('.el-dialog:visible').filter({ has: page.locator('.add-email-turnstile') });
	await address.locator('input').first().fill('worker');
	await address.locator('.btn').click();
	await page.getByPlaceholder('智能体名称').fill('Web admin');
	await button('创建').click();

	await page.getByText('Web admin', { exact: false }).first().waitFor();
	console.log('PASS personal Token creation and site-only independent address in settings');
	const callback = base + '/login';
	env.mcp_clients = [{ client_id: 'pre', client_name: 'Example desktop', redirect_uris: [callback] }];
	const params = new URLSearchParams({
		client_id: 'pre',
		redirect_uri: callback,
		resource: base + '/mcp',
		response_type: 'code',
		code_challenge_method: 'S256',
		code_challenge: await hash('a'.repeat(48)),
	});
	const auth = await protocol.request(base + '/oauth/authorize?' + params, {}, env);
	const password = 'isolated-browser';
	const record = await cryptoUtils.hashPassword(password);
	sqlite.prepare('UPDATE user SET password=?,salt=? WHERE user_id=1').run(record.hash, record.salt);
	await page.evaluate(() => {
		sessionStorage.setItem('fixtureLogin', '1');
		localStorage.removeItem('token');
	});
	await page.goto(base + auth.headers.get('location'), { waitUntil: 'domcontentloaded' });
	await page.waitForURL(/\/login$/);
	await page.locator('#login-box input[type=text]:visible').first().fill('admin');
	await page.locator('#login-box input[type=password]:visible').first().fill(password);
	await page.locator('#login-box .btn:visible').first().click();
	await page.waitForURL(/agent-consent/);
	console.log('PASS signed-out OAuth returns to consent after browser login');
	await text('Example desktop').waitFor();
	await text('管理全站').click();
	await text('此客户端能查看全站邮件、删除用户和修改系统设置，执行前不会再询问你。').waitFor();
	await text('个人邮箱').click();
	await button('允许连接').click();
	await page.waitForURL(/code=/);
	assert.equal(sqlite.prepare("SELECT count(*) n FROM agent_link WHERE client='pre'").get().n, 1);
	console.log('PASS OAuth pre-registered client consent with explicit site warning');
	const store = new Map();
	env.kv.getWithMetadata = async (key) => ({ value: store.get(key) });
	const put = env.kv.put;
	env.kv.put = async (key, v, options) => (key.startsWith('agent-drafts/') ? store.set(key, v) : put(key, v, options));
	const call = async (data) => {
		const version = '2026-07-28';
		const response = await protocol.request(
			base + '/mcp',
			{
				method: 'POST',
				headers: {
					Authorization: 'Bearer ' + secret,
					'Content-Type': 'application/json',
					'MCP-Protocol-Version': version,
					'Mcp-Method': 'tools/call',
					'Mcp-Name': 'draft_save',
				},
				body: JSON.stringify({
					jsonrpc: '2.0',
					id: 1,
					method: 'tools/call',
					params: { _meta: { 'io.modelcontextprotocol/protocolVersion': version }, name: 'draft_save', arguments: data },
				}),
			},
			env,
		);
		assert.equal(response.status, 200);
		return JSON.parse((await response.json()).result.content[0].text);
	};
	const draft = await call({ subject: 'Shared draft', text: 'First version', attachments: [{ filename: 'example.txt', content: 'YWJj' }] });
	await page.goto(base + '/drafts', { waitUntil: 'domcontentloaded' });
	await text('Shared draft').click();
	await text('example.txt').waitFor();
	const body = page.frameLocator('iframe.tox-edit-area__iframe').locator('body');
	await body.getByText('First version').waitFor();
	await body.fill('From web');
	await call({ ...draft, subject: 'From agent', text: 'Changed' });
	await page.locator('.write-box .title > div').last().click();
	await text('草稿已更新，你的修改已另存为副本').waitFor();
	await text('From agent').first().waitFor();
	const copy = sqlite.prepare("SELECT body FROM agent_draft WHERE id<>?").get(draft.id);
	assert.match(JSON.parse(copy.body).text, /From web/);
	await text('Shared draft').click();
	await body.getByText('From web').waitFor();
	await text('example.txt').waitFor();
	console.log('PASS TinyMCE cloud draft with attachment, simultaneous save and reopened copy');
}
