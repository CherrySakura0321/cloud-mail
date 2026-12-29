import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { experimental_readRawConfig } from 'wrangler';

function requiredId(name, pattern, format) {
	const id = process.env[name]?.trim();
	if (!id || !pattern.test(id)) {
		throw new Error(`${name} must be the ${format} of an existing Cloudflare resource.`);
	}
	return id;
}

function withBinding(bindings = [], required, idKey) {
	const matches = bindings.filter(entry => entry.binding === required.binding);
	if (matches.length > 1) {
		throw new Error(`wrangler.toml declares ${required.binding} more than once.`);
	}

	const [existing] = matches;
	const id = existing?.[idKey];
	if (id && id.toLowerCase() !== required[idKey].toLowerCase()) {
		throw new Error(`The configured ${required.binding} binding disagrees with its Workers Builds ID.`);
	}

	if (!existing) return [...bindings, required];
	return bindings.map(entry => entry === existing ? { ...entry, ...required } : entry);
}

try {
	const databaseId = requiredId('D1_DATABASE_ID', /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, 'D1 database UUID');
	const namespaceId = requiredId('KV_NAMESPACE_ID', /^[0-9a-f]{32}$/i, '32-character hexadecimal KV namespace ID');
	const { rawConfig } = experimental_readRawConfig(
		{ config: resolve('wrangler.toml') },
		{ useRedirectIfAvailable: false }
	);
	const config = {
		...rawConfig,
		d1_databases: withBinding(rawConfig.d1_databases, {
			binding: 'db', database_name: 'cloud-mail', database_id: databaseId
		}, 'database_id'),
		kv_namespaces: withBinding(rawConfig.kv_namespaces, { binding: 'kv', id: namespaceId }, 'id'),
	};

	writeFileSync('wrangler.workers-builds.json', JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
	console.log('Prepared Wrangler configuration with db and kv bindings for Workers Builds.');
} catch (error) {
	console.error(`Workers Builds configuration failed: ${error.message}`);
	process.exitCode = 1;
}
