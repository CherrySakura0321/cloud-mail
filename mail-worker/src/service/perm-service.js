import orm from '../entity/orm';
import perm from '../entity/perm';
import { eq, ne, and, asc } from 'drizzle-orm';
import rolePerm from '../entity/role-perm';
import user from '../entity/user';
import role from '../entity/role';
import { permConst } from '../const/entity-const';
import { t } from '../i18n/i18n'

const permService = {
	async tree(c) {
		const pList = await orm(c).select().from(perm).where(eq(perm.pid, 0)).orderBy(asc(perm.sort)).all();
		const cList = await orm(c).select().from(perm).where(ne(perm.pid, 0)).orderBy(asc(perm.sort)).all();

		cList.forEach(cItem => {
			cItem.name = t('perms.' + cItem.name)
		})

		pList.forEach(pItem => {
			pItem.name = t('perms.' + pItem.name)
			pItem.children = cList.filter(cItem => cItem.pid === pItem.permId)
		})
		return pList;
	},

	userPermKeysQuery(db, userId) {
		return db.selectDistinct({ permKey: perm.permKey }).from(user)
			.innerJoin(role, eq(role.roleId, user.type))
			.innerJoin(rolePerm, eq(rolePerm.roleId, role.roleId))
			.innerJoin(perm, eq(rolePerm.permId, perm.permId))
			.where(and(eq(user.userId, userId), eq(perm.type, permConst.type.BUTTON)));
	},

	async userPermKeys(c, userId) {
		const userPerms = await this.userPermKeysQuery(orm(c), userId).all();
		return userPerms.map(row => row.permKey);
	},

	async has(c, user, key) {
		if (user.email === c.env.admin) return true;
		const keys = await this.userPermKeys(c, user.userId);
		return keys.includes('*') || keys.includes(key);
	}
}

export default permService
