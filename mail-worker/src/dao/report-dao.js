import { emailConst, isDel } from '../const/entity-const';

const { type, status, unread } = emailConst;

const reportDao = {
	async monthly(c, { start, end, offsets, userId, scope }) {
		const filter = `e.create_time >= ? AND e.create_time < ?
			AND e.status <> ${status.SAVING} AND e.is_del = ${isDel.NORMAL}
			${scope === 'user' ? 'AND e.user_id = ?' : ''}`;
		const args = scope === 'user' ? [start, end, userId] : [start, end];
		const query = (sql, before = []) => c.env.db.prepare(sql).bind(...before, ...args);
		const rows = await c.env.db.batch([
			query(`SELECT coalesce(sum(e.type = ${type.RECEIVE}), 0) AS received,
				coalesce(sum(e.type = ${type.SEND}), 0) AS sent,
				coalesce(sum(e.type = ${type.RECEIVE} AND e.unread = ${unread.UNREAD}), 0) AS unread,
				coalesce(sum(e.type = ${type.RECEIVE} AND e.unread = ${unread.READ}), 0) AS readCount,
				count(*) AS total FROM email e WHERE ${filter}`),
			query(`WITH local_mail AS (
				SELECT datetime(e.create_time, printf('%+d minutes', json_extract(z.value, '$.minutes'))) AS local_time, e.type
				FROM email e JOIN json_each(?) z
					ON e.create_time >= json_extract(z.value, '$.start') AND e.create_time < json_extract(z.value, '$.end')
				WHERE ${filter}
			)
			SELECT date(local_time) AS date, cast(strftime('%H', local_time) AS INTEGER) AS hour,
				sum(type = ${type.RECEIVE}) AS received, sum(type = ${type.SEND}) AS sent, count(*) AS count
			FROM local_mail GROUP BY date, hour`, [JSON.stringify(offsets)]),
			query(`SELECT e.send_email AS email, max(e.name) AS name, count(*) AS count
				FROM email e WHERE ${filter} AND e.type = ${type.RECEIVE} AND coalesce(e.send_email, '') <> ''
				GROUP BY e.send_email COLLATE NOCASE ORDER BY count DESC, email LIMIT 10`),
			query(`WITH addresses AS (
				SELECT e.email_id, CASE r.type WHEN 'object' THEN json_extract(r.value, '$.address') WHEN 'text' THEN r.value END AS address,
					CASE r.type WHEN 'object' THEN json_extract(r.value, '$.name') ELSE e.to_name END AS name
				FROM email e JOIN json_each(CASE WHEN json_valid(e.recipient) THEN
					CASE WHEN json_type(e.recipient) = 'array' AND json_array_length(e.recipient) > 0 THEN e.recipient
						ELSE json_array(e.to_email) END ELSE json_array(e.to_email) END) r
				WHERE ${filter} AND e.type = ${type.SEND}
			)
			SELECT lower(trim(address)) AS email, max(name) AS name, count(DISTINCT email_id) AS count
			FROM addresses WHERE typeof(address) = 'text' AND trim(address) <> ''
			GROUP BY lower(trim(address)) ORDER BY count DESC, email LIMIT 10`),
			query(`SELECT e.status, count(*) AS count FROM email e WHERE ${filter} GROUP BY e.status`),
			query(`SELECT a.email, sum(e.type = ${type.RECEIVE}) AS received, sum(e.type = ${type.SEND}) AS sent
				FROM email e JOIN account a ON e.account_id = a.account_id AND e.user_id = a.user_id
				WHERE ${filter} GROUP BY a.account_id ORDER BY received + sent DESC, a.email`)
		]);
		const [[stats], buckets, topSenders, topRecipients, statuses, accountBreakdown] = rows.map(row => row.results);
		return { stats, buckets, topSenders, topRecipients, statuses, accountBreakdown };
	}
};

export default reportDao;
