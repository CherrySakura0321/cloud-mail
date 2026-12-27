import { and, eq } from 'drizzle-orm';
import constant from '../const/constant';
import KvConst from '../const/kv-const';
import { isDel, userConst } from '../const/entity-const';
import orm from '../entity/orm';
import user from '../entity/user';
import jwtUtils from '../utils/jwt-utils';

export async function getAuthSession(c, jwt) {
	const session = jwt && await jwtUtils.verifyToken(c, jwt);
	if (!session || session.gen !== constant.AUTH_GEN || !Number.isSafeInteger(session.userId)) return null;

	const { userId, token, version = 0 } = session;
	const [authInfo, current] = await Promise.all([
		c.env.kv.get(KvConst.AUTH_INFO + userId, { type: 'json' }),
		orm(c).select({ userId: user.userId, email: user.email, activeTime: user.activeTime }).from(user).where(and(
			eq(user.userId, userId), eq(user.isDel, isDel.NORMAL),
			eq(user.status, userConst.status.NORMAL), eq(user.sessionVersion, version)
		)).get()
	]);
	if (!current || authInfo?.user?.userId !== userId || !authInfo.tokens?.includes(token)) return null;
	return current;
}
