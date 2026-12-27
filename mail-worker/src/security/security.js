import BizError from '../error/biz-error';
import constant from '../const/constant';
import jwtUtils from '../utils/jwt-utils';
import KvConst from '../const/kv-const';
import dayjs from 'dayjs';
import userService from '../service/user-service';
import permService from '../service/perm-service';
import { t } from '../i18n/i18n'
import app from '../hono/hono';

const publicPaths = new Set([
	'/login',
	'/register',
	'/setting/websiteConfig',
	'/webhooks',
	'/public/genToken',
	'/test',
]);
const publicGroups = ['/oss', '/init', '/telegram', '/oauth'];

const permissions = {
	'email:delete': ['/email/delete'],
	'email:send': ['/email/send'],
	'account:add': ['/account/add'],
	'account:query': ['/account/list'],
	'account:delete': ['/account/delete'],
	'my:delete': ['/my/delete'],
	'role:add': ['/role/add'],
	'role:set': ['/role/set','/role/setDefault'],
	'role:query': ['/role/list', '/role/tree'],
	'role:delete': ['/role/delete'],
	'user:query': ['/user/list','/user/allAccount'],
	'user:add': ['/user/add'],
	'user:reset-send': ['/user/resetSendCount'],
	'user:set-pwd': ['/user/setPwd'],
	'user:set-status': ['/user/setStatus', '/user/restore'],
	'user:set-type': ['/user/setType'],
	'user:delete': ['/user/delete','/user/deleteAccount'],
	'all-email:query': ['/allEmail/list','/allEmail/latest'],
	'all-email:delete': ['/allEmail/delete','/allEmail/batchDelete'],
	'setting:query': ['/setting/query'],
	'setting:set': ['/setting/set', '/setting/setBackground','/setting/deleteBackground','/setting/setBlacklist'],
	'analysis:query': ['/analysis/echarts'],
	'reg-key:add': ['/regKey/add'],
	'reg-key:query': ['/regKey/list','/regKey/history'],
	'reg-key:delete': ['/regKey/delete','/regKey/clearNotUse'],
	'ai:use': ['/ai/chat'],
	'ai:classify': ['/ai/classify'],
	'ai:tag': ['/ai/tag'],
};

const routePermissions = new Map(
	Object.entries(permissions).flatMap(([key, paths]) => paths.map(path => [path, key]))
);

app.use('*', async (c, next) => {
	const path = c.req.path;
	if (publicPaths.has(path) || publicGroups.some(prefix => path.startsWith(prefix + '/'))) {
		return next();
	}

	if (path.startsWith('/public/')) {
		const expected = await c.env.kv.get(KvConst.PUBLIC_KEY);
		if (!expected || c.req.header(constant.TOKEN_HEADER) !== expected) {
			throw new BizError(t('publicTokenFail'), 401);
		}
		return next();
	}

	const jwt = c.req.header(constant.TOKEN_HEADER);
	const session = await jwtUtils.verifyToken(c, jwt);
	if (!session || session.gen !== constant.AUTH_GEN) {
		throw new BizError(t('authExpired'), 401);
	}

	const { userId, token } = session;
	const authInfo = await c.env.kv.get(KvConst.AUTH_INFO + userId, { type: 'json' });
	if (authInfo?.user?.userId !== userId || !authInfo.tokens?.includes(token)) {
		throw new BizError(t('authExpired'), 401);
	}

	const permission = routePermissions.get(path);
	if (permission && !await permService.has(c, authInfo.user, permission)) {
		throw new BizError(t('unauthorized'), 403);
	}

	if (!dayjs().isSame(authInfo.refreshTime, 'day')) {
		authInfo.refreshTime = dayjs().toISOString();
		await userService.updateUserInfo(c, userId);
		await c.env.kv.put(KvConst.AUTH_INFO + userId, JSON.stringify(authInfo), { expirationTtl: constant.TOKEN_EXPIRE });
	}

	c.set('user', authInfo.user);
	return next();
});
