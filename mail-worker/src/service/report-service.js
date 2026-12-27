import reportDao from '../dao/report-dao';
import kvConst from '../const/kv-const';
import { monthWindow, reportTimeZone } from '../utils/report-calendar';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

const statusNames = {
	0: 'received', 1: 'sent', 2: 'delivered', 3: 'bounced',
	4: 'complained', 5: 'delayed', 7: 'noRecipient', 8: 'failed'
};

function reportParams({ year, month, timeZone, scope = 'user' }, userId) {
	year = Number(year);
	month = Number(month);
	if (!Number.isInteger(year) || year < 1970 || year > 9998 || !Number.isInteger(month) || month < 1 || month > 12 ||
		!['user', 'admin'].includes(scope)) {
		throw new BizError(t('invalidReportPeriod'), 400);
	}
	return { year, month, timeZone: reportTimeZone(timeZone), scope, userId };
}

const reportService = {
	params: reportParams,

	async getReport(c, params, { refresh = false } = {}) {
		const { year, month, timeZone, scope, userId } = params;
		const cacheKey = `${kvConst.REPORT_CACHE}v2:${scope}:${scope === 'admin' ? 'all' : userId}:${year}-${month}:${encodeURIComponent(timeZone)}`;
		if (!refresh) {
			const cached = await c.env.kv.get(cacheKey, { type: 'json' });
			if (cached) return cached;
		}
		const window = monthWindow(year, month, timeZone);
		const { stats, buckets, topSenders, topRecipients, statuses, accountBreakdown } = await reportDao.monthly(c, {
			...window, scope, userId
		});
		const dayTrend = window.days.map(date => ({ date, received: 0, sent: 0 }));
		const byDate = new Map(dayTrend.map(day => [day.date, day]));
		const hourlyHeatmap = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
		for (const bucket of buckets) {
			const day = byDate.get(bucket.date);
			if (day) {
				day.received += bucket.received;
				day.sent += bucket.sent;
				hourlyHeatmap[bucket.hour].count += bucket.count;
			}
		}
		const data = {
			period: { year, month, daysInMonth: dayTrend.length, type: 'monthly' },
			stats, dayTrend, topSenders, topRecipients, hourlyHeatmap, accountBreakdown,
			statusBreakdown: Object.fromEntries(statuses.map(row => [statusNames[row.status] ?? `status_${row.status}`, row.count]))
		};
		await c.env.kv.put(cacheKey, JSON.stringify(data), { expirationTtl: 3600 });
		return data;
	}
};

export default reportService;
