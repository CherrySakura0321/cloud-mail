import BizError from '../error/biz-error';
import verifyUtils from '../utils/verify-utils';
import emailUtils from '../utils/email-utils';
import userService from './user-service';
import emailService from './email-service';
import orm from '../entity/orm';
import account from '../entity/account';
import { and, asc, eq, exists, gt, inArray, count, sql, ne, or, lt, desc } from 'drizzle-orm';
import {accountConst, isDel, settingConst} from '../const/entity-const';
import settingService from './setting-service';
import turnstileService from './turnstile-service';
import roleService from './role-service';
import { t } from '../i18n/i18n';
import verifyRecordService from './verify-record-service';

const accountService = {

	async add(c, params, userId) {

		const { addEmailVerify, addEmail, manyEmail, addVerifyCount, minEmailPrefix, emailPrefixFilter, domainList } = await settingService.query(c);
		const email = typeof params.email === 'string' ? params.email.trim() : '';
		const { token } = params;


		if (!(addEmail === settingConst.addEmail.OPEN && manyEmail === settingConst.manyEmail.OPEN)) {
			throw new BizError(t('addAccountDisabled'));
		}


		if (!email) {
			throw new BizError(t('emptyEmail'));
		}

		if (!verifyUtils.isEmail(email)) {
			throw new BizError(t('notEmail'));
		}

		if (!domainList.includes('@' + emailUtils.getDomain(email).toLowerCase())) {
			throw new BizError(t('notExistDomain'));
		}

		if (emailUtils.getName(email).length < minEmailPrefix) {
			throw new BizError(t('minEmailPrefix', { msg: minEmailPrefix } ));
		}

		if (emailPrefixFilter.some(content => emailUtils.getName(email).includes(content))) {
			throw new BizError(t('banEmailPrefix'));
		}

		const existing = await this.selectByEmailIncludeDel(c, email);
		if (existing && (existing.isDel === isDel.NORMAL || existing.userId !== userId)) {
			throw new BizError(t('isRegAccount'));
		}

		const baseEmail = email.includes('+') ? emailUtils.getBaseEmail(email) : null;
		if (baseEmail) {
			const baseAccount = await this.selectByEmailIncludeDel(c, baseEmail);
			if (baseAccount?.userId !== userId || baseAccount.isDel !== isDel.NORMAL) {
				throw new BizError(t('notOwner'));
			}
		}

		const userRow = await userService.selectById(c, userId);
		if (!userRow) throw new BizError(t('authExpired'), 401);
		const roleRow = await roleService.selectById(c, userRow.type);
		const isAdmin = userRow.email === c.env.admin;
		const limit = isAdmin ? 0 : Number(roleRow?.accountCount) || 0;

		if (!isAdmin && (!roleRow || !roleService.hasAvailDomainPerm(roleRow.availDomain, email))) {
			throw new BizError(t('noDomainPermAdd'), 403);
		}

		let addVerifyOpen = false

		if (addEmailVerify === settingConst.addEmailVerify.OPEN) {
			addVerifyOpen = true
			await turnstileService.verify(c, token);
		}

		if (addEmailVerify === settingConst.addEmailVerify.COUNT) {
			addVerifyOpen = await verifyRecordService.isOpenAddVerify(c, addVerifyCount);
			if (addVerifyOpen) {
				await turnstileService.verify(c,token)
			}
		}


		const added = await c.env.db.prepare(`INSERT INTO account (email, user_id, name)
			SELECT ?, ?, ?
			WHERE (? <= 0 OR (SELECT count(*) FROM account WHERE user_id = ? AND is_del = 0) < ?)
			AND (? IS NULL OR EXISTS (SELECT 1 FROM account WHERE email COLLATE NOCASE = ? AND user_id = ? AND is_del = 0))
			ON CONFLICT DO UPDATE SET is_del = 0
			WHERE account.user_id = excluded.user_id AND account.is_del = 1
			RETURNING account_id`).bind(
			email, userId, emailUtils.getName(email), limit, userId, limit, baseEmail, baseEmail, userId
		).first();
		if (!added) {
			if (limit > 0 && await this.countUserAccount(c, userId) >= limit) throw new BizError(t('accountLimit'), 403);
			throw new BizError(t('isRegAccount'), 409);
		}
		const accountRow = await this.selectById(c, added.account_id, userId);
		if (!accountRow) throw new BizError(t('noUserAccount'), 404);

		if (addEmailVerify === settingConst.addEmailVerify.COUNT && !addVerifyOpen) {
			const row = await verifyRecordService.increaseAddCount(c);
			addVerifyOpen = row.count >= addVerifyCount
		}

		accountRow.addVerifyOpen = addVerifyOpen
		return accountRow;
	},

	selectByEmailIncludeDel(c, email) {
		return orm(c).select().from(account).where(sql`${account.email} COLLATE NOCASE = ${email}`).get();
	},

	list(c, params, userId) {

		let { accountId, size, lastSort } = params;

		accountId = Number(accountId);
		size = Number(size);
		lastSort = Number(lastSort);

		if (size > 30) {
			size = 30;
		}

		if (!accountId) {
			accountId = 0;
		}

		if(Number.isNaN(lastSort)) {
			lastSort = 9999999999;
		}

		return orm(c).select().from(account).where(
			and(
				eq(account.userId, userId),
				eq(account.isDel, isDel.NORMAL),
					or(
						lt(account.sort, lastSort),
						and(
							eq(account.sort, lastSort),
							gt(account.accountId, accountId)
						)
					))
				)
			.orderBy(desc(account.sort), asc(account.accountId))
			.limit(size)
			.all();
	},

	async delete(c, params, userId) {

		let { accountId } = params;

		const user = await userService.selectById(c, userId);
		const accountRow = await this.selectById(c, accountId, userId);

		if (!accountRow || !user) throw new BizError(t('noUserAccount'), 404);
		if (accountRow.email.toLowerCase() === user.email.toLowerCase()) {
			throw new BizError(t('delMyAccount'));
		}

		if (accountRow.userId !== user.userId) {
			throw new BizError(t('noUserAccount'));
		}

		const { syncDelete } = await settingService.query(c);
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete(c, { accountId });
			return;
		}

		await orm(c).update(account).set({ isDel: isDel.DELETE }).where(
			and(eq(account.userId, userId),
				eq(account.accountId, accountId)))
			.run();
	},

	selectById(c, accountId, userId) {
		return orm(c).select().from(account).where(
			and(eq(account.accountId, accountId),
				eq(account.isDel, isDel.NORMAL),
				userId == null ? undefined : eq(account.userId, userId)))
			.get();
	},

	async insert(c, params) {
		await orm(c).insert(account).values({ ...params }).returning();
	},

	async insertList(c, list) {
		await orm(c).insert(account).values(list).run();
	},

	async physicsDeleteByUserIds(c, userIds) {
		await emailService.physicsDeleteUserIds(c, userIds);
		await orm(c).delete(account).where(inArray(account.userId,userIds)).run();
	},

	async selectUserAccountCountList(c, userIds, del = isDel.NORMAL) {
		const result = await orm(c)
			.select({
				userId: account.userId,
				count: count(account.accountId)
			})
			.from(account)
			.where(and(
				inArray(account.userId, userIds),
				eq(account.isDel, del)
			))
			.groupBy(account.userId)
		return result;
	},

	async countUserAccount(c, userId) {
		const { num } = await orm(c).select({num: count()}).from(account).where(and(eq(account.userId, userId),eq(account.isDel, isDel.NORMAL))).get();
		return num;
	},

	async setName(c, params, userId) {
		const { name, accountId } = params
		if (name.length > 30) {
			throw new BizError(t('usernameLengthLimit'));
		}
		await orm(c).update(account).set({name}).where(and(eq(account.userId, userId),eq(account.accountId, accountId))).run();
	},

	async allAccount(c, params) {

		let { userId, num, size } = params

		userId = Number(userId)

		num = Number(num)
		size = Number(size)

		if (size > 30) {
			size = 30;
		}

		num = (num - 1) * size;

		const userRow = await userService.selectByIdIncludeDel(c, userId);

		const list = await orm(c).select().from(account).where(and(eq(account.userId, userId),ne(account.email,userRow.email))).limit(size).offset(num);
		const { total } = await orm(c).select({ total: count() }).from(account).where(eq(account.userId, userId)).get();

		return { list, total }
	},

	async physicsDelete(c, params) {
		const { accountId } = params
		await emailService.physicsDeleteByAccountId(c, accountId)
		await orm(c).delete(account).where(eq(account.accountId, accountId)).run();
	},

	async setAllReceive(c, params, userId) {
		const { accountId } = params;
		const db = orm(c);
		const owner = and(eq(account.userId, userId), eq(account.isDel, isDel.NORMAL));
		const target = db.select({ id: account.accountId }).from(account).where(and(owner, eq(account.accountId, accountId)));
		await db.update(account).set({
			allReceive: sql`CASE WHEN ${account.accountId} = ${accountId}
				THEN 1 - ${account.allReceive} ELSE ${accountConst.allReceive.CLOSE} END`
		}).where(and(owner, exists(target))).run();
	},

	async setAsTop(c, params, userId) {
		const { accountId } = params;
		const userRow = await userService.selectById(c, userId);
		const mainAccountRow = await accountService.selectByEmailIncludeDel(c, userRow.email);
		const target = await this.selectById(c, accountId, userId);
		if (!target || mainAccountRow?.userId !== userId) throw new BizError(t('noUserAccount'), 404);
		let mainSort = mainAccountRow.sort === 0 ? 2 : mainAccountRow.sort + 1;
		const db = orm(c);
		await db.batch([
			db.update(account).set({ sort: mainSort }).where(and(eq(account.userId, userId), eq(account.accountId, mainAccountRow.accountId))),
			db.update(account).set({ sort: mainSort - 1 }).where(and(eq(account.userId, userId), eq(account.accountId, target.accountId)))
		]);
	}
};

export default accountService;
