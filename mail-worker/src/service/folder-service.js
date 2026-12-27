import { and, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm';
import orm from '../entity/orm';
import folder from '../entity/folder';
import email from '../entity/email';
import account from '../entity/account';
import user from '../entity/user';
import role from '../entity/role';
import { isDel } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { idValues, mailIds, positiveId } from '../utils/mail-ids';
import mailGroupService from './mail-group-service';

const folderService = {
	...mailGroupService(folder, folder.folderId, {
		idKey: 'folderId',
		appearance: 'icon',
		defaultAppearance: '',
		nameRequired: 'folderNameRequired',
		nameExists: 'folderNameExists',
		missing: 'folderNotExist',
		insensitive: true,
		nextSort: (db, userId) => db.select({ next: sql`COALESCE(MAX(${folder.sort}), 0) + 1` })
			.from(folder).where(eq(folder.userId, userId)),
		mayAdd: (c, db, userId) => exists(db.select({ id: user.userId }).from(user)
			.leftJoin(role, eq(role.roleId, user.type))
			.where(and(eq(user.userId, userId), or(
				eq(user.email, c.env.admin ?? ''),
				eq(role.folderCount, 0),
				sql`(SELECT COUNT(*) FROM folder WHERE user_id = ${userId}) < ${role.folderCount}`
			))))
	}),

	async sort(c, { folderId, direction }, userId) {
		const id = positiveId(folderId, 'folderNotExist');
		if (!['up', 'down'].includes(direction)) throw new BizError(t('folderInvalid'), 400);
		const offset = direction === 'up' ? -1 : 1;
		// Rank by both keys so folders sharing a legacy sort value can still move.
		await c.env.db.prepare(`
			WITH positions AS MATERIALIZED (
				SELECT folder_id, ROW_NUMBER() OVER (ORDER BY sort, folder_id) AS position
				FROM folder WHERE user_id = ?
			), pair AS MATERIALIZED (
				SELECT current.position AS first, neighbor.position AS second
				FROM positions current JOIN positions neighbor ON neighbor.position = current.position + ?
				WHERE current.folder_id = ?
			)
			UPDATE folder SET sort = (
				SELECT CASE p.position
					WHEN pair.first THEN pair.second WHEN pair.second THEN pair.first ELSE p.position END
				FROM positions p CROSS JOIN pair WHERE p.folder_id = folder.folder_id
			)
			WHERE user_id = ? AND EXISTS (SELECT 1 FROM pair)
		`).bind(userId, offset, id, userId).run();
	},

	// Adapt maillab/cloud-mail@c2115a4's atomic unfile-and-delete for existing folder icons and IDs.
	async delete(c, { folderId }, userId) {
		const db = orm(c);
		const owner = this.owned(userId, folderId);
		const ownedFolder = db.select({ id: folder.folderId }).from(folder).where(owner);
		const [, deleted] = await db.batch([
			db.update(email).set({ folderId: 0 }).where(and(
				eq(email.userId, userId), eq(email.folderId, positiveId(folderId)), exists(ownedFolder)
			)),
			db.delete(folder).where(owner).returning({ id: folder.folderId })
		]);
		if (!deleted.length) throw new BizError(t('folderNotExist'), 404);
	},

	async move(c, { emailIds, folderId }, userId, { onlyUnfiled = false } = {}) {
		const ids = mailIds(emailIds);
		const unfile = folderId == null || folderId === '' || folderId === 0 || folderId === '0';
		const targetId = unfile ? 0 : positiveId(folderId, 'folderNotExist');
		const db = orm(c);
		const target = unfile ? undefined
			: db.select({ id: folder.folderId }).from(folder).where(this.owned(userId, targetId));
		const owned = and(eq(email.userId, userId), eq(email.isDel, isDel.NORMAL), inArray(email.emailId, idValues(ids)));
		const ownedAccount = db.select({ id: account.accountId }).from(account).where(and(
			eq(account.userId, userId), eq(account.isDel, isDel.NORMAL)
		));
		const eligible = and(owned, inArray(email.accountId, ownedAccount));
		const matching = db.select({ count: sql`count(*)` }).from(email).where(eligible);

		// The destination and every message are checked by the write itself.
		const updated = await db.update(email).set({ folderId: targetId }).where(and(
			eligible,
			sql`${matching} = ${ids.length}`,
			target ? exists(target) : undefined,
			onlyUnfiled ? or(isNull(email.folderId), eq(email.folderId, 0)) : undefined
		)).returning({ emailId: email.emailId }).all();
		if (!updated.length) {
			if (target && !await target.get()) throw new BizError(t('folderNotExist'), 404);
			if (onlyUnfiled) return [];
			throw new BizError(t('emailNotExist'), 404);
		}
		return updated.map(row => row.emailId);
	}
};

export default folderService;
