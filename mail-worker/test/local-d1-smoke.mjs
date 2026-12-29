import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import './fixture.mjs';
import { seedAiPermissions } from '../src/init/permissions.js';
import cryptoUtils from '../src/utils/crypto-utils.js';
import KvConst from '../src/const/kv-const.js';
import { readEventData } from '../../shared/sse.mjs';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const scriptPath = resolve(process.argv[2]);
const forkRef = process.argv[3] || '9af213b';
const upstreamRef = process.argv[4] || 'c2115a4';
const jwtSecret = 'isolated-local-d1-test';
const aiUrl = 'https://ai.fixture.invalid/v1/chat/completions';
const aiKey = 'fixture-ai-key';
const aiModel = 'fixture-model';
const aiRequests = [];
let aiStatus = 200;

async function mockAiGateway(request) {
    const call = {
        url: request.url, method: request.method,
        authorized: request.headers.get('Authorization') === 'Bearer ' + aiKey
    };
    aiRequests.push(call);
    if (request.url !== aiUrl) return new Response(null, { status: 502 });

    const { model, stream } = await request.json();
    call.model = model;
    call.stream = stream === true;
    if (aiStatus >= 300 && aiStatus < 400) {
        return new Response(null, { status: aiStatus, headers: { Location: 'https://redirect.fixture.invalid/second-hop' } });
    }
    if (aiStatus !== 200) return new Response('Fixture gateway error', { status: aiStatus });
    if (!stream) {
        return Response.json({ choices: [{ message: { content: '{"folderName":"AI fixture"}' } }] });
    }
    return new Response('data: {"choices":[{"delta":{"content":"商店明天开门。"}}]}\n\ndata: [DONE]\n\n', {
        headers: { 'Content-Type': 'text/event-stream' }
    });
}

const worker = name => ({
    name, scriptPath, modules: true, modulesRoot: dirname(scriptPath),
    compatibilityDate: '2026-12-07', compatibilityFlags: ['nodejs_als'],
    d1Databases: { db: name + '-db' }, kvNamespaces: { kv: name + '-kv' },
    bindings: { jwt_secret: jwtSecret, admin: 'admin@example.test', domain: ['example.test'] },
    outboundService: mockAiGateway
});

const options = {
    host: '127.0.0.1', port: 0, telemetry: { enabled: false },
    workers: [worker('fresh'), worker('fork'), worker('upstream')]
};
const runtime = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);

// Run the original DDL in the local bindings, leaving historical application
// services out of the fixture. The rebuilt Worker owns every upgrade request.
async function installSnapshot(ref, db) {
    const source = execFileSync('git', ['show', ref + ':mail-worker/src/init/init.js'], { encoding: 'utf8' })
        .replace(/^import .*$/gm, '').replace(/^export \{ dbInit \};$/m, '');
    const init = new Function('settingService', 'userService', 'seedAiPermissions', source + '\nreturn dbInit;');
    const service = init({ refresh() {} }, { initAdmin() {} }, seedAiPermissions);
    await service.init({ env: { db, jwt_secret: jwtSecret }, req: { param: () => jwtSecret }, text: value => value });
}

function requestResponse(endpoint, path, method = 'GET', body, token) {
    const headers = { 'Accept-Language': 'zh-CN' };
    if (token) headers.Authorization = token;
    if (body) headers['Content-Type'] = 'application/json';
    return endpoint.fetch('http://fixture.test/api' + path, {
        method, headers, body: body && JSON.stringify(body)
    });
}

async function request(...args) {
    return (await requestResponse(...args)).json();
}

try {
    const freshDb = await runtime.getD1Database('db', 'fresh');
    const forkDb = await runtime.getD1Database('db', 'fork');
    const upstreamDb = await runtime.getD1Database('db', 'upstream');
    const legacyUser = { email: 'legacy@example.test', password: 'fixture-password' };
    const { hash, salt } = await cryptoUtils.hashPassword(legacyUser.password);
    for (const [name, db, ref] of [['fork', forkDb, forkRef], ['upstream', upstreamDb, upstreamRef]]) {
        await installSnapshot(ref, db);
        await db.batch([
            db.prepare("INSERT INTO user (user_id, type, email, password, salt) VALUES (1, 1, ?, ?, ?)")
                .bind(legacyUser.email, hash, salt),
            db.prepare("INSERT INTO account (account_id, user_id, email) VALUES (1, 1, ?)").bind(legacyUser.email),
            db.prepare("INSERT INTO folder (folder_id, user_id, name) VALUES (17, 1, 'Existing folder')"),
            db.prepare("INSERT INTO email (email_id, user_id, account_id, subject, folder_id) VALUES (20, 1, 1, 'Existing email', 17)"),
            db.prepare("INSERT INTO email (email_id, user_id, account_id, subject, folder_id) VALUES (21, 1, 1, 'Unfiled', ?)")
                .bind(name === 'fork' ? null : 0),
            db.prepare(name === 'fork' ? "UPDATE folder SET icon = 'mdi:star' WHERE folder_id = 17"
                : "UPDATE email SET is_del = 2, trash_time = '2020-01-01' WHERE email_id = 20")
        ]);
        if (name === 'fork') await db.batch([
            db.prepare("INSERT INTO tag (tag_id, user_id, name) VALUES (8, 1, 'Existing tag')"),
            db.prepare("INSERT INTO email_tag (tag_id, email_id) VALUES (8, 20)")
        ]);
    }
    for (const [name, db] of [['fresh', freshDb], ['fork', forkDb], ['upstream', upstreamDb]]) {
        const endpoint = await runtime.getWorker(name);
        const kv = await runtime.getKVNamespace('kv', name);
        const notice = await requestResponse(endpoint, '/init/legacy-route');
        assert.equal(notice.status, 200);
        assert.match(await notice.text(), /自动初始化/);
        assert.equal((await request(endpoint, '/setting/websiteConfig')).code, 200);
        for (let attempt = 0; attempt < 2; attempt++) {
            await kv.delete(KvConst.SETTING);
            assert.equal((await request(endpoint, '/setting/websiteConfig')).code, 200);
            assert.equal(await db.prepare("SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('agent_event','agent_event_job')").first('count(*)'), 2);
            assert.equal(await db.prepare("SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name='event_stop'").first('count(*)'), 1);
        }
        assert.equal(await db.prepare("SELECT count(*) FROM perm WHERE perm_key LIKE 'ai:%'").first('count(*)'), 5);
        if (name !== 'fresh') {
            const login = await request(endpoint, '/login', 'POST', legacyUser);
            assert.equal(login.code, 200, login.message);
            const token = login.data.token;
            if (name === 'upstream') {
                const trash = await request(endpoint, '/email/list?folder=trash&full=0', 'GET', null, token);
                assert.equal(trash.data.list[0].emailId, 20);
                assert.equal((await request(endpoint, '/email/restore', 'PUT', { emailIds: [20] }, token)).code, 200);
            }
            const list = await request(endpoint, '/email/list?folderId=17&full=0', 'GET', null, token);
            assert.equal(list.data.list[0].emailId, 20);
            const inbox = await request(endpoint, '/email/list?accountId=1&full=0', 'GET', null, token);
            assert.deepEqual(inbox.data.list.map(row => row.emailId), [21]);
        }
    }
    assert.equal(await forkDb.prepare('SELECT icon FROM folder WHERE folder_id = 17').first('icon'), 'mdi:star');
    assert.equal(await forkDb.prepare('SELECT tag_id FROM email_tag WHERE email_id = 20').first('tag_id'), 8);
    console.log('PASS bundled Worker on local D1, clean install and data-preserving repeat upgrades from both snapshots');

    const endpoint = await runtime.getWorker('fresh');
    const freshRequest = (path, method, body, token) => request(endpoint, path, method, body, token);
    const account = { email: 'one@example.test', password: 'fixture-password' };
    assert.equal((await freshRequest('/register', 'POST', account)).code, 200);
    const { data: { token } } = await freshRequest('/login', 'POST', account);
    await freshDb.batch([
        freshDb.prepare("INSERT INTO email (email_id, user_id, account_id, subject) VALUES (1, 1, 1, 'Own'), (2, 2, 2, 'Other')")
    ]);
    const { data: { tagId } } = await freshRequest('/tag/add', 'POST', { name: 'Local D1' }, token);
    const rejected = await freshRequest('/email/set-tags', 'PUT', { emailIds: [1, 2], tagIds: [tagId], mode: 'add' }, token);
    assert.equal(rejected.code, 404);
    assert.equal((await freshRequest('/email/list-by-tag?tagId=' + tagId, 'GET', null, token)).data.total, 0);
    assert.equal((await freshRequest('/email/set-tags', 'PUT', { emailIds: [1], tagIds: [tagId], mode: 'add' }, token)).code, 200);
    assert.equal((await freshRequest('/email/list-by-tag?tagId=' + tagId, 'GET', null, token)).data.total, 1);
    console.log('PASS local D1 login, mixed-owner batch rejection and tag list readback');

    await freshDb.prepare(`
        INSERT INTO role_perm (role_id, perm_id)
        SELECT 1, perm_id FROM perm WHERE perm_key IN ('setting:set', 'ai:use', 'ai:classify')
    `).run();
    const aiSettings = await freshRequest('/setting/set', 'PUT', {
        aiApiUrl: aiUrl, aiApiKey: aiKey, aiModel
    }, token);
    assert.equal(aiSettings.code, 200, aiSettings.message);

    async function translate() {
        const response = await requestResponse(endpoint, '/ai/chat', 'POST', {
            action: 'translate', content: 'The store opens tomorrow.', language: '中文'
        }, token);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /^text\/event-stream/);
        const events = [];
        for await (const data of readEventData(response.body)) {
            events.push(data === '[DONE]' ? data : JSON.parse(data));
        }
        return events;
    }

    function assertSingleAiRequest(stream) {
        assert.deepEqual(aiRequests.splice(0), [{
            url: aiUrl, method: 'POST', authorized: true, model: aiModel, stream
        }]);
    }

    assert.deepEqual(await translate(), [{ content: '商店明天开门。' }, '[DONE]']);
    assertSingleAiRequest(true);
    const classification = await freshRequest('/ai/classify', 'POST', { emailId: 1 }, token);
    assert.equal(classification.code, 200, classification.message);
    assert.equal(classification.data.folder.name, 'AI fixture');
    assertSingleAiRequest(false);

    for (const status of [300, 301, 302, 303, 304, 307, 308, 401]) {
        aiStatus = status;
        assert.deepEqual(await translate(), [{ error: 'AI 服务未能完成请求' }]);
        assertSingleAiRequest(true);
    }
    aiStatus = 404;
    const [missing, ...remaining] = await translate();
    assert.match(missing.error, /404/);
    assert.deepEqual(remaining, []);
    assertSingleAiRequest(true);
    console.log('PASS external AI streams and JSON requests, 3xx refusal without a second hop, and 401/404 errors');
} finally {
    await runtime.dispose();
}
