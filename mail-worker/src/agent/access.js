import { t } from '../i18n/i18n';
import BizError from '../error/biz-error';
import permService from '../service/perm-service';
import { day, one, rows, run, stmt } from './schema';

export function requireAccess(ok, message = t('agent.denied'), code = 403) {
	if (!ok) throw new BizError(message, code);
}
export const random = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
export const issuer = (c) => new URL(c.req.url).origin;
export async function hash(s) {
	const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
	return btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replaceAll('=', '');
}
export function label(name) {
	requireAccess(typeof name === 'string' && name.trim() && name.length <= 80 && !/[\x00-\x1f<>]/.test(name), t('agent.name'), 400);
	return name.trim();
}
export function selected(ids, allowed) {
	requireAccess(Array.isArray(ids) && ids.length && ids.every((id) => Number.isSafeInteger(id) && allowed.includes(id)), t('agent.select'));
	return [...new Set(ids)];
}
export const accounts = (c, userId) =>
	rows(c, 'SELECT account_id AS id,email FROM account WHERE user_id=? AND is_del=0 AND status=0 ORDER BY sort DESC', userId);
export const audit = (c, actor, link, action, result = 'ok') =>
	run(c, 'INSERT INTO agent_log VALUES(?,?,?,?,?)', Date.now(), actor, link, action, result);

export async function createAgent(c, p) {
	const { userId, email } = c.get('user');
	const site = p.site === true;
	requireAccess(!site || email === c.env.admin);
	const ids = selected(
		p.accounts,
		(await accounts(c, userId)).map((a) => a.id),
	);
	const sender = p.sender ?? ids[0];
	requireAccess(ids.includes(sender));
	if (site) {
		requireAccess(
			ids.length === 1 && !(await one(c, 'SELECT 1 FROM account WHERE account_id=? AND email=? COLLATE NOCASE', sender, email)),
			t('agent.sender'),
		);
		requireAccess(!(await one(c, 'SELECT 1 FROM agent WHERE site=1 AND disabled=0 AND sender=?', sender)), t('agent.taken'));
	}
	const id = crypto.randomUUID();
	await c.env.db.batch([
		stmt(c, 'INSERT INTO agent(id,owner,name,site,sender) VALUES(?,?,?,?,?)', id, userId, label(p.name), +site, sender),
		stmt(
			c,
			`INSERT INTO agent_scope SELECT ?,account_id FROM account WHERE user_id=? AND is_del=0 AND status=0 AND account_id IN (SELECT value FROM json_each(?))`,
			id,
			userId,
			JSON.stringify(ids),
		),
	]);
	return { id };
}
export async function createLink(c, p, oauth) {
	const { userId, email } = c.get('user');
	const a = await one(c, 'SELECT * FROM agent WHERE id=? AND owner=? AND disabled=0', p.agent, userId);
	requireAccess(a && (!a.site || (email === c.env.admin && p.site === true)) && !!a.site === !!p.site);
	const allowed = (
		await rows(
			c,
			`SELECT account FROM agent_scope JOIN account ON account_id=account WHERE agent=? AND user_id=? AND is_del=0 AND status=0`,
			a.id,
			userId,
		)
	).map((r) => r.account);
	const ids = selected(a.site ? [a.sender] : p.accounts, allowed);
	const id = crypto.randomUUID(),
		days = p.days ?? 90,
		now = Date.now();
	requireAccess([7, 30, 90].includes(days));
	const token = oauth ? null : 'cm_' + random();
	const link = stmt(
		c,
		`INSERT INTO agent_link(id,agent,label,kind,accounts,readonly,issuer,client,digest,expires,created,cursor)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,(SELECT coalesce(max(email_id),0) FROM email))`,
		id,
		a.id,
		label(oauth?.name ?? p.label),
		oauth ? 'oauth' : 'token',
		JSON.stringify(ids),
		+(!a.site && p.readonly === true),
		issuer(c),
		oauth?.client_id ?? null,
		token ? await hash(token) : null,
		token ? now + days * day : 0,
		now,
	);
	await c.env.db.batch([
		link,
		...(oauth
			? [stmt(c, 'INSERT INTO agent_flow VALUES(?,?,?,?)', await hash(oauth.code), JSON.stringify(oauth.data), now + 120000, id)]
			: []),
	]);
	await audit(c, userId, id, 'connect');
	return { id, token };
}

export async function current(c, digest) {
	const now = Date.now();
	const row = await one(
		c,
		`SELECT l.id,l.agent,l.accounts,l.readonly,l.kind,l.used,l.created,l.expires,a.owner,a.sender,a.site,u.email,(SELECT send_type FROM role WHERE role_id=u.type) sendType
 FROM agent_link l JOIN agent a ON a.id=l.agent JOIN user u ON u.user_id=a.owner
 WHERE digest=? AND issuer=? AND expires>? AND revoked=0 AND disabled=0 AND u.status=0 AND u.is_del=0
 AND (kind='token' OR coalesce(used,created)>?)`,
		digest,
		issuer(c),
		now,
		now - 30 * day,
	);
	requireAccess(row, t('agent.expired'), 401);
	if (row.site && row.email !== c.env.admin) {
		await run(c, 'UPDATE agent SET disabled=1 WHERE id=?', row.agent);
		requireAccess(false, t('agent.owner'), 401);
	}
	const list = await rows(
		c,
		`SELECT account_id AS id,email FROM account WHERE user_id=? AND status=0 AND is_del=0
 AND (?=1 OR (account_id IN (SELECT account FROM agent_scope WHERE agent=?) AND account_id IN (SELECT value FROM json_each(?))))`,
		row.owner,
		row.site,
		row.agent,
		row.accounts,
	);
	const ids = list.map((a) => a.id);
	requireAccess(ids.length && (!row.site || ids.includes(row.sender)), t('agent.removed'));
	const user = { userId: row.owner, email: row.email };
	c.set('user', user);
	const isOwner = user.email === c.env.admin;
	const keys = row.readonly || isOwner ? [] : await permService.userPermKeys(c, user.userId);
	const allowed = (key) => !row.readonly && (isOwner || keys.includes('*') || keys.includes(key));
	const canSend = allowed('email:send') && (isOwner || row.sendType !== 'ban') && c.get('setting')?.send !== 1;

	const canDelete = allowed('email:delete');
	return { ...row, sender: ids.includes(row.sender) ? row.sender : ids[0], ids, list, canSend, canDelete, digest };
}

export async function panel(c) {
	const { userId, email } = c.get('user');
	const site = email === c.env.admin;
	const [agents, grants, links, list] = await Promise.all([
		rows(c, 'SELECT id,name,sender,site FROM agent WHERE owner=? AND disabled=0 AND site<=? ORDER BY rowid DESC', userId, +site),
		rows(c, 'SELECT agent,account FROM agent_scope JOIN agent ON agent.id=agent_scope.agent WHERE owner=?', userId),
		rows(
			c,
			`SELECT l.id,l.agent,l.label,l.kind,l.readonly,l.accounts,l.expires,l.used,l.created FROM agent_link l JOIN agent a ON a.id=l.agent WHERE a.owner=? AND l.revoked=0 AND l.digest IS NOT NULL ORDER BY l.created DESC`,
			userId,
		),
		accounts(c, userId),
	]);
	return {
		site,
		accounts: list,
		endpoint: issuer(c) + '/mcp',
		agents: agents.map((a) => ({
			...a,
			accounts: grants.filter((g) => g.agent === a.id).map((g) => g.account),
			links: links.filter((l) => l.agent === a.id).map((l) => ({ ...l, accounts: JSON.parse(l.accounts) })),
		})),
	};
}
export async function change(c, p) {
	const { userId, email } = c.get('user');
	const a = await one(c, 'SELECT * FROM agent WHERE id=? AND owner=?', p.agent, userId);
	requireAccess(a && (!a.site || email === c.env.admin));
	if (p.action === 'disconnect') {
		requireAccess(await one(c, 'UPDATE agent_link SET revoked=1 WHERE id=? AND agent=? RETURNING id', p.link, a.id));
	} else if (p.action === 'disable') {
		await run(c, 'UPDATE agent SET disabled=1 WHERE id=?', a.id);
	} else {
		requireAccess(p.action === 'remove' && !a.site);
		await run(c, 'DELETE FROM agent_scope WHERE agent=? AND account=?', a.id, p.account);
	}
	await audit(c, userId, p.action === 'disconnect' ? p.link : a.id, p.action);
	await recheckStreams(c, userId);
}
export async function recheckStreams(c, userId) {
	await c.env.ws
		?.getByName(String(userId))
		.checkAgents?.()
		.catch(() => {});
}

export async function history(c, p) {
	const { userId, email } = c.get('user');
	const filters = ['at>?'],
		args = [Date.now() - 30 * day];
	if (!(p.site === 'true' && email === c.env.admin)) {
		filters.push('actor=?');
		args.push(userId);
	}
	for (const [key, col] of Object.entries({
		from: 'at>=',
		to: 'at<=',
		link: 'log.link=',
		client: 'l.label=',
		action: 'action=',
		result: 'result=',
		agent: 'coalesce(l.agent,log.link)=',
	})) {
		if (p[key]) {
			filters.push(col + '?');
			args.push(p[key]);
		}
	}
	return rows(
		c,
		`SELECT at,actor,log.link,l.label,action,result FROM agent_log log LEFT JOIN agent_link l ON l.id=log.link
 WHERE ${filters.join(' AND ')} ORDER BY at DESC,log.rowid DESC LIMIT 50 OFFSET ?`,
		...args,
		Math.max(0, Number(p.offset) || 0),
	);
}
