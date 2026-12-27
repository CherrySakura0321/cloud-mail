import role from '../entity/role';
import orm from '../entity/orm';
import { eq, asc, inArray, and, exists, or, sql } from 'drizzle-orm';
import BizError from '../error/biz-error';
import rolePerm from '../entity/role-perm';
import perm from '../entity/perm';
import { permConst, roleConst } from '../const/entity-const';
import user from '../entity/user';
import regKey from '../entity/reg-key';
import verifyUtils from '../utils/verify-utils';
import { t } from '../i18n/i18n.js';
import emailUtils from '../utils/email-utils';
import { idValues, positiveId } from '../utils/mail-ids';

function validateFolderCount(count) {
	if (count !== undefined && (!Number.isSafeInteger(count) || count < 0 || count > 99999)) {
		throw new BizError(t('invalidFolderCount'));
	}
}

const roleService = {

	async add(c, params, userId) {
		validateFolderCount(params.folderCount);

		let { name, permIds, banEmail, availDomain } = params;

		if (!name) {
			throw new BizError(t('emptyRoleName'));
		}

		const notEmailIndex = banEmail.findIndex(item => (!verifyUtils.isEmail(item) && !verifyUtils.isDomain(item)) && item !== "*");

		if (notEmailIndex > -1) {
			throw new BizError(t('notEmail'));
		}

		banEmail = banEmail.join(',');

		availDomain = availDomain.join(',');

		const { roleId, isDefault, createTime, ...fields } = params;
		const db = orm(c);
		const statements = [db.insert(role).values({ ...fields, banEmail, availDomain, userId })];
		if (permIds.length) {
			const ids = permIds.map(permId => positiveId(permId, 'unauthorized'));
			const grants = db.select({ id: sql`NULL`, roleId: sql`last_insert_rowid()`, permId: perm.permId }).from(perm)
				.where(and(inArray(perm.permId, idValues(ids)), eq(perm.type, permConst.type.BUTTON)));
			statements.push(db.insert(rolePerm).select(grants));
		}
		await db.batch(statements);
	},

	async roleList(c) {

		const roleList = await orm(c).select().from(role).orderBy(asc(role.sort)).all();
		const permList = await orm(c).select({ permId: perm.permId, roleId: rolePerm.roleId }).from(rolePerm)
			.leftJoin(perm, eq(perm.permId, rolePerm.permId))
			.where(eq(perm.type, permConst.type.BUTTON)).all();

		roleList.forEach(role => {
			role.banEmail = role.banEmail.split(",").filter(item => item !== "");
			role.availDomain = role.availDomain.split(",").filter(item => item !== "");
			role.permIds = permList.filter(perm => perm.roleId === role.roleId).map(perm => perm.permId);
		});

		return roleList;
	},

	async setRole(c, params) {
		validateFolderCount(params.folderCount);

		const { name, permIds, roleId, banEmail, availDomain, isDefault, userId, createTime, ...fields } = params;

		if (!name) {
			throw new BizError(t('emptyRoleName'));
		}

		const notEmailIndex = banEmail.findIndex(item => (!verifyUtils.isEmail(item) && !verifyUtils.isDomain(item)) && item !== "*")

		if (notEmailIndex > -1) {
			throw new BizError(t('notEmail'));
		}

		const db = orm(c);
		const id = positiveId(roleId, 'roleNotExist');
		const target = eq(role.roleId, id);
		const roleExists = exists(db.select({ id: role.roleId }).from(role).where(target));
		const statements = [
			db.update(role).set({ ...fields, name, banEmail: banEmail.join(','), availDomain: availDomain.join(',') })
				.where(target).returning({ id: role.roleId }),
			db.delete(rolePerm).where(and(eq(rolePerm.roleId, id), roleExists))
		];
		if (permIds.length) {
			const ids = permIds.map(permId => positiveId(permId, 'unauthorized'));
			const grants = db.select({ id: sql`NULL`, roleId: sql`${id}`, permId: perm.permId }).from(perm)
				.where(and(roleExists, inArray(perm.permId, idValues(ids)), eq(perm.type, permConst.type.BUTTON)));
			statements.push(db.insert(rolePerm).select(grants));
		}
		const [updated] = await db.batch(statements);
		if (!updated.length) throw new BizError(t('roleNotExist'), 404);
	},

	async delete(c, { roleId }) {
		// Adapt maillab/cloud-mail@c2115a4, retaining invite rows for registration history.
		const db = orm(c);
		const target = eq(role.roleId, roleId);
		const defaultRole = db.select({ id: role.roleId }).from(role)
			.where(eq(role.isDefault, roleConst.isDefault.OPEN)).orderBy(asc(role.roleId)).limit(1);
		const removable = and(target, eq(role.isDefault, roleConst.isDefault.CLOSE), exists(defaultRole));
		const canDelete = exists(db.select({ id: role.roleId }).from(role).where(removable));
		const [[current], , , , deleted] = await db.batch([
			db.select({ isDefault: role.isDefault }).from(role).where(target),
			db.update(user).set({ type: sql`${defaultRole}` }).where(and(eq(user.type, roleId), canDelete)),
			db.update(regKey).set({ count: 0 }).where(and(eq(regKey.roleId, roleId), canDelete)),
			db.delete(rolePerm).where(and(eq(rolePerm.roleId, roleId), canDelete)),
			db.delete(role).where(removable).returning({ id: role.roleId })
		]);
		if (!current) throw new BizError(t('notExist'), 404);
		if (current.isDefault) throw new BizError(t('delDefRole'), 409);
		if (!deleted.length) throw new BizError(t('roleNotExist'), 409);
	},

	roleSelectUse(c) {
		return orm(c).select({ name: role.name, roleId: role.roleId, isDefault: role.isDefault }).from(role).orderBy(asc(role.sort)).all();
	},

	async selectDefaultRole(c) {
		return await orm(c).select().from(role).where(eq(role.isDefault, roleConst.isDefault.OPEN)).get();
	},

	async setDefault(c, { roleId }) {
		const db = orm(c);
		const target = eq(role.roleId, roleId);
		const available = exists(db.select({ id: role.roleId }).from(role).where(target));
		const updated = await db.update(role).set({ isDefault: sql`CASE WHEN ${target} THEN 1 ELSE 0 END` })
			.where(and(available, or(target, eq(role.isDefault, roleConst.isDefault.OPEN))))
			.returning({ id: role.roleId }).all();
		if (!updated.length) throw new BizError(t('roleNotExist'), 404);
	},

	selectById(c, roleId) {
		return orm(c).select().from(role).where(eq(role.roleId, roleId)).get();
	},

	selectByIdsHasPermKey(c, types, permKey) {
		return orm(c).select({ roleId: role.roleId, sendType: role.sendType, sendCount: role.sendCount }).from(perm)
			.leftJoin(rolePerm, eq(perm.permId, rolePerm.permId))
			.leftJoin(role, eq(role.roleId, rolePerm.roleId))
			.where(and(eq(perm.permKey, permKey), inArray(role.roleId, types))).all();
	},

	selectByUserId(c, userId) {
		return orm(c).select(role).from(user).leftJoin(role, eq(role.roleId, user.type)).where(eq(user.userId, userId)).get();
	},

	hasAvailDomainPerm(availDomain, email) {

		availDomain = availDomain.split(',').filter(item => item !== '');

		if (availDomain.length === 0) {
			return true
		}

		const availIndex = availDomain.findIndex(item => {
			const domain = emailUtils.getDomain(email.toLowerCase());
			const availDomainItem = item.toLowerCase();
			return domain === availDomainItem
		})

		return availIndex > -1
	},

	selectByName(c, roleName) {
		return orm(c).select().from(role).where(eq(role.name, roleName)).get();
	},

	selectByUserIds(c, userIds) {

		if (!userIds || userIds.length === 0) {
			return [];
		}

		return orm(c).select({ ...role, userId: user.userId }).from(user).leftJoin(role, eq(role.roleId, user.type)).where(inArray(user.userId, userIds)).all();

	},

	isBanEmail(banEmail, fromEmail) {

		banEmail = banEmail.split(',').filter(item => item !== '');

		if (banEmail.includes('*')) {
			return true;
		}

		for (const item of banEmail) {

			if (verifyUtils.isDomain(item)) {

				const banDomain = item.toLowerCase();
				const receiveDomain = emailUtils.getDomain(fromEmail.toLowerCase());

				if (banDomain === receiveDomain) {
					return true;
				}

			} else {

				if (item.toLowerCase() === fromEmail.toLowerCase()) {

					return true;

				}

			}

		}

		return false;
	}
};

export default roleService;
