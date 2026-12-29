import orm from '../entity/orm';
import { star } from '../entity/star';
import emailService from './email-service';
import BizError from '../error/biz-error';
import { and, desc, eq, lt, sql, inArray } from 'drizzle-orm';
import email from '../entity/email';
import { emailBriefColumns, emailListColumns } from '../lib/email-list-columns';
import { emailConst, isDel } from '../const/entity-const';
import { t } from '../i18n/i18n'
import account from '../entity/account';
const starService = {

	async add(c, params, userId) {
		const { emailId } = params;
		const owned = await orm(c).select({ id: email.emailId }).from(email)
			.innerJoin(account, and(eq(account.accountId, email.accountId), eq(account.userId, email.userId)))
			.where(and(eq(email.emailId, emailId), eq(email.userId, userId), eq(account.isDel, isDel.NORMAL),
				inArray(email.isDel, [isDel.NORMAL, emailConst.TRASH]))).get();
		if (!owned) {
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
					...emailService.mailSearchFilters(params, userId),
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
