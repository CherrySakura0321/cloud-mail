import dayjs from 'dayjs';
import { toUtc } from './date-uitil';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

const sqlDate = 'YYYY-MM-DD HH:mm:ss';

export function reportTimeZone(value = 'UTC') {
	try {
		return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
	} catch {
		throw new BizError(t('invalidReportTimeZone'), 400);
	}
}

function utcStart(date, timeZone) {
	return dayjs.tz(date + ' 00:00:00', timeZone).utc();
}

export function monthWindow(year, month, timeZone) {
	const first = `${year}-${String(month).padStart(2, '0')}-01`;
	const local = dayjs.utc(first);
	const days = Array.from({ length: local.daysInMonth() }, (_, index) => local.add(index, 'day').format('YYYY-MM-DD'));
	const start = utcStart(first, timeZone);
	const end = utcStart(local.add(1, 'month').format('YYYY-MM-DD'), timeZone);
	const offsetAt = timestamp => dayjs.utc(timestamp).tz(timeZone).utcOffset();
	const intervals = [];
	let segment = start.valueOf();
	let minutes = offsetAt(segment);
	const step = 6 * 3600000;
	// Sample UTC time and locate any offset transition before grouping in SQLite.
	for (let sample = segment + step; sample < end.valueOf() + step; sample += step) {
		const next = Math.min(sample, end.valueOf() - 1000);
		const offset = offsetAt(next);
		if (offset === minutes) continue;
		let left = Math.max(segment, sample - step) / 1000;
		let right = next / 1000;
		while (right - left > 1) {
			const middle = Math.floor((left + right) / 2);
			if (offsetAt(middle * 1000) === minutes) left = middle;
			else right = middle;
		}
		const change = right * 1000;
		intervals.push({ start: dayjs.utc(segment).format(sqlDate), end: dayjs.utc(change).format(sqlDate), minutes });
		segment = change;
		minutes = offset;
	}
	intervals.push({ start: dayjs.utc(segment).format(sqlDate), end: end.format(sqlDate), minutes });
	return { start: start.format(sqlDate), end: end.format(sqlDate), offsets: intervals, days };
}

export function previousDays(timeZone, now = toUtc()) {
	const today = dayjs.utc(now.tz(timeZone).format('YYYY-MM-DD'));
	return Array.from({ length: 15 }, (_, index) => {
		const local = today.subtract(15 - index, 'day');
		const date = local.format('YYYY-MM-DD');
		return {
			date,
			start: utcStart(date, timeZone).format(sqlDate),
			end: utcStart(local.add(1, 'day').format('YYYY-MM-DD'), timeZone).format(sqlDate)
		};
	});
}
