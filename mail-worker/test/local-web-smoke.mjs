import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { fixture, app } from './fixture.mjs';

const { chromium } = await import(pathToFileURL(process.argv[3]).href);
const assets = resolve(process.argv[2]);
let cleanDb;
const { env, sqlite, init, session } = fixture({ after(fn) { cleanDb = fn; } });
await init();
sqlite.exec(`
    UPDATE setting SET auto_refresh = 1, sync_delete = 1;
    INSERT INTO user (user_id, email, password, salt) VALUES (1, 'admin@example.test', '', '');
    INSERT INTO account (account_id, user_id, email) VALUES (1, 1, 'admin@example.test');
    INSERT INTO folder (folder_id, user_id, name, icon) VALUES (1, 1, 'Fixture Archive', 'mdi:archive');
    INSERT INTO tag (tag_id, user_id, name) VALUES (1, 1, 'Fixture Tag');
    INSERT INTO email (email_id, user_id, account_id, subject, send_email, text, folder_id)
        VALUES (1, 1, 1, 'Fixture message', 'sender@example.test', 'Fixture message body', 1),
               (2, 1, 1, 'Second fixture', 'sender@example.test', 'Second body', 1);
`);
await init();
env.ai = { async run() { return { response: 'Draft line <b>literal text</b>' }; } };
const token = await session(1, env.admin);
const mimetypes = new Map([
    ['.html', 'text/html'], ['.css', 'text/css'], ['.js', 'text/javascript'],
    ['.json', 'application/json'], ['.webmanifest', 'application/manifest+json'], ['.png', 'image/png']
]);
const server = createServer(async (req, res) => {
    try {
        const localUrl = new URL(req.url, base);
        if (localUrl.pathname.startsWith('/api/')) {
            localUrl.pathname = localUrl.pathname.slice(4);
            const init = { method: req.method, headers: req.headers };
            if (!['GET', 'HEAD'].includes(req.method)) {
                const chunks = [];
                for await (const value of req) chunks.push(value);
                init.body = Buffer.concat(chunks);
            }
            const response = await app.fetch(new Request(localUrl, init), env);
            res.writeHead(response.status, Object.fromEntries(response.headers));
            if (response.body) Readable.fromWeb(response.body).pipe(res);
            else res.end();
            return;
        }
        const file = resolve(assets, '.' + decodeURIComponent(localUrl.pathname));
        assert.ok(file === assets || file.startsWith(assets + sep));
        const hasFile = (await stat(file).catch(() => null))?.isFile();
        const target = hasFile ? file : resolve(assets, 'index.html');
        res.writeHead(200, { 'content-type': mimetypes.get(extname(target)) ?? 'application/octet-stream' });
        res.end(await readFile(target));
    } catch {
        if (!res.headersSent) res.writeHead(500);
        res.end();
    }
});
await new Promise(resolve => server.listen({ host: '127.0.0.1', port: 0 }, resolve));
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
    browser = await chromium.launch({
        executablePath: process.argv[4], headless: true, timeout: 8000,
        args: ['--disable-background-networking', '--disable-component-update', '--renderer-process-limit=2']
    });
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    await context.addInitScript(value => {
        localStorage.setItem('token', value);
        localStorage.setItem('setting', JSON.stringify({ lang: 'en' }));
    }, token);
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await page.goto(base + '/email-folder/1', { waitUntil: 'domcontentloaded' });
    await page.getByText('Fixture message', { exact: true }).click();
    await page.waitForURL(/\/messages\/1/);
    await page.getByText('Fixture message body', { exact: true }).waitFor();
    assert.match(page.url(), /\/messages\/1/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Fixture message body', { exact: true }).waitFor();
    await page.locator('.folder-badge').getByText('Fixture Archive').waitFor();
    await page.getByText('Add Tag', { exact: true }).click();
    await page.getByRole('dialog').getByText('Fixture Tag', { exact: true }).click();
    await page.locator('.tag-badge').getByText('Fixture Tag').waitFor();
    assert.equal(sqlite.prepare('SELECT tag_id FROM email_tag WHERE email_id = 1').get().tag_id, 1);
    console.log('PASS folder list, direct details reload and tag update');

    await page.goto(base + '/email-folder/1', { waitUntil: 'domcontentloaded' });
    await page.getByText('Second fixture', { exact: true }).click({ button: 'right' });
    await page.getByText('Add Tag', { exact: true }).click();
    await page.getByRole('dialog').getByText('Fixture Tag', { exact: true }).click();
    await page.getByRole('dialog').getByText('Fixture Tag', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(sqlite.prepare('SELECT count(*) AS total FROM email_tag WHERE tag_id = 1').get().total, 2);
    await page.locator('.email-container .header-actions label.el-checkbox').click();
    await page.getByTitle('Batch Tag', { exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove Tag' }).click();
    await page.getByRole('dialog').getByText('Fixture Tag', { exact: true }).click();
    await page.getByRole('dialog').getByText('Fixture Tag', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(sqlite.prepare('SELECT count(*) AS total FROM email_tag WHERE tag_id = 1').get().total, 0);
    console.log('PASS row context menu and batch tag removal');

    await page.getByText('Second fixture', { exact: true }).click({ button: 'right' });
    await page.getByText('Move to Trash', { exact: true }).click();
    await page.getByText('Second fixture', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(sqlite.prepare('SELECT is_del FROM email WHERE email_id = 2').get().is_del, 2);
    await page.locator('.el-menu-item').getByText('Trash', { exact: true }).click();
    await page.getByText('Second fixture', { exact: true }).click();
    await page.waitForURL(/\/trash\/messages\/2/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Second body', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Restore message', exact: true }).click();
    await page.waitForURL(/\/trash$/);
    assert.deepEqual({ ...sqlite.prepare('SELECT is_del, folder_id FROM email WHERE email_id = 2').get() }, {
        is_del: 0, folder_id: 1
    });
    console.log('PASS trash from context menu, direct trash detail, and restoration to original folder');

    await page.goto(base + '/folder-manage', { waitUntil: 'domcontentloaded' });
    await page.locator('.folder-manage').getByRole('button', { name: 'New Folder' }).click();
    const folderEditor = page.getByRole('dialog');
    await folderEditor.getByRole('textbox').first().fill('Created in browser');
    await folderEditor.getByPlaceholder('mdi:folder-outline').fill('mdi:archive');
    await folderEditor.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.locator('.folder-manage').getByText('Created in browser', { exact: true }).waitFor();
    assert.equal(sqlite.prepare("SELECT icon FROM folder WHERE name = 'Created in browser'").get().icon, 'mdi:archive');
    console.log('PASS shared folder editor and icon persistence');

    await page.goto(base + '/analysis', { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: 'Email Report' }).click();
    await page.getByRole('button', { name: 'Refresh', exact: true }).waitFor();
    await page.locator('.trend-line canvas').waitFor({ state: 'attached' });
    console.log('PASS report navigation and chart rendering');

    await page.getByRole('button', { name: 'Compose' }).click();
    await page.locator('iframe.tox-edit-area__iframe').waitFor();
    await page.locator('.write-box .button-item .att-add').last().click();
    await page.getByText('AI Generate', { exact: true }).click();
    await page.getByRole('dialog', { name: 'AI Generate' }).locator('textarea').fill('Write a test message');
    await page.getByRole('dialog', { name: 'AI Generate' }).getByRole('button', { name: 'AI Generate' }).click();
    await page.getByRole('dialog', { name: 'AI Generate' }).getByText('Draft line <b>literal text</b>', { exact: true }).waitFor();
    await page.getByRole('dialog', { name: 'AI Generate' }).getByRole('button', { name: /insert/i }).click();
    const body = page.frameLocator('iframe.tox-edit-area__iframe').locator('body');
    await body.getByText('Draft line <b>literal text</b>', { exact: true }).waitFor();
    assert.equal(await body.locator('b').count(), 0);
    console.log('PASS AI stream playback and escaped TinyMCE insertion');
    assert.deepEqual(errors, []);
} finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    cleanDb();
}
