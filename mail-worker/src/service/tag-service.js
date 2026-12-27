import { and, asc, eq, inArray } from 'drizzle-orm';
import orm from '../entity/orm';
import tag from '../entity/tag';
import email from '../entity/email';
import emailTag from '../entity/email-tag';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { idValues } from '../utils/mail-ids';
import mailGroupService from './mail-group-service';

const tagService = {
	...mailGroupService(tag, tag.tagId, {
		idKey: 'tagId',
		appearance: 'color',
		defaultAppearance: '#409EFF',
		nameRequired: 'tagNameRequired',
		nameExists: 'tagNameExists',
		missing: 'tagNotExist'
	}),

	async delete(c, { tagId }, userId) {
		const deleted = await orm(c).delete(tag).where(this.owned(userId, tagId)).returning({ id: tag.tagId }).get();
		if (!deleted) throw new BizError(t('tagNotExist'), 404);
	},

	selectByEmailIds(c, emailIds) {
		return orm(c).select({
			emailId: emailTag.emailId,
			tagId: tag.tagId,
			tagName: tag.name,
			tagColor: tag.color
		}).from(emailTag)
			.innerJoin(email, eq(email.emailId, emailTag.emailId))
			.innerJoin(tag, and(eq(tag.tagId, emailTag.tagId), eq(tag.userId, email.userId)))
			.where(inArray(emailTag.emailId, idValues(emailIds)))
			.orderBy(asc(tag.sort), asc(tag.tagId)).all();
	}
};

export default tagService;
