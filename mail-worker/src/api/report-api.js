import app from '../hono/hono';
import reportService from '../service/report-service';
import result from '../model/result';
import BizError from '../error/biz-error';
import permService from '../service/perm-service';
import userContext from '../security/user-context';
import { t } from '../i18n/i18n';

async function report(c, input, refresh = false) {
	if (!input || typeof input !== 'object') throw new BizError(t('invalidReportPeriod'), 400);
	const user = userContext.getUser(c);
	const params = reportService.params(input, user.userId);
	if (params.scope === 'admin' && !await permService.has(c, user, 'analysis:query')) {
		throw new BizError(t('unauthorized'), 403);
	}
	return c.json(result.ok(await reportService.getReport(c, params, { refresh })));
}

app.get('/report/data', c => report(c, c.req.query()));
app.post('/report/refresh', async c => report(c, await c.req.json(), true));
