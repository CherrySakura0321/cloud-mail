import { Hono } from 'hono';
const app = new Hono();

import result from '../model/result';
import { cors } from 'hono/cors';
import BizError from '../error/biz-error';

app.use('*', cors());

app.onError((err, c) => {
	if (err instanceof BizError) return c.json(result.fail(err.message, err.code));

	console.error('Request failed', { name: err.name, method: c.req.method, route: c.req.routePath });
	if (c.req.path.startsWith('/init/')) return c.text('Database initialization failed', 500);

	if (err.message === `Cannot read properties of undefined (reading 'put')`) {
		return c.json(result.fail('KV数据库未绑定<br/>KV database not bound',502));
	}

	if (err.message === `Cannot read properties of undefined (reading 'prepare')`) {
		return c.json(result.fail('D1数据库未绑定<br/>D1 database not bound',502));
	}

	if (err.message?.includes('D1_ERROR: no such column')) {
		return c.json(result.fail('请按照文档更新数据库<br/>Please update the database as documented',502));
	}

	return c.json(result.fail('请求失败，请稍后重试<br/>Request failed. Try again later.', 500));
});

export default app;


