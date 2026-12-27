import { getAuthSession } from '../security/auth-session';
import permService from '../service/perm-service';

// 校验握手 token（query 或 Authorization），确认会话仍在 KV 中。
export async function getWsUser(env, token) {
	return (await getAuthSession({ env }, token))?.user ?? null;
}

// 全部邮件通道：管理员或具备 all-email:query 的用户才能订阅。
export async function canWatchAllEmail(env, user) {
	if (!user?.userId) {
		return false;
	}
	return permService.has({ env }, user, 'all-email:query');
}

// 校验 Origin，防止其它站点拿 token 连上。
// 生产要求 host 一致；本地允许 localhost / 127.0.0.1 跨端口（Vite + wrangler）。
export function hasValidWsOrigin(request) {
	const origin = request.headers.get('Origin');
	if (!origin) {
		return true;
	}

	try {
		const originHost = new URL(origin).hostname;
		const reqHost = new URL(request.url).hostname;
		if (originHost === reqHost) {
			return true;
		}
		return isLocalHostname(originHost) && isLocalHostname(reqHost);
	} catch {
		return false;
	}
}

function isLocalHostname(host) {
	return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.local');
}
