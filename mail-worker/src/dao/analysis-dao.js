const analysisDao = {
	// 统计口径与管理员「全部邮件」一致：正常数包含回收站（2），已删除数只计逻辑删除（1）。
	async numberCount(c) {
		const { results } = await c.env.db.prepare(`
            SELECT
				COALESCE(e.receiveTotal, 0) AS receiveTotal,
				COALESCE(e.sendTotal, 0) AS sendTotal,
				COALESCE(e.delReceiveTotal, 0) AS delReceiveTotal,
				COALESCE(e.delSendTotal, 0) AS delSendTotal,
				COALESCE(e.normalReceiveTotal, 0) AS normalReceiveTotal,
				COALESCE(e.normalSendTotal, 0) AS normalSendTotal,
				COALESCE(u.userTotal, 0) AS userTotal,
				COALESCE(u.normalUserTotal, 0) AS normalUserTotal,
				COALESCE(u.delUserTotal, 0) AS delUserTotal,
				COALESCE(a.accountTotal, 0) AS accountTotal,
				COALESCE(a.normalAccountTotal, 0) AS normalAccountTotal,
				COALESCE(a.delAccountTotal, 0) AS delAccountTotal
            FROM
                (
                    SELECT
                        SUM(CASE WHEN type = 0 THEN 1 ELSE 0 END) AS receiveTotal,
                        SUM(CASE WHEN type = 1 THEN 1 ELSE 0 END) AS sendTotal,
                        SUM(CASE WHEN type = 0 AND is_del = 1 THEN 1 ELSE 0 END) AS delReceiveTotal,
                        SUM(CASE WHEN type = 1 AND is_del = 1 THEN 1 ELSE 0 END) AS delSendTotal,
                        SUM(CASE WHEN type = 0 AND is_del IN (0, 2) THEN 1 ELSE 0 END) AS normalReceiveTotal,
                        SUM(CASE WHEN type = 1 AND is_del IN (0, 2) THEN 1 ELSE 0 END) AS normalSendTotal
                    FROM
                        email
                ) e
            CROSS JOIN (
                SELECT
                    COUNT(*) AS userTotal,
                    SUM(CASE WHEN is_del = 1 THEN 1 ELSE 0 END) AS delUserTotal,
                    SUM(CASE WHEN is_del = 0 THEN 1 ELSE 0 END) AS normalUserTotal
                FROM
                    user
            ) u
            CROSS JOIN (
                SELECT
                    COUNT(*) AS accountTotal,
                    SUM(CASE WHEN is_del = 1 THEN 1 ELSE 0 END) AS delAccountTotal,
                    SUM(CASE WHEN is_del = 0 THEN 1 ELSE 0 END) AS normalAccountTotal
                FROM
                    account
            ) a
        `).all();
		return results[0];
	},

	async dayCounts(c, days) {
		const { results } = await c.env.db.prepare(`WITH days AS (
			SELECT json_extract(value, '$.date') AS date,
				json_extract(value, '$.start') AS starts_at,
				json_extract(value, '$.end') AS ends_at
			FROM json_each(?)
		)
		SELECT d.date,
			(SELECT count(*) FROM user u WHERE u.create_time >= d.starts_at AND u.create_time < d.ends_at) AS users,
			(SELECT count(*) FROM email e WHERE e.type = 0 AND e.status <> 6 AND e.create_time >= d.starts_at AND e.create_time < d.ends_at) AS received,
			(SELECT count(*) FROM email e WHERE e.type = 1 AND e.status <> 6 AND e.create_time >= d.starts_at AND e.create_time < d.ends_at) AS sent
		FROM days d ORDER BY d.date`).bind(JSON.stringify(days)).all();
		return results;
	}
};

export default analysisDao;
