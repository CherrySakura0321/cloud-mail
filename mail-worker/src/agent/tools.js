import { t } from '../i18n/i18n';
import * as mail from './mail';
import { draft } from './draft';
import { requireAccess } from './access';
import users from '../service/user-service';
import accounts from '../service/account-service';
import roles from '../service/role-service';
import perms from '../service/perm-service';
import keys from '../service/reg-key-service';
import stats from '../service/analysis-service';
import settings from '../service/setting-service';
import email from '../service/email-service';
import { mailIds } from '../utils/mail-ids';

const id = { type: 'integer' },
	str = { type: 'string' },
	bool = { type: 'boolean' },
	ids = { type: 'array', items: id },
	strings = { type: 'array', items: str };
const object = { type: 'object' };
const message = {
	accountId: id,
	subject: str,
	receiveEmail: strings,
	ccEmail: strings,
	bccEmail: strings,
	text: str,
	attachments: {
		type: 'array',
		items: {
			type: 'object',
			properties: { filename: str, type: str, content: { type: 'string', description: 'Base64' } },
			required: ['filename', 'content'],
		},
	},
};
const query = () => ({
	accountId: id,
	query: str,
	offset: id,
	folderId: id,
	tagId: id,
	starred: bool,
	unread: { ...id, description: t('agent.unread') },
	type: { ...id, description: t('agent.type') },
	state: { ...id, description: t('agent.state') },
});
const choice = (values) => ({ type: 'string', enum: values });
function redact(value) {
	if (Array.isArray(value)) return value.map(redact);
	if (!value || typeof value !== 'object') return value;
	return Object.fromEntries(
		Object.entries(value).map(([k, v]) => [
			k,
			/password|salt|secret|token|key$|sessionVersion|webhookUrl|aiApiUrl|endpoint|clientId/i.test(k) && k !== 'permKey'
				? !!(typeof v === 'object' && v ? Object.keys(v).length : v)
				: redact(v),
		]),
	);
}
async function set(c, p) {
	const existing = await settings.query(c);
	for (const [dest, secret] of [
		['aiApiUrl', 'aiApiKey'],
		['webhookUrl', 'webhookSecret'],
		['endpoint', 's3SecretKey'],
		['tgChatId', 'tgBotToken'],
	]) {
		if (dest in p && p[dest] !== existing[dest] && existing[secret])
			requireAccess(typeof p[secret] === 'string' && p[secret] !== '******', t('agent.newSecret'));
	}
	await settings.set(c, p);
}
async function purge(c, p) {
	requireAccess(
		['sendName', 'sendEmail', 'toEmail', 'subject'].some((k) => typeof p[k] === 'string' && p[k].trim()) || (p.startTime && p.endTime),
		t('agent.conditions'),
		400,
	);
	await email.batchDelete(c, p);
}
const management = () => ({
	users: [users, 'list', 'num, size, email, status'],
	create_user: [users, 'add', 'email, password, type'],
	delete_users: [users, 'physicsDelete', t('agent.delete_users')],
	reset_password: [users, 'setPwd', 'userId, password'],
	user_status: [users, 'setStatus', t('agent.user_status')],
	user_role: [users, 'setType', 'userId, type'],
	restore_user: [users, 'restore', 'userId, type'],
	reset_quota: [users, 'resetSendCount', 'userId'],
	addresses: [accounts, 'allAccount', 'userId, num, size'],
	delete_address: [accounts, 'physicsDelete', 'accountId'],
	roles: [roles, 'roleList'],
	permissions: [perms, 'tree'],
	create_role: [roles, 'add', 'name, permIds, banEmail, availDomain, sendType, sendCount, accountCount, folderCount'],
	update_role: [roles, 'setRole', t('agent.update_role')],
	delete_role: [roles, 'delete', 'roleId'],
	default_role: [roles, 'setDefault', 'roleId'],
	registration_keys: [keys, 'list', 'code'],
	create_key: [keys, 'add', 'code, roleId, count, expireTime'],
	delete_keys: [keys, 'delete', t('agent.delete_keys')],
	key_history: [keys, 'history', 'regKeyId'],
	clear_expired_keys: [keys, 'clearNotUse'],
	statistics: [stats, 'echarts', 'timeZone'],
	settings: [settings, 'query'],
	update_settings: [{ set }, 'set', t('agent.update_settings')],
	set_background: [settings, 'setBackground', 'background'],
	delete_background: [settings, 'deleteBackground'],
	blacklist: [settings, 'setBlacklist', 'blackSubject, blackContent, blackFrom'],
	delete_messages: [email, 'physicsDelete', t('agent.delete_messages')],
	purge: [{ purge }, 'purge', t('agent.purge')],
});
export function catalog(c, a) {
	const tools = new Map();
	const add = (name, description, properties, required, call) =>
		tools.set(name, {
			info: { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } },
			call,
		});
	add('mailboxes', t('agent.mailboxes'), {}, [], () => ({ accounts: a.list, sender: a.sender }));
	add('mail_folders', t('agent.folders'), {}, [], () => mail.folders(c, a));
	for (const site of a.site ? [false, true] : [false]) {
		const prefix = site ? 'site_' : 'mail_',
			area = site ? t('agent.site') : t('agent.personal');
		add(prefix + 'search', t('agent.search', { area }), query(), [], (p) => mail.search(c, a, p, site));
		add(prefix + 'read', t('agent.read', { area }), { emailId: id }, ['emailId'], (p) =>
			mail.read(c, a, p, site),
		);
		add(prefix + 'attachment', t('agent.download', { area }), { emailId: id, attId: id }, ['emailId', 'attId'], (p) =>
			mail.download(c, a, p, site),
		);
	}
	add('mail_changes', t('agent.changes'), { ack: str }, [], (p) => mail.changes(c, a, p));
	if (!a.readonly) {
		const actions = ['read', 'unread', 'star', 'unstar', 'tags', 'move', 'restore', ...(a.canDelete ? ['trash'] : [])];
		add(
			'mail_organize',
			t('agent.organize'),
			{ emailIds: ids, action: choice(actions), folderId: id, tagIds: ids },
			['emailIds', 'action'],
			(p) => mail.organize(c, a, p),
		);
		if (a.canSend)
			for (const mode of ['send', 'reply', 'forward']) {
				add(
					'mail_' + mode,
					{ send: t('agent.send'), reply: t('agent.replyAction'), forward: t('agent.forward') }[mode] +
						t('agent.retry'),
					{ ...message, requestId: str, ...(mode === 'send' ? {} : { emailId: id }), ...(mode === 'forward' ? { attIds: ids } : {}) },
					['requestId', ...(mode === 'send' ? [] : ['emailId']), ...(mode === 'reply' ? [] : ['receiveEmail'])],
					(p) => mail.send(c, a, p, mode),
				);
			}
		for (const action of ['list', 'read', 'save', 'delete'])
			add(
				'draft_' + action,
				t('agent.draft_' + action),
				{ id: str, revision: id, offset: id, ...(action === 'save' ? message : {}) },
				action === 'read' ? ['id'] : action === 'delete' ? ['id', 'revision'] : [],
				(p) => draft(c, a, p, action),
			);
	}
	if (a.site)
		for (const [name, [service, method, hint]] of Object.entries(management())) {
			add(
				'admin_' + name,
				t('agent.direct', { name }) + (hint ? t('agent.params') + hint : ''),
				{ data: object },
				[],
				async ({ data = {} }) => {
					if (name === 'reset_password') requireAccess(Number(data.userId) !== a.owner);
					if (name === 'delete_messages') data.emailIds = mailIds(data.emailIds);
					const result = await service[method](c, data, a.owner);
					return redact(result ?? { ok: true });
				},
			);
		}
	return tools;
}
export function validate(info, p) {
	const { required, properties } = info.inputSchema;
	requireAccess(
		p &&
			typeof p === 'object' &&
			!Array.isArray(p) &&
			required.every((k) => Object.hasOwn(p, k)) &&
			Object.entries(p).every(([key, v]) => {
				if (!Object.hasOwn(properties, key)) return false;
				const { type, enum: values } = properties[key];
				if (values && !values.includes(v)) return false;
				return type === 'array'
					? Array.isArray(v)
					: type === 'integer'
						? Number.isSafeInteger(v)
						: typeof v === type && v !== null && !Array.isArray(v);
			}),
		t('agent.invalid'),
		400,
	);
}
