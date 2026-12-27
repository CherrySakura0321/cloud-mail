import { and, asc, eq, notExists, or, sql } from 'drizzle-orm';
import orm from '../entity/orm';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import { positiveId } from '../utils/mail-ids';

export default function mailGroupService(table, id, { idKey, appearance, defaultAppearance, nameRequired, nameExists, missing }) {
	function byName(db, userId, name) {
		return db.select().from(table).where(and(eq(table.userId, userId), eq(table.name, name)))
			.orderBy(asc(id)).limit(1);
	}

	function nameValue(value) {
		const name = typeof value === 'string' ? value.trim() : '';
		if (!name) throw new BizError(t(nameRequired), 400);
		if ([...name].length > 50) throw new BizError(t('mailGroupNameTooLong'), 400);
		return name;
	}

	function appearanceValue(value) {
		if (value == null || value === '') return defaultAppearance;
		if (typeof value !== 'string' || value.length > 100) {
			throw new BizError(t('invalidMailSelection'), 400);
		}
		return value;
	}

	function insert(db, userId, name, value) {
		return db.insert(table).select(sql`
			SELECT NULL, ${userId}, ${name}, ${value}, 0, CURRENT_TIMESTAMP
			WHERE ${notExists(byName(db, userId, name))}
		`).onConflictDoNothing().returning().get();
	}

	return {
		list(c, userId) {
			return orm(c).select().from(table).where(eq(table.userId, userId))
				.orderBy(asc(table.sort), asc(id)).all();
		},

		owned(userId, value) {
			return and(eq(table.userId, userId), eq(id, positiveId(value, missing)));
		},

		async add(c, params, userId) {
			const row = await insert(orm(c), userId, nameValue(params.name), appearanceValue(params[appearance]));
			if (!row) throw new BizError(t(nameExists), 409);
			return row;
		},

		async update(c, params, userId) {
			const db = orm(c);
			const owner = this.owned(userId, params[idKey]);
			const values = {};
			if (params.name !== undefined) values.name = nameValue(params.name);
			if (params[appearance] !== undefined) values[appearance] = appearanceValue(params[appearance]);
			if (params.sort !== undefined) {
				if (!Number.isSafeInteger(params.sort)) throw new BizError(t('invalidMailSelection'), 400);
				values.sort = params.sort;
			}

			if (Object.keys(values).length) {
				const nameAvailable = values.name === undefined ? undefined
					: or(eq(table.name, values.name), notExists(byName(db, userId, values.name)));
				const updated = await db.update(table).set(values).where(and(owner, nameAvailable)).returning({ id }).get();
				if (updated) return;
			}
			const existing = await db.select({ id }).from(table).where(owner).get();
			if (!existing) throw new BizError(t(missing), 404);
			if (Object.keys(values).length) throw new BizError(t(nameExists), 409);
		},

		async getOrCreateByName(c, userId, value, decoration) {
			const name = nameValue(value);
			const db = orm(c);
			return await insert(db, userId, name, appearanceValue(decoration)) ?? await byName(db, userId, name).get();
		}
	};
}
