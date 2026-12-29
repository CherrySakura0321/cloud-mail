import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';

// Wrangler resolves these extensionless imports when bundling the same modules.
registerHooks({
	resolve(specifier, context, nextResolve) {
		try {
			return nextResolve(specifier, context);
		} catch (error) {
			if (error.code !== 'ERR_MODULE_NOT_FOUND' ||
				(!specifier.startsWith('.') && !specifier.startsWith('dayjs/plugin/')) ||
				specifier.endsWith('.js')) {
				throw error;
			}
			return nextResolve(specifier + '.js', context);
		}
	}
});

export const { default: app } = await import('../src/hono/webs.js');
export const { dbInit } = await import('../src/init/init.js');
const { default: jwtUtils } = await import('../src/utils/jwt-utils.js');
const { default: kvConst } = await import('../src/const/kv-const.js');
const { default: constant } = await import('../src/const/constant.js');

export function fixture(test) {
	const sqlite = new DatabaseSync(':memory:');
	test.after(() => sqlite.close());
	const store = new Map();
	const env = {
		admin: 'admin@example.test',
		domain: ['example.test'],
		jwt_secret: 'local-regression-test',
		kv: {
			async get(key, opts) {
				return opts?.type === 'json' ? JSON.parse(store.get(key) ?? 'null') : store.get(key) ?? null;
			},
			async put(key, value) { store.set(key, value); },
			async delete(key) { store.delete(key); }
		},
		db: {
			prepare(sql) {
				let params = [];
				function rows(arrayMode = false) {
					const statement = sqlite.prepare(sql);
					statement.setReturnArrays(arrayMode);
					return statement.all(...params);
				}
				return {
					bind(...args) {
						assert.ok(args.length <= 100, 'D1 bind limit');
						params = args;
						return this;
					},
					async raw() { return rows(true); },
					async first() { return rows()[0] ?? null; },
					execute() { return { success: true, results: rows() }; },
					async all() { return this.execute(); },
					async run() { return this.all(); }
				};
			},
			async batch(statements) {
				sqlite.exec('BEGIN');
				try {
					const results = statements.map(statement => statement.execute());
					sqlite.exec('COMMIT');
					return results;
				} catch (error) {
					sqlite.exec('ROLLBACK');
					throw error;
				}
			}
		}
	};

	const request = async (path, { authorization, method = 'GET', body, language } = {}) => {
		const headers = {};
		if (authorization) headers.Authorization = authorization;
		if (body !== undefined) headers['Content-Type'] = 'application/json';
		if (language) headers['Accept-Language'] = language;
		const response = await app.request(path, { method, headers, body: JSON.stringify(body) }, env);
		if (response.headers.get('Content-Type')?.includes('application/json')) return response.json();
		return response;
	};

	return {
		env, sqlite, request,
		async init() {
			await env.kv.delete(kvConst.SETTING);
			const response = await request('/setting/websiteConfig');
			assert.equal(response.code, 200, response.message);
		},
		async session(userId, email) {
			const token = 'fixture-session-' + userId;
			await env.kv.put(kvConst.AUTH_INFO + userId, JSON.stringify({
				tokens: [token], user: { userId, email }, refreshTime: new Date().toISOString()
			}));
			return jwtUtils.generateToken({ env }, { userId, token, gen: constant.AUTH_GEN });
		}
	};
}
