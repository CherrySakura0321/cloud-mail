import { t } from '../i18n/i18n';
import { one, rows, run } from './schema';
import { requireAccess, hash, selected, current } from './access';
import utils from '../utils/email-utils';
import email from '../service/email-service';
import star from '../service/star-service';
import r2 from '../service/r2-service';
import { mailIds, positiveId } from '../utils/mail-ids';
import BizError from '../error/biz-error';

const scope = 'user_id=? AND account_id IN (SELECT value FROM json_each(?)) AND is_del IN (0,2) AND status!=6';
const bindings = (a) => [a.owner, JSON.stringify(a.ids)];
const brief =
	'email_id emailId,account_id accountId,send_email sendEmail,to_email toEmail,subject,create_time createTime,type,unread,folder_id folderId,is_del state';
export async function search(c, a, p, site = false) {
	const filters = site ? ['1'] : [scope],
		args = site ? [] : bindings(a);
	if (p.query) {
		filters.push('(subject LIKE ? OR text LIKE ? OR send_email LIKE ? OR to_email LIKE ?)');
		args.push(...Array(4).fill('%' + p.query + '%'));
	}
	for (const [key, col] of Object.entries({
		accountId: 'account_id',
		folderId: 'folder_id',
		state: 'is_del',
		type: 'type',
		unread: 'unread',
	})) {
		if (p[key] !== undefined) {
			filters.push(col + '=?');
			args.push(p[key]);
		}
	}
	if (p.tagId) {
		filters.push('email_id IN (SELECT email_id FROM email_tag JOIN tag USING(tag_id) WHERE tag.user_id=? AND tag_id=?)');
		args.push(a.owner, p.tagId);
	}
	if (p.starred) {
		filters.push('email_id IN (SELECT email_id FROM star WHERE user_id=?)');
		args.push(a.owner);
	}
	const where = filters.join(' AND ');
	const { total } = await one(c, 'SELECT count(*) total FROM email WHERE ' + where, ...args);
	const list = await rows(c, `SELECT ${brief} FROM email WHERE ${where} ORDER BY email_id DESC LIMIT 50 OFFSET ?`, ...args, p.offset || 0);
	return { total, list };
}
export async function read(c, a, p, site = false) {
	const row = await one(
		c,
		`SELECT ${brief},user_id owner,text,content,recipient,cc FROM email WHERE email_id=? AND ${site ? '1' : scope}`,
		positiveId(p.emailId),
		...(site ? [] : bindings(a)),
	);
	requireAccess(row);
	const attachments = await rows(
		c,
		'SELECT att_id attId,filename,mime_type mimeType,size FROM attachments WHERE email_id=? AND account_id=? AND user_id=?',
		row.emailId,
		row.accountId,
		row.owner,
	);
	const tags = await rows(
		c,
		'SELECT tag_id tagId,name FROM email_tag JOIN tag USING(tag_id) WHERE email_id=? AND user_id=?',
		row.emailId,
		a.owner,
	);
	row.text ||= utils.htmlToListText(row.content);
	delete row.content;
	delete row.owner;
	return { ...row, attachments, tags };
}
export async function download(c, a, p, site = false) {
	const row = await one(
		c,
		`SELECT att_id,filename,mime_type,key FROM attachments WHERE att_id=? AND email_id=? AND
 email_id IN (SELECT email_id FROM email WHERE ${site ? '1' : scope} AND account_id=attachments.account_id AND user_id=attachments.user_id)`,
		positiveId(p.attId),
		positiveId(p.emailId),
		...(site ? [] : bindings(a)),
	);
	requireAccess(row);
	const resp = await r2.toObjResp(c, row.key);
	requireAccess(resp?.ok, t('agent.attachment'), 404);
	const content = await email.toAttachmentBase64({ content: await resp.arrayBuffer() });
	requireAccess(content, t('agent.empty'), 400);
	return { filename: row.filename, type: row.mime_type || 'application/octet-stream', content };
}
// Acknowledgements must outlive the 15-minute access token but never work on another link.
async function pageProof(c, link, last) {
	const encode = (s) => new TextEncoder().encode(s);
	const key = await crypto.subtle.importKey('raw', encode(c.env.jwt_secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const signature = await crypto.subtle.sign('HMAC', key, encode(`mail-changes:${link}:${last}`));
	return btoa(String.fromCharCode(...new Uint8Array(signature)));
}
export async function changes(c, a, p = {}) {
	// The previous page is acknowledged only after the client received it.
	// A lost response can be repeated. An empty page completes the catch-up.
	let { cursor } = await one(c, 'SELECT cursor FROM agent_link WHERE id=?', a.id);
	if (p.ack) {
		const [last, proof] = p.ack.split('.');
		requireAccess(Number.isSafeInteger(+last) && proof === (await pageProof(c, a.id, last)));
		cursor = Math.max(cursor, +last);
		await run(c, 'UPDATE agent_link SET cursor=max(cursor,?) WHERE id=? AND revoked=0', cursor, a.id);
	}
	const list = await rows(
		c,
		`SELECT account_id accountId,email_id emailId FROM email WHERE ${scope} AND type=0 AND is_del=0 AND email_id>? ORDER BY email_id LIMIT 50`,
		...bindings(a),
		cursor,
	);
	const last = list.at(-1)?.emailId;
	return { list, ack: last ? last + '.' + (await pageProof(c, a.id, last)) : null };
}
export async function organize(c, a, p) {
	const ids = mailIds(p.emailIds);
	const { n } = await one(
		c,
		`SELECT count(*) n FROM email WHERE ${scope} AND email_id IN (SELECT value FROM json_each(?))`,
		...bindings(a),
		JSON.stringify(ids),
	);
	requireAccess(n === ids.length);
	const data = { emailIds: ids };
	switch (p.action) {
		case 'trash':
			requireAccess(a.canDelete);
			await email.delete(c, data, a.owner);
			break;
		case 'restore':
			await email.restore(c, data, a.owner);
			break;
		case 'read':
		case 'unread':
			await email.read(c, { ...data, unread: +(p.action === 'read') }, a.owner);
			break;
		case 'move':
			if (p.folderId) requireAccess((await folders(c, a)).folders.some((f) => f.folderId === p.folderId));
			await email.moveToFolder(c, { ...data, folderId: p.folderId }, a.owner);
			break;
		case 'tags': {
			const tagIds = mailIds(p.tagIds, { allowEmpty: true });
			if (tagIds.length) selected(tagIds, (await folders(c, a)).tags.map((tag) => tag.tagId));
			await email.setEmailTags(c, { ...data, tagIds }, a.owner);
			break;
		}
		case 'star':
		case 'unstar':
			for (const emailId of ids) await star[p.action === 'star' ? 'add' : 'cancel'](c, { emailId }, a.owner);
			break;
		default:
			requireAccess(false);
	}
	return { count: n };
}
export async function folders(c, a) {
	// Empty or unrelated private labels and folders are not exposed.
	const tags = await rows(
		c,
		`SELECT DISTINCT tag_id tagId,name FROM tag JOIN email_tag USING(tag_id) WHERE user_id=? AND email_id IN (SELECT email_id FROM email WHERE ${scope})`,
		a.owner,
		...bindings(a),
	);
	const folders = await rows(
		c,
		`SELECT folder_id folderId,name FROM folder WHERE user_id=? AND folder_id IN (SELECT folder_id FROM email WHERE ${scope})`,
		a.owner,
		...bindings(a),
	);
	return { tags, folders };
}
export function files(input = []) {
	requireAccess(Array.isArray(input) && input.length <= 10, t('agent.limit'), 400);
	return input.map((item) => {
		const { filename, type, content, contentType } = item ?? {};
		let size;
		try {
			size = typeof content === 'string' && atob(content).length;
		} catch {
			throw new BizError(t('agent.check'), 400);
		}
		requireAccess(
			typeof filename === 'string' &&
				filename.length &&
				filename.length < 256 &&
				!/[\r\n/\\]/.test(filename) &&
				size,
			t('agent.check'),
			400,
		);
		const mime = type || contentType || 'application/octet-stream';
		requireAccess(typeof mime === 'string' && !/[\r\n]/.test(mime));
		return { filename, type: mime, contentType: mime, content, size };
	});
}
export const html = (text) =>
	String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');
function canonical(x) {
	if (Array.isArray(x)) return x.map(canonical);
	if (!x || typeof x !== 'object') return x;
	return Object.fromEntries(
		Object.keys(x)
			.sort()
			.map((k) => [k, canonical(x[k])]),
	);
}
const unknown = () => t('agent.unknown');
function replay(row, fingerprint) {
	requireAccess(row?.fingerprint === fingerprint, t('agent.reused'), 409);
	const result = row.outcome ? JSON.parse(row.outcome) : { error: unknown() };
	if (result.error) throw new BizError(result.error, 409);
	return result;
}
export async function send(c, a, p, mode) {
	const { requestId, accountId = a.sender, ccEmail = [], bccEmail = [] } = p;
	selected([accountId], a.ids);
	requireAccess(typeof requestId === 'string' && /^[\w.:-]{1,128}$/.test(requestId), t('agent.request'), 400);
	const fingerprint = await hash(JSON.stringify(canonical({ mode, p, accountId })));
	const previous = await one(c, 'SELECT fingerprint,outcome FROM agent_send WHERE link=? AND request=?', a.id, requestId);
	if (previous) return replay(previous, fingerprint);
	let { text = '', subject = '', receiveEmail = [] } = p;
	const source = mode === 'send' ? null : await read(c, a, p);
	if (mode === 'reply') {
		requireAccess(source.accountId === accountId && source.type === 0, t('agent.reply'));
		receiveEmail = [source.sendEmail];
		subject = subject || 'Re: ' + source.subject;
	}
	if (mode === 'forward') {
		subject = subject || 'Fwd: ' + source.subject;
		text += '\n\n---------- ' + t('agent.forwardHeader') + ' ----------\n' + source.sendEmail + '\n' + source.subject + '\n' + (source.text || '');
	}
	const attachments = files(p.attachments);
	if (p.attIds?.length) {
		requireAccess(mode === 'forward');
		const ids = mailIds(p.attIds);
		requireAccess(ids.length + attachments.length <= 10, t('agent.limit'), 400);
		for (const attId of ids) attachments.push(...files([await download(c, a, { attId, emailId: p.emailId })]));
	}

	const claim = await one(
		c,
		'INSERT OR IGNORE INTO agent_send(link,request,fingerprint) VALUES(?,?,?) RETURNING request',
		a.id,
		requestId,
		fingerprint,
	);
	let outcome;
	if (!claim) {
		const old = await one(c, 'SELECT fingerprint,outcome FROM agent_send WHERE link=? AND request=?', a.id, requestId);
		return replay(old, fingerprint);
	} else {
		try {
			const live = await current(c, a.digest);
			requireAccess(live.canSend && live.ids.includes(accountId) && (!source || live.ids.includes(source.accountId)));
			c.set('agentDelivery', live.ids);
			const result = await email.send(
				c,
				{
					accountId,
					receiveEmail,
					ccEmail,
					bccEmail,
					text,
					content: html(text),
					subject,
					attachments,
					sendType: mode,
					emailId: source?.emailId,
				},
				a.owner,
			);
			outcome = { emailIds: result.map((e) => e.emailId) };
		} catch (err) {
			const status = Number(err.status ?? err.statusCode);
			const rejected = status >= 400 && status < 500 && status !== 408;
			const message = rejected ? t('agent.rejected') : unknown();
			outcome = {
				error: err instanceof BizError && !/timeout|timed out|fetch failed|network|超时/i.test(err.message) ? err.message : message,
			};
		}
		await run(c, 'UPDATE agent_send SET outcome=? WHERE link=? AND request=?', JSON.stringify(outcome), a.id, requestId);
	}
	if (outcome.error) throw new BizError(outcome.error, 409);
	return outcome;
}
