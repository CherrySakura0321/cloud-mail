import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';

const mailSendDaily = sqliteTable('mail_send_daily', {
	day: text('day').primaryKey(),
	total: integer('total').default(0).notNull()
});

export default mailSendDaily;
