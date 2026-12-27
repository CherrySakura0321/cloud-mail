import { isDel } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { mailIds } from '../utils/mail-ids';

const emailTagService = {
	async set(c, userId, params) {
		const emailIds = mailIds(params.emailIds ?? [params.emailId]);
		const tagIds = mailIds(params.tagIds, { allowEmpty: true });
		const mode = params.mode ?? 'replace';
		if (!['replace', 'add', 'remove'].includes(mode)) {
			throw new BizError(t('invalidMailSelection'), 400);
		}

		const db = c.env.db;
		const emails = JSON.stringify(emailIds);
		const tags = JSON.stringify(tagIds);
		const ownedEmails = `(SELECT count(*) FROM email e
			JOIN account a ON a.account_id = e.account_id AND a.user_id = e.user_id
			WHERE e.email_id IN (SELECT value FROM json_each(?))
				AND e.user_id = ? AND e.is_del = ${isDel.NORMAL} AND a.is_del = ${isDel.NORMAL}) = ?`;
		const ownedTags = '(SELECT count(*) FROM tag WHERE tag_id IN (SELECT value FROM json_each(?)) AND user_id = ?) = ?';
		const guard = `${ownedEmails} AND ${ownedTags}`;
		const ownership = [emails, userId, emailIds.length, tags, userId, tagIds.length];
		const statements = [db.prepare(`SELECT ${ownedEmails} AS emails_ok, ${ownedTags} AS tags_ok`).bind(...ownership)];

		if (mode === 'replace' || (mode === 'remove' && tagIds.length)) {
			const tagFilter = mode === 'remove' ? 'AND tag_id IN (SELECT value FROM json_each(?))' : '';
			const params = mode === 'remove' ? [emails, tags] : [emails];
			statements.push(db.prepare(`DELETE FROM email_tag
				WHERE email_id IN (SELECT value FROM json_each(?)) ${tagFilter} AND ${guard}`)
				.bind(...params, ...ownership));
		}

		if (mode !== 'remove' && tagIds.length) {
			statements.push(db.prepare(`INSERT INTO email_tag (email_id, tag_id)
				SELECT e.value, t.value FROM json_each(?) e CROSS JOIN json_each(?) t
				WHERE ${guard} ON CONFLICT(email_id, tag_id) DO NOTHING`)
				.bind(emails, tags, ...ownership));
		}

		const [{ results: [valid] }] = await db.batch(statements);
		if (!valid.emails_ok) throw new BizError(t('emailNotExist'), 404);
		if (!valid.tags_ok) throw new BizError(t('tagNotExist'), 404);
	}
};

export default emailTagService;
