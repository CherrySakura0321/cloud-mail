import { t } from '../i18n/i18n';
import { accounts, selected, requireAccess, random } from './access';
import { one, rows, run } from './schema';
import { files, html } from './mail';
import r2 from '../service/r2-service';
import email from '../service/email-service';
import fileUtils from '../utils/file-utils';

const condition = 'owner=? AND account IN (SELECT value FROM json_each(?))';
async function unpack(c, a, row, full, web) {
	const { attachments, ...body } = JSON.parse(row.body);
	if (!web) delete body.content;
	const address = a.list.find((x) => x.id === row.account);
	const data = {
		...body,
		id: row.id,
		revision: row.revision,
		accountId: row.account,
		sendEmail: address.email,
		name: address.email.split('@')[0],
		createTime: new Date(row.updated).toISOString().slice(0, 19).replace('T', ' '),
		attachments: [],
	};
	for (const { key, ...item } of attachments) {
		if (full) {
			const obj = await r2.toObjResp(c, key);
			requireAccess(obj?.ok, t('agent.file'), 404);
			item.content = await email.toAttachmentBase64({ content: await obj.arrayBuffer() });
		}
		data.attachments.push(item);
	}
	return data;
}
export async function draft(c, a, p, action, web = false) {
	const args = [a.owner, JSON.stringify(a.ids)];
	if (action === 'list') {
		const list = await rows(
			c,
			`SELECT * FROM agent_draft WHERE ${condition} ORDER BY updated DESC LIMIT ? OFFSET ?`,
			...args,
			web ? -1 : 50,
			p.offset || 0,
		);
		return Promise.all(list.map((row) => unpack(c, a, row, false, web)));
	}
	let original;
	if (p.id) {
		const row = await one(c, `SELECT * FROM agent_draft WHERE ${condition} AND id=?`, ...args, p.id);
		requireAccess(row);
		original = row.account;
		if (action === 'read') return unpack(c, a, row, true, web);
		requireAccess(Number.isSafeInteger(p.revision), t('agent.revision'), 409);
		if (action === 'delete') {
			requireAccess(
				await one(c, `DELETE FROM agent_draft WHERE ${condition} AND id=? AND revision=? RETURNING id`, ...args, p.id, p.revision),
				t('agent.reopen'),
				409,
			);
			return { deleted: true };
		}
	}
	requireAccess(action === 'save' && !a.readonly);
	const account = p.accountId ?? original ?? a.sender;
	selected([account], a.ids);
	const { subject = '', text = '', receiveEmail = [], ccEmail = [], bccEmail = [] } = p;
	requireAccess(
		[subject, text].every((v) => typeof v === 'string') &&
			[receiveEmail, ccEmail, bccEmail].every((v) => Array.isArray(v) && v.every((x) => typeof x === 'string')),
	);
	const attachments = [];
	const content = web ? p.content : html(text);
	for (const { content: base64, ...file } of files(p.attachments)) {
		const key = 'agent-drafts/' + random();
		await r2.putObj(c, key, fileUtils.base64ToUint8Array(base64), { contentType: 'application/octet-stream' });
		attachments.push({ ...file, key });
	}
	const body = JSON.stringify({ subject, text, content, receiveEmail, ccEmail, bccEmail, attachments });
	// Uploads may take long enough for access to change. Check again in the write itself.
	const guard = `EXISTS (SELECT 1 FROM account m JOIN user u ON u.user_id=m.user_id
		WHERE m.account_id=? AND m.user_id=? AND m.is_del=0 AND m.status=0 AND u.is_del=0 AND u.status=0
		${web ? '' : `AND EXISTS (SELECT 1 FROM agent_link l JOIN agent a ON a.id=l.agent
			WHERE l.id=? AND l.revoked=0 AND a.disabled=0 AND l.expires>?
			AND (a.site=1 OR EXISTS (SELECT 1 FROM agent_scope WHERE agent=a.id AND account=m.account_id)))`})`;
	const now = Date.now();
	const checks = [account, a.owner, ...(web ? [] : [a.id, now])];
	if (p.id) {
		const saved = await one(
			c,
			`UPDATE agent_draft SET revision=revision+1,account=?,body=?,updated=? WHERE ${condition} AND id=? AND revision=? AND ${guard} RETURNING id,revision`,
			account,
			body,
			now,
			...args,
			p.id,
			p.revision,
			...checks,
		);
		if (saved) return saved;
	}
	const id = crypto.randomUUID();
	const inserted = await one(c, `INSERT INTO agent_draft SELECT ?,?,?,1,?,? WHERE ${guard} RETURNING id`,
		id, a.owner, account, body, now, ...checks);
	if (!inserted) {
		for (const { key } of attachments) await run(c, 'INSERT OR IGNORE INTO agent_unused VALUES(?)', key);
		requireAccess(false, t('agent.removed'));
	}
	return { id, revision: 1, ...(p.id ? { message: t('agent.copy') } : {}) };
}
export async function webDraft(c, p) {
	const owner = c.get('user').userId;
	const list = await accounts(c, owner);
	return draft(c, { owner, list, ids: list.map((x) => x.id) }, p, p.action, true);
}
export async function clearDraftFiles(env) {
	const c = { env };
	for (const { key } of await rows(c, 'SELECT key FROM agent_unused LIMIT 20')) {
		await r2.delete(c, key);
		await run(c, 'DELETE FROM agent_unused WHERE key=?', key);
	}
}
