import { and, eq } from 'drizzle-orm';
import constant from '../const/constant';
import KvConst from '../const/kv-const';
import { isDel, userConst } from '../const/entity-const';
import orm from '../entity/orm';
import user from '../entity/user';
import cache, { cacheQuery } from '../infra/cache';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import permService from '../service/perm-service';
import jwtUtils from '../utils/jwt-utils';

export async function readAuthInfo(c, userId) {
	const key = KvConst.AUTH_INFO + userId;
	return await cache(c).get(key, { type: 'json' }) ?? await c.env.kv.get(key, { type: 'json' });
}

export async function writeAuthInfo(c, userId, authInfo) {
	const key = KvConst.AUTH_INFO + userId;
	await cache(c).put(key, JSON.stringify(authInfo), { expirationTtl: constant.TOKEN_EXPIRE });
	await c.env.kv.delete(key);
}

export function revokeAuthInfo(c, userId) {
	// Keep an empty D1 record through the lifetime of old KV sessions.
	return writeAuthInfo(c, userId, { tokens: [] });
}

export function refreshAuthExpiration(c, userId) {
	return cache(c).refreshExpiration(KvConst.AUTH_INFO + userId, constant.TOKEN_EXPIRE);
}

export async function getAuthSession(c, jwt, permission) {
	const session = jwt && await jwtUtils.verifyToken(c, jwt);
	if (!session || session.gen !== constant.AUTH_GEN || !Number.isSafeInteger(session.userId) ||
		typeof session.token !== 'string' || !session.token) return null;

	const { userId, token, version = 0 } = session;
	const key = KvConst.AUTH_INFO + userId;
	const db = orm(c);
	const queries = [
		cacheQuery(db, key),
		db.select({ userId: user.userId, email: user.email, activeTime: user.activeTime }).from(user).where(and(
			eq(user.userId, userId), eq(user.isDel, isDel.NORMAL),
			eq(user.status, userConst.status.NORMAL), eq(user.sessionVersion, version)
		))
	];
	if (permission) queries.push(permService.userPermKeysQuery(db, userId));
	const [[cached], [current], permissions] = await db.batch(queries);
	if (!current) return null;
	const authInfo = cached ? JSON.parse(cached.value) : await c.env.kv.get(key, { type: 'json' });
	if (authInfo?.user?.userId !== userId || !authInfo.tokens?.includes(token)) return null;
	if (permission && current.email !== c.env.admin &&
		!permissions.some(row => row.permKey === permission || row.permKey === '*')) {
		throw new BizError(t('unauthorized'), 403);
	}
	return current;
}
