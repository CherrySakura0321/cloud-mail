import { t } from '../i18n/i18n';
import { requireAccess, hash } from './access';
import { day, one, run } from './schema';
import { callbackUrl, trustedHosts } from './event-url';
import { configured, open, seal, validSecret, verify, CallbackError } from './event-webhook';

export const eventName = 'mail.received';
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

// The durable OAuth grant survives access token rotation, but not disconnection or inactivity.
// Recheck both the original grant and the current mailbox owner, including the site sender.
export const liveGrant = `SELECT 1 FROM agent_link l JOIN agent a ON a.id=l.agent JOIN user u ON u.user_id=a.owner
 JOIN account m ON m.user_id=a.owner AND m.account_id=?
 WHERE l.id=? AND a.owner=? AND l.revoked=0 AND a.disabled=0 AND l.digest IS NOT NULL
 AND u.status=0 AND u.is_del=0 AND m.status=0 AND m.is_del=0
 AND ((l.kind='token' AND l.expires>?) OR (l.kind='oauth' AND l.refresh IS NOT NULL AND coalesce(l.used,l.created)>?))
 AND ((a.site=1 AND u.email=? AND EXISTS(SELECT 1 FROM account WHERE user_id=a.owner AND account_id=a.sender AND is_del=0 AND status=0))
 OR (a.site=0 AND m.account_id IN (SELECT value FROM json_each(l.accounts))
 AND EXISTS(SELECT 1 FROM agent_scope WHERE agent=a.id AND account=m.account_id)))`;
export const grantArgs = (c, account, link, owner, now) => [account, link, owner, now, now - 30 * day, c.env.admin || ''];

export async function eventMethod(c, a, method, p) {
	if (method === 'events/list')
		return {
			events: [
				{
					name: eventName,
					description: t('agent.event'),
					delivery: ['webhook'],
					inputSchema: object({ accountId: { type: 'integer', enum: a.ids, description: t('agent.eventAccount') } }),
					payloadSchema: object({ accountId: { type: 'integer' }, emailId: { type: 'integer' } }),
				},
			],
		};
	const account = p?.arguments?.accountId,
		delivery = p?.delivery;
	requireAccess(
		p?.name === eventName && Number.isSafeInteger(account) && Object.keys(p.arguments).length === 1 && delivery?.mode === 'webhook',
		t('agent.format'),
		400,
	);
	requireAccess(a.ids.includes(account));
	const target = callbackUrl(delivery.url);
	if (!target) throw new CallbackError('invalid_url');
	const url = target.href;
	// Construct the only supported argument explicitly so its canonical representation is stable.
	const id = 'sub_' + (await hash(JSON.stringify([a.owner, a.id, url, eventName, { accountId: account }])));
	if (method === 'events/unsubscribe') {
		await run(c, 'DELETE FROM agent_event WHERE id=? AND link=?', id, a.id);
		return {};
	}
	const secret = delivery.secret;
	requireAccess(validSecret(secret) && (p.ttlMs == null || (Number.isSafeInteger(p.ttlMs) && p.ttlMs > 0)), t('agent.format'), 400);
	if (!configured(c.env)) throw new CallbackError('unavailable');
	// A cached challenge never bypasses a change to the operator's allowlist.
	if (!trustedHosts(c.env).includes(target.hostname)) throw new CallbackError('invalid_url');
	const endpoint = await hash(url);
	const previous = await one(c, 'SELECT * FROM agent_event WHERE id=? AND link=?', id, a.id);
	const destination = { url, secret };
	let keyChanged = false;
	if (previous?.expires > Date.now()) {
		const prior = await open(c.env, previous).catch(() => null);
		if (!prior) keyChanged = true;
		else if (prior.secret !== secret) Object.assign(destination, { old: prior.secret, until: Date.now() + 300000 });
		else if (prior.until > Date.now()) Object.assign(destination, { old: prior.old, until: prior.until });
	}
	const cache = await one(
		c,
		'SELECT max(verified) verified FROM agent_event WHERE link=? AND endpoint=? AND expires>?',
		a.id,
		endpoint,
		Date.now(),
	);
	let verified = cache?.verified;
	if (keyChanged || !verified || verified <= Date.now() - 600000) {
		await verify(c.env, id, destination);
		verified = Date.now();
	}
	const sealed = await seal(c.env, id, destination);
	const now = Date.now();
	const expires = Math.min(now + Math.min(p.ttlMs ?? 7 * day, 7 * day), a.kind === 'token' ? a.expires : (a.used || a.created) + 30 * day);
	requireAccess(expires > now);
	// An unsubscribe or revocation during verification must not resurrect the old grant.
	const row = await one(
		c,
		`INSERT INTO agent_event(id,link,account,endpoint,sealed,verified,expires,after_id)
 SELECT ?,?,?,?,?,?,?,coalesce((SELECT max(email_id) FROM email),0)
 WHERE EXISTS(${liveGrant}) AND (? IS NULL OR EXISTS(SELECT 1 FROM agent_event WHERE id=? AND sealed=?))
 ON CONFLICT(id) DO UPDATE SET sealed=excluded.sealed,verified=excluded.verified,expires=excluded.expires,
 after_id=CASE WHEN agent_event.expires<=? THEN excluded.after_id ELSE agent_event.after_id END
 RETURNING id`,
		id,
		a.id,
		account,
		endpoint,
		sealed,
		verified,
		expires,
		...grantArgs(c, account, a.id, a.owner, now),
		previous?.sealed ?? null,
		id,
		previous?.sealed ?? null,
		now,
	);
	requireAccess(row);
	return { id, refreshBefore: new Date(expires).toISOString(), cursor: null, truncated: false };
}
