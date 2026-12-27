import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { dbInit } from './fixture.mjs';

const require = createRequire(import.meta.url);
const { Miniflare } = createRequire(require.resolve('wrangler/package.json'))('miniflare');
const scriptPath = resolve(process.argv[2]);
const jwtSecret = 'isolated-local-d1-test';
const worker = name => ({
    name, scriptPath, modules: true, modulesRoot: dirname(scriptPath),
    compatibilityDate: '2025-06-04', compatibilityFlags: ['nodejs_als'],
    d1Databases: { db: name + '-db' }, kvNamespaces: { kv: name + '-kv' },
    bindings: { jwt_secret: jwtSecret, admin: 'admin@example.test', domain: ['example.test'] }
});

const runtime = new Miniflare({
    host: '127.0.0.1', port: 0, telemetry: { enabled: false },
    workers: [worker('fresh'), worker('legacy')]
});
try {
    const freshDb = await runtime.getD1Database('db', 'fresh');
    const legacyDb = await runtime.getD1Database('db', 'legacy');
    await dbInit.intDB({ env: { db: legacyDb } });
    await legacyDb.batch([
        legacyDb.prepare('ALTER TABLE setting RENAME COLUMN auto_refresh TO auto_refresh_time'),
        legacyDb.prepare("ALTER TABLE setting ADD COLUMN ai_api_url TEXT NOT NULL DEFAULT 'https://fixture.example.test'"),
        legacyDb.prepare('ALTER TABLE email ADD COLUMN folder_id INTEGER DEFAULT NULL'),
        legacyDb.prepare('CREATE TABLE folder (folder_id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, icon TEXT, sort INTEGER, create_time TEXT)'),
        legacyDb.prepare("INSERT INTO folder VALUES (17, 1, 'Existing folder', 'mdi:star', 3, '2020-01-01')"),
        legacyDb.prepare("INSERT INTO email (email_id, user_id, account_id, subject, folder_id) VALUES (20, 1, 1, 'Existing email', 17)")
    ]);
    for (const [name, db] of [['fresh', freshDb], ['legacy', legacyDb]]) {
        const endpoint = await runtime.getWorker(name);
        for (let attempt = 0; attempt < 2; attempt++) {
            const response = await endpoint.fetch('http://fixture.test/api/init/' + jwtSecret);
            assert.equal(response.status, 200);
            assert.equal(await response.text(), 'success');
        }
        assert.equal(await db.prepare("SELECT count(*) FROM perm WHERE perm_key LIKE 'ai:%'").first('count(*)'), 5);
    }
    assert.equal(await legacyDb.prepare('SELECT icon FROM folder WHERE folder_id = 17').first('icon'), 'mdi:star');
    assert.equal(await legacyDb.prepare('SELECT folder_id FROM email WHERE email_id = 20').first('folder_id'), 17);
    console.log('PASS bundled Worker on isolated local D1, clean install and partial legacy schema initialized twice');

    const endpoint = await runtime.getWorker('fresh');
    async function request(path, method = 'GET', body, token) {
        const headers = token ? { Authorization: token } : {};
        const response = await endpoint.fetch('http://fixture.test/api' + path, {
            method, headers, body: body && JSON.stringify(body)
        });
        return response.json();
    }
    const account = { email: 'one@example.test', password: 'fixture-password' };
    assert.equal((await request('/register', 'POST', account)).code, 200);
    const { data: { token } } = await request('/login', 'POST', account);
    await freshDb.batch([
        freshDb.prepare("INSERT INTO email (email_id, user_id, account_id, subject) VALUES (1, 1, 1, 'Own'), (2, 2, 2, 'Other')")
    ]);
    const { data: { tagId } } = await request('/tag/add', 'POST', { name: 'Local D1' }, token);
    const rejected = await request('/email/set-tags', 'PUT', { emailIds: [1, 2], tagIds: [tagId], mode: 'add' }, token);
    assert.equal(rejected.code, 404);
    assert.equal((await request('/email/list-by-tag?tagId=' + tagId, 'GET', null, token)).data.total, 0);
    assert.equal((await request('/email/set-tags', 'PUT', { emailIds: [1], tagIds: [tagId], mode: 'add' }, token)).code, 200);
    assert.equal((await request('/email/list-by-tag?tagId=' + tagId, 'GET', null, token)).data.total, 1);
    console.log('PASS local D1 login, mixed-owner batch rejection and tag list readback');
} finally {
    await runtime.dispose();
}
