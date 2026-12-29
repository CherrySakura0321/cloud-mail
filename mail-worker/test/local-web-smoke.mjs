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
let nextAi = { parts: [] };
let lastAiMessages;
let releaseAi;
let sentDraft;
let releaseDelete;
let pendingDelete;
let messageRequests = 0;
env.ai = {
    async run(_model, { messages }) {
        lastAiMessages = messages;
        return modelStream(nextAi);
    },
};

function modelStream({ parts, pause }) {
    const events = parts.map(response => 'data: ' + JSON.stringify({ response }) + '\n\n');
    events.push('data: [DONE]\n\n');
    const encoder = new TextEncoder();
    let index = 0;
    let cancelled = false;
    return new ReadableStream({
        async pull(controller) {
            if (index === 1 && pause) await pause;
            if (cancelled) return;
            if (index === events.length) return controller.close();
            const bytes = encoder.encode(events[index++]);
            controller.enqueue(bytes.slice(0, 7));
            controller.enqueue(bytes.slice(7));
        },
        cancel() { cancelled = true; },
    });
}

function pauseAi(parts) {
    const { promise, resolve } = Promise.withResolvers();
    nextAi = { parts, pause: promise };
    releaseAi = resolve;
}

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
            if (localUrl.pathname === '/email/message') messageRequests++;
            const init = { method: req.method, headers: req.headers };
            if (!['GET', 'HEAD'].includes(req.method)) {
                const chunks = [];
                for await (const value of req) chunks.push(value);
                init.body = Buffer.concat(chunks);
            }
            if (localUrl.pathname === '/email/send' && req.method === 'POST') {
                sentDraft = JSON.parse(init.body.toString());
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ code: 200, data: [{ emailId: 99, subject: sentDraft.subject }] }));
                return;
            }
            if (localUrl.pathname === '/email/delete' && pendingDelete) {
                const responseGate = pendingDelete;
                pendingDelete = null;
                await responseGate;
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ code: 500, message: 'Fixture delete rejected' }));
                return;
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
    const imageRequests = [];
    await context.route('**/*', route => {
        const url = route.request().url();
        if (url.startsWith('https://tracking.fixture.invalid/')) imageRequests.push(url);
        return url.startsWith(base + '/') ? route.continue() : route.abort();
    });
    await context.addInitScript(({value, lang}) => {
        if (!sessionStorage.getItem('fixtureLogin')) localStorage.setItem('token', value);
        localStorage.setItem('setting', JSON.stringify({ lang }));
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                async write([item]) {
                    if (window.fixturePlainClipboard) throw new Error('Fixture only accepts text');
                    window.fixtureClipboard = {
                        html: await (await item.getType('text/html')).text(),
                        text: await (await item.getType('text/plain')).text(),
                    };
                },
                async writeText(text) { window.fixtureClipboard = { text }; },
            },
        });
    }, {value:token, lang:process.argv[5]==='agent'?'zh':'en'});
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    if (process.argv[5] === 'agent') {
        const {agentWeb}=await import('./agent-web.mjs');
        await agentWeb({page,base,env,sqlite});
    } else {
    await page.goto(base + '/email-folder/1', { waitUntil: 'domcontentloaded' });
    const prefetched = page.waitForResponse(response => new URL(response.url()).pathname === '/api/email/message');
    await page.getByText('Fixture message', { exact: true }).hover();
    await prefetched;
    const detailRequests = messageRequests;
    await page.getByText('Fixture message', { exact: true }).click();
    await page.waitForURL(/\/messages\/1/);
    await page.getByText('Fixture message body', { exact: true }).waitFor();
    assert.equal(messageRequests, detailRequests);
    assert.match(page.url(), /\/messages\/1/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Fixture message body', { exact: true }).waitFor();
    await page.locator('.folder-badge').getByText('Fixture Archive').waitFor();
    await page.getByText('Add Tag', { exact: true }).click();
    await page.getByRole('dialog').getByText('Fixture Tag', { exact: true }).click();
    await page.locator('.tag-badge').getByText('Fixture Tag').waitFor();
    assert.equal(sqlite.prepare('SELECT tag_id FROM email_tag WHERE email_id = 1').get().tag_id, 1);
    console.log('PASS hover prefetch reused, direct details reload and tag update');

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

    const failedDelete = Promise.withResolvers();
    pendingDelete = failedDelete.promise;
    releaseDelete = failedDelete.resolve;
    await page.getByText('Second fixture', { exact: true }).click({ button: 'right' });
    await page.getByText('Move to Trash', { exact: true }).click();
    await page.getByText('Second fixture', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(sqlite.prepare('SELECT is_del FROM email WHERE email_id = 2').get().is_del, 0);
    releaseDelete();
    await page.getByText('Second fixture', { exact: true }).waitFor();
    console.log('PASS optimistic removal restores the row when the request fails');

    await page.goto(base + '/email-folder/1', { waitUntil: 'domcontentloaded' });
    await page.getByText('Second fixture', { exact: true }).click({ button: 'right' });
    const [deleted] = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === '/api/email/delete'),
        page.getByText('Move to Trash', { exact: true }).click()
    ]);
    assert.equal((await deleted.json()).code, 200);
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

    async function openAi(container, action) {
        await page.locator(container).getByRole('button', { name: 'AI actions', exact: true }).click();
        await page.locator('.ai-action-item:visible').getByText(action, { exact: true }).click();
        return page.getByRole('dialog', { name: action, exact: true });
    }

    async function generate() {
        const dialog = await openAi('.write-box', 'AI Generate');
        await dialog.locator('textarea').fill('Write a test message');
        await dialog.getByRole('button', { name: 'AI Generate', exact: true }).click();
        return dialog;
    }

    await page.getByRole('button', { name: 'Compose' }).click();
    const body = page.frameLocator('iframe.tox-edit-area__iframe').locator('body');
    await body.waitFor();
    const plain = 'Draft line one\nDraft line <b>literal text</b>';
    nextAi = { parts: [plain] };
    let aiDialog = await generate();
    await aiDialog.locator('.ai-text br').waitFor({ state: 'attached' });
    await page.evaluate(() => { window.fixturePlainClipboard = true; });
    await aiDialog.getByRole('button', { name: 'Copy', exact: true }).click();
    await page.waitForFunction(() => window.fixtureClipboard?.text?.startsWith('Draft line one'));
    assert.deepEqual(await page.evaluate(() => window.fixtureClipboard), { text: plain });
    await aiDialog.getByRole('button', { name: 'Insert to Editor', exact: true }).click();
    await body.getByText(/literal text/).waitFor();
    assert.equal(await body.locator('b').count(), 0);
    assert.equal((await body.innerText()).trim(), plain);
    console.log('PASS multiline plain AI text and clipboard fallback');

    pauseAi([
        '## Delivery details\n\nFirst **bol',
        'd** and *italic*.\n\n- An item\n- Another item\n\n3. A step\n4. The next step\n\n> Quoted detail\n\n',
        'Use `inline` code.\n\n```js\nconst count = 1\n```\n\n' +
            '[Delivery link](https://example.test/details) [Email team](mailto:team@example.test)\n\n' +
            '[Unsafe](javascript:void(0)) [Embedded](data:text/html,blocked) [Relative](/ignored)\n\n' +
            '![image label](https://tracking.fixture.invalid/markdown.png)\n\n' +
            '<img src="https://tracking.fixture.invalid/raw.png" onerror="void(0)">',
    ]);
    aiDialog = await generate();
    const preview = aiDialog.locator('.ai-text');
    await preview.getByRole('heading', { name: 'Delivery details' }).waitFor();
    assert.equal(await preview.locator('strong').count(), 0);
    assert.equal(await aiDialog.getByRole('button', { name: 'Insert to Editor', exact: true }).count(), 0);
    releaseAi();
    await aiDialog.getByRole('button', { name: 'Insert to Editor', exact: true }).waitFor();

    const formats = ['h2', 'p > strong', 'p > em', 'ul > li', 'ol[start="3"] > li', 'blockquote', 'p > code', 'pre > code'];
    for (const selector of formats) assert.ok(await preview.locator(selector).count(), selector);
    assert.equal(await preview.locator('ul').evaluate(list => getComputedStyle(list).listStyleType), 'disc');
    assert.equal(await preview.locator('ol').evaluate(list => getComputedStyle(list).listStyleType), 'decimal');
    const hrefs = await preview.locator('a[href]').evaluateAll(links => links.map(link => link.getAttribute('href')));
    assert.deepEqual(hrefs, ['https://example.test/details', 'mailto:team@example.test']);
    assert.equal(await preview.locator('img, [src], [onerror]').count(), 0);
    await page.setViewportSize({ width: 390, height: 760 });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    const bounds = await aiDialog.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    await page.evaluate(() => { window.fixturePlainClipboard = false; });
    await aiDialog.getByRole('button', { name: 'Copy', exact: true }).click();
    await page.waitForFunction(() => window.fixtureClipboard?.html?.includes('<h2>Delivery details</h2>'));
    assert.match((await page.evaluate(() => window.fixtureClipboard)).text, /First bold and italic/);
    await aiDialog.getByRole('button', { name: 'Insert to Editor', exact: true }).click();
    await body.locator('h2').getByText('Delivery details', { exact: true }).waitFor();
    for (const selector of formats) assert.ok(await body.locator(selector).count(), selector);
    assert.equal(await body.locator('img, [onerror]').count(), 0);
    assert.deepEqual(imageRequests, []);
    console.log('PASS safe streamed Markdown preview, rich clipboard, narrow dark dialog and editable TinyMCE markup');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(base + '/inbox/messages/1', { waitUntil: 'domcontentloaded' });
    nextAi = { parts: ['## Translation preview'] };
    aiDialog = await openAi('.header-actions', 'AI Translate');
    await aiDialog.getByRole('heading', { name: 'Translation preview' }).waitFor();
    pauseAi(['## Regenerated translation', '\n\nLate cancelled text']);
    await aiDialog.getByRole('button', { name: 'Regenerate', exact: true }).click();
    await aiDialog.getByRole('heading', { name: 'Regenerated translation' }).waitFor();
    await aiDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await aiDialog.waitFor({ state: 'hidden' });
    releaseAi();

    nextAi = { parts: ['## Reply draft\n\nA **draft** answer.'] };
    aiDialog = await openAi('.header-actions', 'AI Reply');
    await aiDialog.getByRole('button', { name: 'Insert to Editor', exact: true }).click();
    await body.getByRole('heading', { name: 'Reply draft' }).waitFor();
    const original = body.locator('[data-mail-quote="body"]');
    assert.match(await body.innerHTML(), /Fixture message body/);
    await original.getByText('Fixture message body').waitFor();
    await page.evaluate(() => {
        const textarea = document.querySelector('.write-box .editor-box textarea');
        const editor = window.tinymce.get(textarea.id);
        const quote = editor.getBody().querySelector('[data-mail-quote="body"]');
        const wrapper = editor.getDoc().createElement('div');
        quote.before(wrapper);
        wrapper.append(quote);
        wrapper.insertAdjacentHTML(
            'afterend', '<div>Keep this closing<br>--&nbsp;<br>Fixture signature</div>'
        );
        editor.dispatch('change');
    });
    nextAi = { parts: ['## Revised body\n\nFirst line\nSecond line with **approval**.'] };
    aiDialog = await openAi('.write-box', 'AI Polish');
    await aiDialog.getByRole('button', { name: 'Replace Body', exact: true }).click();
    assert.match(lastAiMessages[1].content, /A draft answer/);
    assert.doesNotMatch(lastAiMessages[1].content, /Fixture message body|Fixture signature/);
    await body.getByRole('heading', { name: 'Revised body' }).waitFor();
    await body.getByText('Fixture signature').waitFor();
    await original.getByText('Fixture message body').waitFor();
    assert.equal(await body.getByText('Late cancelled text').count(), 0);
    console.log('PASS regenerate and cancel, and rich reply and polish preserve the quotation and signature');

    await page.locator('.write-box .title > div').last().click();
    await page.locator('.el-message-box').getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.locator('.write-box').waitFor({ state: 'hidden' });
    await page.goto(base + '/drafts', { waitUntil: 'domcontentloaded' });
    await page.getByText('Re: Fixture message', { exact: true }).click();
    await body.getByRole('heading', { name: 'Revised body' }).waitFor();
    await body.locator('strong').getByText('approval').waitFor();
    await page.locator('.write-box').getByRole('button', { name: 'Reply', exact: true }).click();
    await page.getByText('Send successful', { exact: true }).waitFor();
    assert.match(sentDraft.content, /<h2>Revised body<\/h2>/);
    assert.match(sentDraft.content, /<strong>approval<\/strong>/);
    assert.match(sentDraft.content, /data-mail-quote="body"/);
    assert.match(sentDraft.text, /First line\nSecond line with approval/);
    assert.match(sentDraft.text, /Fixture signature/);
    assert.match(sentDraft.text, /Fixture message body/);
    console.log('PASS saved and reopened rich draft sends HTML and readable plain text to the local fixture');
    }
    assert.deepEqual(errors, []);
} finally {
    releaseAi?.();
    releaseDelete?.();
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    cleanDb();
}
