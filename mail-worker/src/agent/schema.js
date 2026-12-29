// Grant rows are tied to a particular ownership period, even if account.add
// later restores a soft-deleted row with the very same account_id.
export async function migrateAgents(db) {
	const queries = [
		'CREATE TABLE IF NOT EXISTS agent_unused(key TEXT PRIMARY KEY)',

		`CREATE TABLE IF NOT EXISTS agent (
   id TEXT PRIMARY KEY, owner INTEGER NOT NULL, name TEXT NOT NULL, site INTEGER NOT NULL,
   sender INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0)`,
		'CREATE INDEX IF NOT EXISTS agent_owner ON agent(owner)',
		'CREATE UNIQUE INDEX IF NOT EXISTS agent_sender ON agent(sender) WHERE site=1 AND disabled=0',
		'CREATE TABLE IF NOT EXISTS agent_scope(agent TEXT NOT NULL, account INTEGER NOT NULL, PRIMARY KEY(agent,account))',
		`CREATE TABLE IF NOT EXISTS agent_link(
   id TEXT PRIMARY KEY, agent TEXT NOT NULL, label TEXT NOT NULL, kind TEXT NOT NULL,
   accounts TEXT NOT NULL, readonly INTEGER NOT NULL, issuer TEXT NOT NULL, client TEXT,
   digest TEXT UNIQUE, refresh TEXT UNIQUE, expires INTEGER NOT NULL, created INTEGER NOT NULL,
   used INTEGER, revoked INTEGER DEFAULT 0, cursor INTEGER NOT NULL)`,
		'CREATE INDEX IF NOT EXISTS agent_links ON agent_link(agent)',
		`CREATE TABLE IF NOT EXISTS agent_event (
 id TEXT PRIMARY KEY, link TEXT NOT NULL, account INTEGER NOT NULL, endpoint TEXT NOT NULL,
 sealed TEXT NOT NULL, verified INTEGER NOT NULL, expires INTEGER NOT NULL, after_id INTEGER NOT NULL)`,
		'CREATE INDEX IF NOT EXISTS event_account ON agent_event(account,expires)',
		'CREATE INDEX IF NOT EXISTS event_link ON agent_event(link,endpoint)',
		`CREATE TABLE IF NOT EXISTS agent_event_job (
 sub TEXT NOT NULL, email INTEGER NOT NULL, owner INTEGER NOT NULL, occurred INTEGER NOT NULL,
 due INTEGER, attempts INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sub,email))`,
		'CREATE INDEX IF NOT EXISTS event_due ON agent_event_job(owner,due)',
		`CREATE TRIGGER IF NOT EXISTS event_stop AFTER DELETE ON agent_event BEGIN
 DELETE FROM agent_event_job WHERE sub=OLD.id; END`,
		`CREATE TRIGGER IF NOT EXISTS event_unlink AFTER UPDATE OF revoked ON agent_link WHEN NEW.revoked!=0 BEGIN
 DELETE FROM agent_event WHERE link=OLD.id; END`,
		`CREATE TRIGGER IF NOT EXISTS event_disable AFTER UPDATE OF disabled ON agent WHEN NEW.disabled!=0 BEGIN
 DELETE FROM agent_event WHERE link IN (SELECT id FROM agent_link WHERE agent=OLD.id); END`,
		`CREATE TRIGGER IF NOT EXISTS event_remove AFTER DELETE ON agent_scope BEGIN
 DELETE FROM agent_event WHERE account=OLD.account AND link IN (SELECT id FROM agent_link WHERE agent=OLD.agent); END`,
		...['DELETE', 'UPDATE OF user_id,email,is_del,status'].map(
			(event, i) => `CREATE TRIGGER IF NOT EXISTS event_account_${i} AFTER ${event} ON account
 ${i ? 'WHEN NEW.user_id!=OLD.user_id OR NEW.email!=OLD.email OR NEW.is_del!=0 OR NEW.status!=0' : ''}
 BEGIN DELETE FROM agent_event WHERE account=OLD.account_id; END`,
		),
		`CREATE TABLE IF NOT EXISTS agent_client(id TEXT PRIMARY KEY, metadata TEXT NOT NULL, expires INTEGER NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS agent_flow(id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL, link TEXT)`,
		`CREATE TABLE IF NOT EXISTS agent_session(id TEXT PRIMARY KEY, link TEXT NOT NULL, subscribed INTEGER DEFAULT 0, expires INTEGER NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS agent_send(link TEXT, request TEXT, fingerprint TEXT NOT NULL, outcome TEXT, PRIMARY KEY(link, request))`,
		`CREATE TABLE IF NOT EXISTS agent_draft(id TEXT PRIMARY KEY, owner INTEGER NOT NULL, account INTEGER NOT NULL,
   revision INTEGER NOT NULL, body TEXT NOT NULL, updated INTEGER NOT NULL)`,
		...['UPDATE OF body', 'DELETE'].map(
			(event, i) => `CREATE TRIGGER IF NOT EXISTS agent_garbage_${i} AFTER ${event} ON agent_draft BEGIN
 INSERT OR IGNORE INTO agent_unused SELECT json_extract(value,'$.key') FROM json_each(OLD.body,'$.attachments');
 END`,
		),
		'CREATE INDEX IF NOT EXISTS agent_drafts ON agent_draft(owner,account,updated)',
		`CREATE TABLE IF NOT EXISTS agent_log(at INTEGER NOT NULL, actor INTEGER NOT NULL, link TEXT NOT NULL, action TEXT NOT NULL, result TEXT NOT NULL)`,
		'CREATE INDEX IF NOT EXISTS agent_logs ON agent_log(at)',
		'CREATE INDEX IF NOT EXISTS agent_history ON agent_log(actor,at)',
		...['DELETE', 'UPDATE OF user_id,email,is_del,status'].map(
			(event, i) => `
   CREATE TRIGGER IF NOT EXISTS agent_address_${i} AFTER ${event} ON account
   ${i ? 'WHEN NEW.user_id!=OLD.user_id OR NEW.email!=OLD.email OR NEW.is_del!=0 OR NEW.status!=0' : ''}
   BEGIN
    DELETE FROM agent_scope WHERE account=OLD.account_id;
    UPDATE agent SET disabled=1 WHERE site=1 AND sender=OLD.account_id;
    DELETE FROM agent_draft WHERE account=OLD.account_id ${i ? 'AND (NEW.user_id!=OLD.user_id OR NEW.email!=OLD.email)' : ''};
   END`,
		),
		...['DELETE', 'UPDATE OF email,status,is_del'].map(
			(event, i) => `
   CREATE TRIGGER IF NOT EXISTS agent_user_${i} AFTER ${event} ON user
   ${i ? 'WHEN NEW.email!=OLD.email OR NEW.status!=0 OR NEW.is_del!=0' : ''}
   BEGIN
    UPDATE agent_link SET revoked=1 WHERE agent IN (SELECT id FROM agent WHERE owner=OLD.user_id);
    ${i ? '' : 'DELETE FROM agent_draft WHERE owner=OLD.user_id; UPDATE agent SET disabled=1 WHERE owner=OLD.user_id;'}
   END`,
		),
	];
	await db.batch(queries.map((sql) => db.prepare(sql)));
}

export const day = 86400000;
export const stmt = (c, sql, ...args) => c.env.db.prepare(sql).bind(...args);
export const one = (c, ...args) => stmt(c, ...args).first();
export const rows = async (c, ...args) => (await stmt(c, ...args).all()).results;
export const run = (c, ...args) => stmt(c, ...args).run();

export async function cleanupAgents(env) {
	const now = Date.now();
	await env.db.batch([
		stmt(
			{ env },
			`DELETE FROM agent_event WHERE expires<=? OR link IN
 (SELECT id FROM agent_link WHERE revoked=1 OR (kind='token' AND expires<=?) OR (kind='oauth' AND coalesce(used,created)<=?))`,
			now,
			now,
			now - 30 * day,
		),
		stmt({ env }, 'DELETE FROM agent_event_job WHERE due IS NULL AND occurred<=?', now - day),
		stmt({ env }, 'DELETE FROM agent_log WHERE at<=?', now - 30 * day),
		...['agent_client', 'agent_flow', 'agent_session'].map((t) => stmt({ env }, `DELETE FROM ${t} WHERE expires<=?`, now)),
		stmt(
			{ env },
			'DELETE FROM agent_send WHERE link IN (SELECT id FROM agent_link WHERE revoked=1 OR (kind=? AND expires<=?) OR (kind=? AND coalesce(used,created)<=?))',
			'token',
			now,
			'oauth',
			now - 30 * day,
		),
	]);
}
