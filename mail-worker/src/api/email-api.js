import app from '../hono/hono';
import emailService from '../service/email-service';
import result from '../model/result';
import userContext from '../security/user-context';
import attService from '../service/att-service';

app.get('/email/message', async (c) => {
	const data = await emailService.message(c, c.req.query('emailId'), { userId: userContext.getUserId(c) });
	c.header('Cache-Control', 'private, no-store');
	c.header('Vary', 'Authorization', { append: true });
	return c.json(result.ok(data));
});

app.get('/email/list', async (c) => {
	const data = await emailService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/email/latest', async (c) => {
	const list = await emailService.latest(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(list));
});

app.get('/email/detail', async (c) => {
	const data = await emailService.detail(c, c.req.query('emailId'), userContext.getUserId(c), c.req.query('folder'));
	return c.json(result.ok(data));
});

app.put('/email/restore', async (c) => {
	await emailService.restore(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.delete('/email/trashDelete', async (c) => {
	await emailService.trashDelete(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.delete('/email/delete', async (c) => {
	await emailService.delete(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.get('/email/attList', async (c) => {
	const attList = await attService.list(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(attList));
});

app.post('/email/send', async (c) => {
	const email = await emailService.send(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok(email));
});

app.put('/email/read', async (c) => {
	await emailService.read(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
})

app.put('/email/move-folder', async (c) => {
	await emailService.moveToFolder(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.put('/email/set-tags', async (c) => {
	await emailService.setEmailTags(c, await c.req.json(), userContext.getUserId(c));
	return c.json(result.ok());
});

app.get('/email/list-by-folder', async (c) => {
	const data = await emailService.listByFolder(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

app.get('/email/list-by-tag', async (c) => {
	const data = await emailService.listByTag(c, c.req.query(), userContext.getUserId(c));
	return c.json(result.ok(data));
});

