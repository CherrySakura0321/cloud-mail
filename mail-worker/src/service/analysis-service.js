import analysisDao from '../dao/analysis-dao';
import orm from '../entity/orm';
import email from '../entity/email';
import mailSendDaily from '../entity/mail-send-daily';
import { desc, count, eq, and, ne, isNotNull } from 'drizzle-orm';
import { emailConst } from '../const/entity-const';
import kvConst from '../const/kv-const';
import { toUtc } from '../utils/date-uitil';
import { previousDays, reportTimeZone } from '../utils/report-calendar';

const cachePrefix = kvConst.ANALYSIS_ECHARTS + 'v2:';

const analysisService = {
	async echarts(c, params) {
		const zone = reportTimeZone(params.timeZone);
		if (!this.analysisCacheEnabled(c)) return this.queryEcharts(c, zone);
		const key = cachePrefix + encodeURIComponent(zone);
		const data = await c.env.kv.get(key, { type: 'json' });
		return data ?? await this.refreshEchartsCacheByKey(c, key, zone);
	},

	async refreshEchartsCacheByKey(c, key, zone) {
		const data = await this.queryEcharts(c, zone);
		await c.env.kv.put(key, JSON.stringify(data), { expirationTtl: 7200 });
		return data;
	},

	async refreshEchartsCache(c) {
		if (!this.analysisCacheEnabled(c)) return;
		const { keys } = await c.env.kv.list({ prefix: cachePrefix, limit: 25 });
		for (const { name } of keys) {
			const zone = decodeURIComponent(name.slice(cachePrefix.length));
			await this.refreshEchartsCacheByKey(c, name, zone);
		}
	},

	async queryEcharts(c, timeZone) {
		const now = toUtc();
		const day = now.format('YYYY-MM-DD');
		const [numberCount, nameRatio, days, oldSendCount, recordedSends] = await Promise.all([
			analysisDao.numberCount(c),
			orm(c).select({ name: email.name, total: count() }).from(email).where(and(
				eq(email.type, emailConst.type.RECEIVE), ne(email.status, emailConst.status.SAVING),
				isNotNull(email.name), ne(email.name, 'noreply'), ne(email.name, '')
			)).groupBy(email.name).orderBy(desc(count())).limit(6).all(),
			analysisDao.dayCounts(c, previousDays(timeZone, now)),
			c.env.kv.get(kvConst.SEND_DAY_COUNT + day),
			orm(c).select({ total: mailSendDaily.total }).from(mailSendDaily)
				.where(eq(mailSendDaily.day, day)).get()
		]);

		return {
			numberCount,
			userDayCount: days.map(row => ({ date: row.date, total: row.users })),
			receiveRatio: { nameRatio },
			emailDayCount: {
				receiveDayCount: days.map(row => ({ date: row.date, total: row.received })),
				sendDayCount: days.map(row => ({ date: row.date, total: row.sent }))
			},
			daySendTotal: (Number(oldSendCount) || 0) + (recordedSends?.total ?? 0)
		};
	},

	analysisCacheEnabled(c) {
		return c.env.analysis_cache === true || c.env.analysis_cache === 'true';
	}
};

export default analysisService;
