import orm from '../entity/orm';
import { star } from '../entity/star';
import emailService from './email-service';
import BizError from '../error/biz-error';
import { and, desc, eq, lt, sql, inArray } from 'drizzle-orm';
import email from '../entity/email';
import { emailListColumns, emailBriefColumns } from '../lib/email-list-columns';
import { isDel } from '../const/entity-const';
import { t } from '../i18n/i18n'
import account from '../entity/account';
const starService = {

	async add(c, params, userId) {
		const { emailId } = params;
		const email = await emailService.selectById(c, emailId, userId);
		if (!email) {
			throw new BizError(t('starNotExistEmail'));
		}
		const exist = await orm(c).select().from(star).where(
			and(
				eq(star.userId, userId),
				eq(star.emailId, emailId)))
			.get()

		if (exist) {
			return
		}

		await orm(c).insert(star).values({ userId, emailId }).run();
	},

	async cancel(c, params, userId) {
		const { emailId } = params;
		await orm(c).delete(star).where(
			and(
				eq(star.userId, userId),
				eq(star.emailId, emailId)))
			.run();
	},

	async list(c, params, userId) {
		const emailId = Number(params.emailId) || 0;
		const size = Math.min(50, Math.max(1, Math.trunc(Number(params.size) || 10)));
		const full = Number(params.full) === 1;
		const columns = full ? emailListColumns : emailBriefColumns;

		const list = await orm(c).select({
			isStar: sql`1`.as('isStar'),
			starId: sql`min(${star.starId})`,
			...columns
		}).from(star)
			.innerJoin(email, and(eq(email.emailId, star.emailId), eq(email.userId, star.userId)))
			.innerJoin(account, and(eq(account.accountId, email.accountId), eq(account.userId, email.userId)))
			.where(
				and(
					eq(star.userId, userId),
					eq(email.isDel, isDel.NORMAL),
					eq(account.isDel, isDel.NORMAL),
					emailId ? lt(star.emailId, emailId) : undefined))
			.groupBy(email.emailId)
			.orderBy(desc(email.emailId))
			.limit(size)
			.all();

		await emailService.populateMailboxList(c, list, full);

		return { list };
	},
	async removeByEmailIds(c, emailIds) {
		await orm(c).delete(star).where(inArray(star.emailId, emailIds)).run();
	},

	async removeByUserIds(c, userIds) {
		await orm(c).delete(star).where(inArray(star.userId, userIds)).run();
	}
};

export default starService;
