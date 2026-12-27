import { sql } from 'drizzle-orm';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

export function positiveId(value, errorKey = 'invalidMailSelection') {
	const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
	if (!Number.isSafeInteger(id) || id <= 0) {
		throw new BizError(t(errorKey), 400);
	}
	return id;
}

export function mailIds(value, { allowEmpty = false, limit = 100 } = {}) {
	const ids = typeof value === 'string' ? value.split(',') : value;
	if (!Array.isArray(ids) || (!allowEmpty && !ids.length) || ids.length > limit) {
		throw new BizError(t('invalidMailSelection'), 400);
	}
	return [...new Set(ids.map(id => positiveId(id)))];
}

// D1 permits 100 bind parameters per statement. Bind an ID list as one JSON value.
export function idValues(ids) {
	return sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;
}
