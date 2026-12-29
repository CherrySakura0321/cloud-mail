import { audit, hash } from './access';
import { day, one, rows, run } from './schema';
import { eventName, liveGrant, grantArgs } from './events';
import { open, post } from './event-webhook';
import { webhookAttempts } from '../service/webhook-service';

const maxAttempts = webhookAttempts(3);

// MailHub serializes alarms for a single inbox. One alarm covers the next due jobs;
// no scan or timer runs while the inbox is idle.
async function wake(hub, at) {
	const storage = hub.ctx.storage;
	const pending = await storage.getAlarm();
	if (pending == null || pending > at) await storage.setAlarm(at);
}
export async function enqueueEvents(hub, { userId, accountId, emailId }) {
	const now = Date.now();
	const jobs = await rows(
		hub,
		`INSERT OR IGNORE INTO agent_event_job(sub,email,owner,occurred,due)
 SELECT s.id,e.email_id,e.user_id,coalesce(unixepoch(e.create_time)*1000,?),?
 FROM email e JOIN agent_event s ON s.account=e.account_id
 WHERE e.email_id=? AND e.account_id=? AND e.user_id=? AND e.type=0 AND e.is_del=0 AND e.status!=6
 AND s.expires>? AND e.email_id>s.after_id AND unixepoch(e.create_time)*1000>?
 AND EXISTS(SELECT 1 FROM agent_link l JOIN agent a ON l.agent=a.id WHERE l.id=s.link AND a.owner=e.user_id)
 RETURNING sub`,
		now,
		now,
		emailId,
		accountId,
		userId,
		now,
		now - day,
	);
	if (!jobs.length) return;
	await hub.ctx.storage.put('owner', userId);
	await wake(hub, now);
}

async function deliver(hub, { sub, email, owner, occurred, attempts }) {
	const subscription = await one(hub, 'SELECT id,link,account,sealed FROM agent_event WHERE id=?', sub);
	if (!subscription) return;
	const { link, account, sealed } = subscription;
	let result = 'failed',
		due = null;
	try {
		const destination = await open(hub.env, subscription);
		const eventId = 'evt_' + (await hash(JSON.stringify([sub, email])));
		const now = Date.now();
		const live = await one(
			hub,
			`SELECT s.sealed FROM agent_event s JOIN email e ON e.account_id=s.account
 WHERE s.id=? AND s.expires>? AND e.email_id=? AND e.email_id>s.after_id
 AND e.user_id=? AND e.type=0 AND e.is_del=0 AND e.status!=6 AND EXISTS(${liveGrant})`,
			sub,
			now,
			email,
			owner,
			...grantArgs(hub, account, link, owner, now),
		);
		if (!live) result = 'denied';
		else if (live.sealed !== sealed && attempts < maxAttempts) {
			// An in-flight renewal can replace the signing key. Reload before sending.
			due = now;
			result = 'retry';
		} else if (live.sealed === sealed) {
			const { status, reason } = await post(hub.env, sub, destination, {
				eventId,
				name: eventName,
				timestamp: new Date(occurred).toISOString(),
				data: { accountId: account, emailId: email },
				cursor: null,
			});
			if (status >= 200 && status < 300) result = 'ok';
			else if (status === 410) await run(hub, 'DELETE FROM agent_event WHERE id=? AND sealed=?', sub, sealed);
			else if (
				attempts < maxAttempts &&
				(reason === 'timeout' || reason === 'unavailable' || status === 429 || status === 408 || status >= 500)
			) {
				due = Date.now() + 5000 * 4 ** (attempts - 1);
				result = 'retry';
			}
		}
	} catch {
		// Do not expose callback data in runtime errors. A lost key requires resubscription.
	}
	await run(hub, 'UPDATE agent_event_job SET due=? WHERE sub=? AND email=? AND attempts=?', due, sub, email, attempts);
	await audit(hub, owner, link, 'events/deliver', result);
}

export async function drainEvents(hub, owner) {
	const now = Date.now();
	// Lease before I/O. On an interrupted alarm, retries reuse the original ID and occurrence time.
	const jobs = await rows(
		hub,
		`UPDATE agent_event_job SET due=?,attempts=attempts+1 WHERE rowid IN
 (SELECT rowid FROM agent_event_job WHERE owner=? AND due<=? ORDER BY due LIMIT 2) RETURNING *`,
		now + 30000,
		owner,
		now,
	);
	if (jobs.length) {
		await wake(hub, now + 30000);
		await Promise.all(
			jobs.map((job) =>
				job.attempts <= maxAttempts
					? deliver(hub, job)
					: run(hub, 'UPDATE agent_event_job SET due=NULL WHERE sub=? AND email=?', job.sub, job.email),
			),
		);
	}
	const { next } = await one(hub, 'SELECT min(due) AS next FROM agent_event_job WHERE owner=?', owner);
	if (next != null) await wake(hub, next);
}
