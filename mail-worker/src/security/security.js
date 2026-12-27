import BizError from '../error/biz-error';
import constant from '../const/constant';
import KvConst from '../const/kv-const';
import dayjs from 'dayjs';
import userService from '../service/user-service';
import permService from '../service/perm-service';
import { t } from '../i18n/i18n'
import app from '../hono/hono';
import { getAuthSession } from './auth-session';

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
	'all-email:query': ['/allEmail/list', '/allEmail/latest', '/allEmail/detail'],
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

	const session = await getAuthSession(c, c.req.header(constant.TOKEN_HEADER));
	if (!session) {
		throw new BizError(t('authExpired'), 401);
	}
	const { authInfo, user } = session;

	const permission = routePermissions.get(path);
	if (permission && !await permService.has(c, user, permission)) {
		throw new BizError(t('unauthorized'), 403);
	}

	if (!dayjs().isSame(authInfo.refreshTime, 'day')) {
		authInfo.refreshTime = dayjs().toISOString();
		await userService.updateUserInfo(c, user.userId);
		await c.env.kv.put(KvConst.AUTH_INFO + user.userId, JSON.stringify(authInfo), { expirationTtl: constant.TOKEN_EXPIRE });
	}

	c.set('user', user);
	return next();
});
