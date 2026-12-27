import app from '../hono/hono';
import aiService from '../service/ai-service';
import emailService from '../service/email-service';
import userContext from '../security/user-context';
import result from '../model/result';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { positiveId } from '../utils/mail-ids';

app.post('/ai/chat', async c => aiService.chatStream(c, await c.req.json()));

for (const action of ['classify', 'tag']) {
	app.post('/ai/' + action, async c => {
		const { emailId } = await c.req.json();
		const userId = userContext.getUserId(c);
		const row = await emailService.selectById(c, positiveId(emailId, 'emailNotExist'), userId);
		if (!row) throw new BizError(t('emailNotExist'), 404);
		await emailService.mailboxAccount(c, row.accountId, userId);
		return c.json(result.ok(await aiService.organize(c, action, row, userId)));
	});
}
