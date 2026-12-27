import BizError from "../error/biz-error";
import orm from "../entity/orm";
import {oauth} from "../entity/oauth";
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import JwtUtils from '../utils/jwt-utils';
import userService from "./user-service";
import loginService from "./login-service";
import cryptoUtils from "../utils/crypto-utils";
import settingService from "./setting-service";
import {t} from '../i18n/i18n';

const switches = { linuxdo: 'linuxdoSwitch', github: 'githubSwitch', google: 'googleSwitch' };

const oauthService = {

	async bindUser(c, params) {

		const { email, oauthUserId, code } = params;

		const ticket = typeof oauthUserId === 'string' && oauthUserId.length <= 1024
			? await JwtUtils.verifyToken(c, oauthUserId) : null;
		if (ticket?.scope !== 'oauth-bind' || !Number.isSafeInteger(ticket.bindingId)) {
			throw new BizError(t('authExpired'), 401);
		}
		const oauthRow = await orm(c).select().from(oauth)
			.where(and(eq(oauth.oauthId, ticket.bindingId), eq(oauth.userId, 0))).get();
		if (!oauthRow) throw new BizError(t('authExpired'), 401);
		this.assertEnabled(await settingService.query(c), switches[oauthRow.platform]);

		const { userId } = await loginService.register(c, { email, password: cryptoUtils.genRandomPwd(), code }, oauthRow);

		const jwtToken = await loginService.login(c, { email, password: null }, true);

		return { userInfo: { ...oauthRow, userId }, token: jwtToken };
	},

	async linuxDoLogin(c, params) {

		const { code, redirectUri } = params;

		const setting = await settingService.query(c);
		this.assertEnabled(setting, 'linuxdoSwitch');

		const reqParams = new URLSearchParams()
		reqParams.append('client_id', setting.linuxdoClientId)
		reqParams.append('client_secret', setting.linuxdoClientSecret)
		reqParams.append('code', code)
		reqParams.append('redirect_uri', redirectUri)
		reqParams.append('grant_type', 'authorization_code')

		const tokenRes = await fetch("https://connect.linux.do/oauth2/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: reqParams.toString()
		})

		if (!tokenRes.ok) {
			throw new BizError(tokenRes.statusText)
		}

		const token = await tokenRes.json()

		const userRes = await fetch('https://connect.linux.do/api/user', {
			headers: {
				Authorization: 'Bearer ' + token.access_token
			}
		});

		if (!userRes.ok) {
			throw new BizError(userRes.statusText)
		}

		const userInfo = await userRes.json();

		userInfo.oauthUserId = String(userInfo.id);
		userInfo.active = userInfo.active ? 0 : 1;
		userInfo.silenced = userInfo.silenced ? 0 : 1;
		userInfo.trustLevel = userInfo.trust_level;
		userInfo.avatar = userInfo.avatar_url;
		userInfo.platform = 'linuxdo';

		return await this.saveAndLogin(c, userInfo)
	},

	async githubLogin(c, params) {

		const { code, redirectUri } = params;

		const setting = await settingService.query(c);
		this.assertEnabled(setting, 'githubSwitch');

		const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Accept": "application/json"
			},
			body: JSON.stringify({
				client_id: setting.githubClientId,
				client_secret: setting.githubClientSecret,
				code: code,
				redirect_uri: redirectUri
			})
		});

		if (!tokenRes.ok) {
			throw new BizError(tokenRes.statusText);
		}

		const token = await tokenRes.json();

		if (token.error) {
			throw new BizError(token.error_description || token.error);
		}

		const userRes = await fetch('https://api.github.com/user', {
			headers: {
				Authorization: 'Bearer ' + token.access_token,
				'User-Agent': 'cloud-mail'
			}
		});

		if (!userRes.ok) {
			throw new BizError(userRes.statusText);
		}

		const userInfo = await userRes.json();

		userInfo.oauthUserId = String(userInfo.id);
		userInfo.username = userInfo.login;
		userInfo.avatar = userInfo.avatar_url;
		userInfo.platform = 'github';

		return await this.saveAndLogin(c, userInfo);
	},

	async googleLogin(c, params) {

		const { code, redirectUri } = params;

		const setting = await settingService.query(c);
		this.assertEnabled(setting, 'googleSwitch');

		const reqParams = new URLSearchParams()
		reqParams.append('client_id', setting.googleClientId)
		reqParams.append('client_secret', setting.googleClientSecret)
		reqParams.append('code', code)
		reqParams.append('redirect_uri', redirectUri)
		reqParams.append('grant_type', 'authorization_code')

		const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: reqParams.toString()
		});

		if (!tokenRes.ok) {
			throw new BizError(tokenRes.statusText);
		}

		const token = await tokenRes.json();

		const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
			headers: {
				Authorization: 'Bearer ' + token.access_token
			}
		});

		if (!userRes.ok) {
			throw new BizError(userRes.statusText);
		}

		const userInfo = await userRes.json();

		userInfo.oauthUserId = String(userInfo.sub);
		userInfo.username = userInfo.email;
		userInfo.name = userInfo.name;
		userInfo.avatar = userInfo.picture;
		userInfo.platform = 'google';

		return await this.saveAndLogin(c, userInfo);
	},

	async saveAndLogin(c, userInfo) {

		const oauthRow = await this.saveUser(c, userInfo);
		const userRow = await userService.selectByIdIncludeDel(c, oauthRow.userId);

		if (!userRow) {
			const ticket = await JwtUtils.generateToken(c, { scope: 'oauth-bind', bindingId: oauthRow.oauthId }, 600);
			return { userInfo: { ...oauthRow, oauthUserId: ticket }, token: null };
		}

		const JwtToken = await loginService.login(c, { email: userRow.email, password: null }, true);
		return { userInfo: oauthRow, token: JwtToken };
	},

	async saveUser(c, userInfo) {
		const { oauthUserId, platform, ...profile } = userInfo;
		const db = orm(c);
		const identity = and(eq(oauth.oauthUserId, oauthUserId), eq(oauth.platform, platform));
		const sameProvider = db.select({ id: oauth.oauthId }).from(oauth).where(identity)
			.orderBy(desc(oauth.userId), oauth.oauthId).limit(1);
		const [, bound, updated] = await db.batch([
			db.insert(oauth).select(sql`SELECT NULL, ${oauthUserId}, NULL, NULL, NULL, NULL, NULL, NULL,
				CURRENT_TIMESTAMP, ${platform}, 0 WHERE NOT EXISTS (SELECT 1 FROM oauth WHERE ${identity})`),
			db.selectDistinct({ userId: oauth.userId }).from(oauth).where(and(identity, ne(oauth.userId, 0))).limit(2),
			db.update(oauth).set(profile).where(eq(oauth.oauthId, sql`(${sameProvider})`)).returning()
		]);
		if (bound.length > 1 || !updated.length) throw new BizError(t('authExpired'), 401);
		return updated[0];
	},

	assertEnabled(setting, switchKey) {
		if (setting[switchKey] !== 0) {
			throw new BizError(t('oauthDisabled'));
		}
	},

	async deleteByUserId(c, userId) {
		await this.deleteByUserIds(c, [userId]);
	},

	async deleteByUserIds(c, userIds) {
		await orm(c).delete(oauth).where(inArray(oauth.userId, userIds)).run();
	},

	//定时任务凌晨清除未绑定邮箱的oauth用户
	async clearNoBindOathUser(c) {
		await orm(c).delete(oauth).where(eq(oauth.userId, 0)).run();
	},

}

export default  oauthService
