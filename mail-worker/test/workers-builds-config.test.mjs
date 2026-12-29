import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { experimental_readRawConfig } from 'wrangler';

const script = fileURLToPath(new URL('../scripts/prepare-workers-builds.mjs', import.meta.url));
const template = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const ids = {
	D1_DATABASE_ID: '00000000-0000-4000-8000-000000000001',
	KV_NAMESPACE_ID: '00000000000000000000000000000002',
};

function fixture(t, extra = '') {
	const cwd = mkdtempSync(join(tmpdir(), 'cloud-mail-deploy-config-'));
	const input = join(cwd, 'wrangler.toml');
	const output = join(cwd, 'wrangler.workers-builds.json');
	writeFileSync(input, template + extra);
	t.after(() => {
		rmSync(output, { force: true });
		rmSync(input);
		rmdirSync(cwd);
	});

	return {
		input, output,
		prepare(variables = ids) {
			return spawnSync(process.execPath, [script], {
				cwd, env: { SystemRoot: process.env.SystemRoot, WRANGLER_SEND_METRICS: 'false', ...variables },
				encoding: 'utf8', timeout: 12000,
			});
		},
	};
}

test('Workers Builds adds both required bindings without replacing existing configuration', t => {
	const { input, output, prepare } = fixture(t, `

[[d1_databases]]
binding = "reports"
database_name = "reports-fixture"
database_id = "00000000-0000-4000-8000-000000000003"

[[kv_namespaces]]
binding = "limits"
id = "00000000000000000000000000000004"

[[r2_buckets]]
binding = "r2"
bucket_name = "attachments-fixture"
`);

	const source = readFileSync(input, 'utf8');
	const { rawConfig } = experimental_readRawConfig({ config: input }, { useRedirectIfAvailable: false });
	const first = prepare();
	assert.equal(first.status, 0, first.stderr);
	const generated = readFileSync(output, 'utf8');
	const expected = {
		...rawConfig,
		d1_databases: [...rawConfig.d1_databases, {
			binding: 'db', database_name: 'cloud-mail', database_id: ids.D1_DATABASE_ID,
		}],
		kv_namespaces: [...rawConfig.kv_namespaces, { binding: 'kv', id: ids.KV_NAMESPACE_ID }],
	};
	assert.deepEqual(JSON.parse(generated), JSON.parse(JSON.stringify(expected)));
	assert.equal(readFileSync(input, 'utf8'), source);
	const second = prepare();
	assert.equal(second.status, 0, second.stderr);
	assert.equal(readFileSync(output, 'utf8'), generated);
});

test('Workers Builds fails before writing config when a resource ID is missing or malformed', t => {
	const { output, prepare } = fixture(t);
	const missing = prepare({ KV_NAMESPACE_ID: ids.KV_NAMESPACE_ID });
	assert.equal(missing.status, 1);
	assert.match(missing.stderr, /D1_DATABASE_ID/);
	const malformed = prepare({ ...ids, KV_NAMESPACE_ID: 'fixture-not-an-id' });
	assert.equal(malformed.status, 1);
	assert.match(malformed.stderr, /KV_NAMESPACE_ID/);
	assert.doesNotMatch(malformed.stderr, /fixture-not-an-id/);
	assert.equal(existsSync(output), false);
});

test('Workers Builds refuses to replace an explicitly configured resource with a different ID', t => {
	const { output, prepare } = fixture(t, `

[[kv_namespaces]]
binding = "kv"
id = "00000000000000000000000000000005"
`);
	const result = prepare();
	assert.equal(result.status, 1);
	assert.match(result.stderr, /configured kv binding disagrees/);
	assert.equal(existsSync(output), false);
});
