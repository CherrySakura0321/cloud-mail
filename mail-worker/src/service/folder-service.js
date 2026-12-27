import { and, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm';
import orm from '../entity/orm';
import folder from '../entity/folder';
import email from '../entity/email';
import account from '../entity/account';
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
		missing: 'folderNotExist'
	}),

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
			if (onlyUnfiled) return;
			throw new BizError(t('emailNotExist'), 404);
		}
	}
};

export default folderService;
