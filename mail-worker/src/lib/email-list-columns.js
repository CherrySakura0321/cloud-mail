import { getTableColumns } from 'drizzle-orm';
import email from '../entity/email';

export const EMAIL_LIST_TEXT_LEN = 300;
export const emailListColumns = getTableColumns(email);

// 列表和增量补拉只取邮件头和已保存的摘要，正文和附件由详情接口加载。
export const emailBriefColumns = {
	emailId: email.emailId,
	accountId: email.accountId,
	sendEmail: email.sendEmail,
	senderEmail: email.senderEmail,
	name: email.name,
	subject: email.subject,
	summary: email.summary,
	code: email.code,
	recipient: email.recipient,
	cc: email.cc,
	toEmail: email.toEmail,
	type: email.type,
	status: email.status,
	message: email.message,
	unread: email.unread,
	createTime: email.createTime,
	trashTime: email.trashTime,
	isDel: email.isDel,
	folderId: email.folderId,
};
