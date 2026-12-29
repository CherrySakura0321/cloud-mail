import BizError from '../error/biz-error';
import accountService from './account-service';
import orm from '../entity/orm';
import user from '../entity/user';
import account from '../entity/account';
import { star } from '../entity/star';
import { idValues, mailIds } from '../utils/mail-ids';
import { normalizeDomainList } from '../utils/domain-uitls';
import { and, asc, count, desc, eq, getTableColumns, inArray, lt, sql } from 'drizzle-orm';
import role from '../entity/role';
import { toUtc } from '../utils/date-uitil';
import { emailConst, isDel, roleConst, settingConst, userConst } from '../const/entity-const';
import cryptoUtils from '../utils/crypto-utils';
import emailService from './email-service';
import dayjs from 'dayjs';
import permService from './perm-service';
import roleService from './role-service';
import emailUtils from '../utils/email-utils';
import verifyUtils from '../utils/verify-utils';
import constant from '../const/constant';
import { t } from '../i18n/i18n'
import reqUtils from '../utils/req-utils';
import {oauth} from "../entity/oauth";
import oauthService from "./oauth-service";
import settingService from './setting-service';
import userContext from '../security/user-context';
import { readAuthInfo, revokeAuthInfo, writeAuthInfo } from '../security/auth-session';

// Both registration and administrator recovery use the same owner-guarded mailbox write.
function restorePrimaryMailbox(db, name, ownerQuery, values) {
	return db.prepare(`
		INSERT INTO account (email, user_id, name)
		SELECT email, user_id, ? FROM user WHERE ${ownerQuery}
		ON CONFLICT DO UPDATE SET is_del = ${isDel.NORMAL}
		WHERE account.user_id = excluded.user_id
		RETURNING account_id
	`).bind(name, ...values);
}

const userService = {

	async loginUserInfo(c, userId) {
		const db = orm(c);
		// D1 batch 按列名返回结果，关联查询中的同名字段需要不同的别名。
		const profile = db.select({
			userId: sql`${user.userId}`.as('profile_id'),
			email: sql`${user.email}`.as('profile_email'),
			sendCount: sql`${user.sendCount}`.as('profile_send_count'),
			sendCountDay: user.sendCountDay,
			type: user.type,
			account,
			role: {
				...getTableColumns(role),
				name: sql`${role.name}`.as('role_name'),
				createTime: sql`${role.createTime}`.as('role_create_time'),
				sort: sql`${role.sort}`.as('role_sort'),
				userId: sql`${role.userId}`.as('role_user_id')
			}
		}).from(user)
			.leftJoin(account, and(eq(account.userId, user.userId),
				sql`${account.email} COLLATE NOCASE = ${user.email}`))
			.leftJoin(role, eq(role.roleId, user.type))
			.where(and(eq(user.userId, userId), eq(user.isDel, isDel.NORMAL)))
			.limit(1);

		const [[info], perms] = await db.batch([profile, permService.userPermKeysQuery(db, userId)]);
		if (!info?.account) {
			throw new BizError(t('authExpired'), 401);
		}

		const isAdmin = info.email === c.env.admin;
		const { sendCountDay, ...publicProfile } = info;
		return {
			...publicProfile,
			sendCount: info.role?.sendType === roleConst.sendType.DAY && sendCountDay !== toUtc().format('YYYY-MM-DD')
				? 0 : info.sendCount,
			name: info.account.name,
			permKeys: isAdmin ? ['*'] : perms.map(row => row.permKey),
			role: isAdmin ? constant.ADMIN_ROLE : info.role,
			type: isAdmin ? 0 : info.type
		};
	},

	async resetPassword(c, params, userId) {

		const { password } = params;

		if (password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}
		const { salt, hash } = await cryptoUtils.hashPassword(password);
		await orm(c).update(user).set({ password: hash, salt: salt }).where(eq(user.userId, userId)).run();

		// 个人设置改密：会话列表只留当前 uuid，其它设备下线。管理员改别人密码不走这里。
		if (userContext.getUserId(c) !== userId) {
			return;
		}

		const sessionToken = await userContext.getToken(c);
		const authInfo = await readAuthInfo(c, userId);
		if (!authInfo) {
			return;
		}
		authInfo.tokens = sessionToken ? [sessionToken] : [];
		await writeAuthInfo(c, userId, authInfo);
	},

	selectByEmail(c, email) {
		return orm(c).select().from(user).where(
			and(
				sql`${user.email} COLLATE NOCASE = ${email}`,
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	selectByEmailIncludeDel(c, email) {
		return orm(c).select().from(user).where(sql`${user.email} COLLATE NOCASE = ${email}`).get();
	},

	selectByIdIncludeDel(c, userId) {
		return orm(c).select().from(user).where(eq(user.userId, userId)).get();
	},

	selectById(c, userId) {
		return orm(c).select().from(user).where(
			and(
				eq(user.userId, userId),
				eq(user.isDel, isDel.NORMAL)))
			.get();
	},

	async delete(c, userId) {
		const { syncDelete } = await settingService.query(c);
		if (syncDelete === settingConst.syncDelete.OPEN) {
			await this.physicsDelete(c, { userIds: String(userId) });
		await revokeAuthInfo(c, userId);
			return;
		}
		await orm(c).update(user).set({ isDel: isDel.DELETE, sessionVersion: sql`${user.sessionVersion} + 1` }).where(eq(user.userId, userId)).run();
		await revokeAuthInfo(c, userId);
	},

	async physicsDelete(c, { userIds }) {
		const ids = mailIds(userIds, { limit: Infinity });
		const db = orm(c);
		await emailService.physicsDeleteUserIds(c, ids, [
			db.delete(star).where(inArray(star.userId, idValues(ids))),
			db.delete(oauth).where(inArray(oauth.userId, idValues(ids))),
			db.delete(account).where(inArray(account.userId, idValues(ids))),
			db.delete(user).where(inArray(user.userId, idValues(ids)))
		]);
	},

	async list(c, params) {

		let { num, size, email, timeSort, status } = params;

		size = Number(size);
		num = Number(num);
		timeSort = Number(timeSort);
		params.isDel = Number(params.isDel);

		if (isNaN(size)) {
			size = 50;
		}

		if (isNaN(num)) {
			num = 1;
		}

		if (size > 50) {
			size = 50;
		}

		num = (num - 1) * size;

		const conditions = [];

		if (status > -1) {
			conditions.push(eq(user.status, status));
			conditions.push(eq(user.isDel, isDel.NORMAL));
		}


		if (email) {
			conditions.push(sql`${user.email} COLLATE NOCASE LIKE ${email + '%'}`);
		}


		if (params.isDel) {
			conditions.push(eq(user.isDel, params.isDel));
		}


		const db = orm(c);
		const query = db.select({
			...user,
			username: oauth.username,
			trustLevel: oauth.trustLevel,
			avatar: oauth.avatar,
			name: oauth.name,
			platform: oauth.platform
		}).from(user).leftJoin(oauth, eq(oauth.userId, user.userId))
			.where(and(...conditions));


		if (timeSort) {
			query.orderBy(asc(user.userId));
		} else {
			query.orderBy(desc(user.userId));
		}

		const [list, [{ total }]] = await db.batch([
			query.limit(size).offset(num),
			db.select({ total: count() }).from(user).where(and(...conditions))
		]);
		if (!list.length) return { list, total };

		const userIds = list.map(user => user.userId);

		const types = [...new Set(list.map(user => user.type))];

		const [emailCounts, delEmailCounts, sendCounts, delSendCounts, accountCounts, delAccountCounts, roleList] = await db.batch([
			emailService.userEmailCountQuery(db, userIds, emailConst.type.RECEIVE),
			emailService.userEmailCountQuery(db, userIds, emailConst.type.RECEIVE, isDel.DELETE),
			emailService.userEmailCountQuery(db, userIds, emailConst.type.SEND),
			emailService.userEmailCountQuery(db, userIds, emailConst.type.SEND, isDel.DELETE),
			accountService.userAccountCountQuery(db, userIds),
			accountService.userAccountCountQuery(db, userIds, isDel.DELETE),
			roleService.rolesWithPermissionQuery(db, types, 'email:send')
		]);

		const receiveMap = Object.fromEntries(emailCounts.map(item => [item.userId, item.count]));
		const sendMap = Object.fromEntries(sendCounts.map(item => [item.userId, item.count]));
		const accountMap = Object.fromEntries(accountCounts.map(item => [item.userId, item.count]));

		const delReceiveMap = Object.fromEntries(delEmailCounts.map(item => [item.userId, item.count]));
		const delSendMap = Object.fromEntries(delSendCounts.map(item => [item.userId, item.count]));
		const delAccountMap = Object.fromEntries(delAccountCounts.map(item => [item.userId, item.count]));

		for (const user of list) {

			const userId = user.userId;

			user.receiveEmailCount = receiveMap[userId] || 0;
			user.sendEmailCount = sendMap[userId] || 0;
			user.accountCount = accountMap[userId] || 0;

			user.delReceiveEmailCount = delReceiveMap[userId] || 0;
			user.delSendEmailCount = delSendMap[userId] || 0;
			user.delAccountCount = delAccountMap[userId] || 0;

			const roleIndex = roleList.findIndex(roleRow => user.type === roleRow.roleId);
			let sendAction = {};

			if (roleIndex > -1) {
				sendAction.sendType = roleList[roleIndex].sendType;
				sendAction.sendCount = roleList[roleIndex].sendCount;
				sendAction.hasPerm = true;
			} else {
				sendAction.hasPerm = false;
			}

			if (user.email === c.env.admin) {
				sendAction.sendType = constant.ADMIN_ROLE.sendType;
				sendAction.sendCount = constant.ADMIN_ROLE.sendCount;
				sendAction.hasPerm = true;
				user.type = 0
			}

			user.sendAction = sendAction;
		}

		return { list, total };
	},

	async updateUserInfo(c, userId, recordCreateIp = false) {



		const activeIp = reqUtils.getIp(c);

		const {os, browser, device} = reqUtils.getUserAgent(c);

		const params = {
			os,
			browser,
			device,
			activeIp,
			activeTime: dayjs().format('YYYY-MM-DD HH:mm:ss')
		};

		if (recordCreateIp) {
			params.createIp = activeIp;
		}

		await orm(c)
			.update(user)
			.set(params)
			.where(eq(user.userId, userId))
			.run();
	},

	async setPwd(c, params) {

		const { password, userId } = params;
		await this.resetPassword(c, { password }, userId);
		await revokeAuthInfo(c, userId);
	},

	async setStatus(c, params) {

		const { status, userId } = params;

		await orm(c)
			.update(user)
			.set({ status, sessionVersion: Number(status) === userConst.status.BAN ? sql`${user.sessionVersion} + 1` : undefined })
			.where(eq(user.userId, userId))
			.run();

		if (Number(status) === userConst.status.BAN) {
			await revokeAuthInfo(c, userId);
		}
	},

	async setType(c, params) {

		const { type, userId } = params;

		const roleRow = await roleService.selectById(c, type);

		if (!roleRow) {
			throw new BizError(t('roleNotExist'));
		}

		await orm(c)
			.update(user)
			.set({ type })
			.where(eq(user.userId, userId))
			.run();

	},

	async reserveSendCount(c, userId, roleRow, quantity) {
		const { roleId, sendType, sendCount: limit } = roleRow;
		if (!limit || ![roleConst.sendType.COUNT, roleConst.sendType.DAY].includes(sendType)) return null;
		const day = sendType === roleConst.sendType.DAY ? toUtc().format('YYYY-MM-DD') : null;
		const currentCount = day
			? sql`CASE WHEN ${user.sendCountDay} = ${day} THEN ${user.sendCount} ELSE 0 END`
			: user.sendCount;
		const reserved = await orm(c).update(user).set({
			sendCount: sql`(${currentCount}) + ${quantity}`,
			sendCountDay: day ?? undefined
		}).where(and(
			eq(user.userId, userId), eq(user.type, roleId), eq(user.isDel, isDel.NORMAL),
			eq(user.status, userConst.status.NORMAL), sql`(${currentCount}) + ${quantity} <= ${limit}`
		)).returning({ version: user.sendCountVersion }).get();
		if (!reserved) {
			const row = await this.selectById(c, userId);
			if (!row || row.status !== userConst.status.NORMAL) throw new BizError(t('authExpired'), 401);
			if (row.type !== roleId) throw new BizError(t('unauthorized'), 403);
			const count = day && row.sendCountDay !== day ? 0 : row.sendCount;
			const key = day ? (count >= limit ? 'daySendLimit' : 'daySendLack')
				: (count >= limit ? 'totalSendLimit' : 'totalSendLack');
			throw new BizError(t(key), 403);
		}
		return { userId, day, version: reserved.version };
	},

	async releaseSendCount(c, reservation, quantity) {
		await orm(c).update(user).set({
			sendCount: sql`max(0, ${user.sendCount} - ${quantity})`
		}).where(and(
			eq(user.userId, reservation.userId),
			eq(user.sendCountVersion, reservation.version),
			reservation.day ? eq(user.sendCountDay, reservation.day) : undefined
		)).run();
	},

	async initAdmin(c) {
		const { admin: email, password } = c.env;
		if (!email || !password) return;
		if (await this.selectByEmailIncludeDel(c, email)) return email;
		const role = await roleService.selectDefaultRole(c);
		if (!role) throw new BizError(t('roleNotExist'));
		try {
			await this.provision(c, { email, password, type: role.roleId, mode: 'bootstrap' });
		} catch (error) {
			if (error.code !== 409 || !await this.selectByEmail(c, email)) throw error;
		}
		return email;
	},

	async add(c, params) {
		const email = typeof params.email === 'string' ? params.email.trim() : '';
		const { password, type } = params;
		if (!verifyUtils.isEmail(email) || !normalizeDomainList(c.env.domain).includes(emailUtils.getDomain(email).toLowerCase())) {
			throw new BizError(t('notEmailDomain'));
		}
		if (typeof password !== 'string' || password.length < 6) {
			throw new BizError(t('pwdMinLength'));
		}
		const role = type === undefined ? await roleService.selectDefaultRole(c) : await roleService.selectById(c, type);
		if (!role) throw new BizError(t('roleNotExist'));

		await this.provision(c, { email, password, type: role.roleId, mode: 'admin' });
	},

	async provision(c, { email, password, type, regKeyId = 0, mode = 'register', binding = null }) {
		const db = c.env.db;
		const reservedForAdmin = c.env.admin && email.toLowerCase() === c.env.admin.toLowerCase();
		if (reservedForAdmin && mode !== 'bootstrap') throw new BizError(t('isRegAccount'), 409);

		const current = await this.selectByEmailIncludeDel(c, email);
		const mailbox = await accountService.selectByEmailIncludeDel(c, email);
		if ((mailbox && mailbox.userId !== current?.userId) || current?.isDel === isDel.NORMAL) {
			throw new BizError(t('isRegAccount'), 409);
		}

		if (current) {
			if (mode === 'admin' && c.get('user')?.email !== c.env.admin) throw new BizError(t('unauthorized'), 403);
			if (mode === 'register' && (current.status !== userConst.status.NORMAL ||
				!await cryptoUtils.verifyPassword(password, current.salt, current.password))) {
				throw new BizError(t('reactivationPasswordRequired'), 403);
			}
			if (mode === 'oauth' || mode === 'bootstrap') throw new BizError(t('isDelUser'), 409);
		}

		const { hash, salt } = await cryptoUtils.hashPassword(password);
		const name = emailUtils.getName(email);
		const ip = c.req ? reqUtils.getIp(c) : 'Unknown';
		const { os, browser, device } = c.req ? reqUtils.getUserAgent(c) : { os: '', browser: '', device: 'Desktop' };
		const userWrite = current
			? db.prepare(`UPDATE user SET password = ?, salt = ?, type = ?, is_del = ${isDel.NORMAL}, session_version = session_version + 1,
				active_ip = ?, active_time = CURRENT_TIMESTAMP, os = ?, browser = ?, device = ?
				WHERE user_id = ? AND is_del = ${isDel.DELETE} AND password = ? AND salt = ? AND status = ?
				AND EXISTS (SELECT 1 FROM role WHERE role_id = ?)
				AND NOT EXISTS (SELECT 1 FROM account WHERE email COLLATE NOCASE = ? AND user_id <> ?)
				RETURNING user_id`).bind(hash, salt, type, ip, os, browser, device, current.userId, current.password, current.salt, current.status, type, email, current.userId)
			: db.prepare(`INSERT INTO user (email, password, salt, type, reg_key_id, create_ip, active_ip, active_time, os, browser, device)
				SELECT ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?
				WHERE EXISTS (SELECT 1 FROM role WHERE role_id = ?)
				AND NOT EXISTS (SELECT 1 FROM account WHERE email COLLATE NOCASE = ?)
				AND NOT EXISTS (SELECT 1 FROM user WHERE email COLLATE NOCASE = ?)
				AND (? IS NULL OR EXISTS (SELECT 1 FROM oauth WHERE oauth_id = ? AND user_id = 0))
				ON CONFLICT DO NOTHING RETURNING user_id`)
				.bind(email, hash, salt, type, regKeyId, ip, ip, os, browser, device, type, email, email,
					binding?.oauthId ?? null, binding?.oauthId ?? null);

		// A new salt identifies the account written by this transaction, including reactivation.
		const statements = [userWrite,
			restorePrimaryMailbox(db, name, 'email COLLATE NOCASE = ? AND salt = ? AND is_del = 0', [email, salt])];
		if (binding) {
			statements.push(db.prepare(`UPDATE oauth SET user_id = (
				SELECT user_id FROM user WHERE email COLLATE NOCASE = ? AND salt = ?
			) WHERE oauth_id = ? AND user_id = 0
				AND EXISTS (SELECT 1 FROM user WHERE email COLLATE NOCASE = ? AND salt = ?)
			`).bind(email, salt, binding.oauthId, email, salt));
		}
		const [written, account] = await db.batch(statements);
		if (!written.results.length || !account.results.length) throw new BizError(t('isRegAccount'), 409);
		return written.results[0].user_id;
	},

	async resetDaySendCount(c) {
		const now = toUtc();
		if (now.hour() !== 0) return;
		const day = now.format('YYYY-MM-DD');
		const db = orm(c);
		const dailyRoles = db.select({ id: role.roleId }).from(role).where(eq(role.sendType, roleConst.sendType.DAY));
		await db.update(user).set({ sendCount: 0, sendCountDay: day })
			.where(and(inArray(user.type, dailyRoles), lt(user.sendCountDay, day))).run();
	},

	async resetSendCount(c, params) {
		await orm(c).update(user).set({
			sendCount: 0,
			sendCountVersion: sql`${user.sendCountVersion} + 1`
		}).where(eq(user.userId, params.userId)).run();
	},

	async restore(c, { userId, type }) {
		const row = await this.selectByIdIncludeDel(c, userId);
		if (!row) throw new BizError(t('notExistUser'), 404);

		const db = c.env.db;
		const mailboxIsAvailable = 'NOT EXISTS (SELECT 1 FROM account WHERE email COLLATE NOCASE = ? AND user_id <> ?)';
		const query = `user_id = ? AND ${mailboxIsAvailable}`;
		const values = [row.userId, row.email, row.userId];
		const statements = [
			db.prepare(`UPDATE user SET is_del = ${isDel.NORMAL} WHERE ${query} RETURNING user_id`).bind(...values),
			restorePrimaryMailbox(db, emailUtils.getName(row.email), query, values)
		];
		if (type) {
			for (const table of ['email', 'account']) {
				statements.push(db.prepare(`UPDATE ${table} SET is_del = ${isDel.NORMAL} WHERE ${query} AND is_del = ${isDel.DELETE}`).bind(...values));
			}
		}
		const [{ results }] = await db.batch(statements);
		if (!results.length) throw new BizError(t('isRegAccount'), 409);
	},

	listByRegKeyId(c, regKeyId) {
		return orm(c)
			.select({email: user.email,createTime: user.createTime})
			.from(user)
			.where(eq(user.regKeyId, regKeyId))
			.orderBy(desc(user.userId))
			.all();
	}
};

export default userService;
