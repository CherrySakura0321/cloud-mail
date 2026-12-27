import app from '../hono/hono';
import { dbInit } from '../init/init';
import settingService from '../service/setting-service';

app.get('/init/:secret', async (c) => {
	if (!c.env.jwt_secret || c.req.param('secret') !== c.env.jwt_secret) {
		return c.text('JWT secret mismatch', 403);
	}
	await dbInit.init(c);
	await settingService.refresh(c);
	return c.text('success');
});
