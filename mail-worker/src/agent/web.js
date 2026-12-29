import { webDraft } from './draft';
import app from '../hono/hono';
import result from '../model/result';
import { panel, change, createAgent, createLink, history, requireAccess, issuer } from './access';
import { consent } from './oauth';

app.use('/agent/*', async (c, next) => {
	requireAccess(!c.req.header('Origin') || c.req.header('Origin') === issuer(c));
	c.header('Cache-Control', 'no-store');
	await next();
});
app.get('/agent/list', async (c) => c.json(result.ok(await panel(c))));
app.get('/agent/log', async (c) => c.json(result.ok(await history(c, c.req.query()))));
for (const [path, fn] of Object.entries({ draft: webDraft, create: createAgent, link: createLink, change, consent })) {
	app.post('/agent/' + path, async (c) => c.json(result.ok(await fn(c, await c.req.json()))));
}
