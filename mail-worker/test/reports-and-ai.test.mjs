import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './fixture.mjs';
import { readEventData } from '../../shared/sse.mjs';

test('monthly report uses the selected time zone for every total and keeps cache scopes separate', async t => {
	const { init, request, session, sqlite } = fixture(t);
	await init();
	sqlite.exec(`
		INSERT INTO user (user_id, email, password, salt) VALUES (1, 'one@example.test', '', ''), (2, 'two@example.test', '', '');
		INSERT INTO account (account_id, user_id, email) VALUES (1, 1, 'one@example.test'), (2, 2, 'two@example.test');
		INSERT INTO email (email_id, user_id, account_id, type, create_time, recipient) VALUES
			(1, 1, 1, 0, '2025-03-01 00:30:00', '[]'),
			(2, 1, 1, 0, '2025-03-09 06:30:00', '[]'),
			(3, 1, 1, 0, '2025-03-09 07:30:00', '[]'),
			(4, 1, 1, 1, '2025-04-01 03:30:00', '[{"address":"reply@example.test"},{"address":"Reply@example.test"}]'),
			(5, 2, 2, 0, '2025-03-09 07:30:00', '[]');
	`);
	const authorization = await session(1, 'one@example.test');
	const two = await session(2, 'two@example.test');
	const url = '/report/data?year=2025&month=3';
	const utc = await request(url + '&timeZone=UTC', { authorization });
	assert.equal(utc.data.stats.sent, 0);
	const local = await request(url + '&timeZone=America%2FNew_York', { authorization });
	assert.equal(local.code, 200, local.message);
	assert.equal(local.data.stats.received, 2);
	assert.equal(local.data.stats.sent, 1);
	assert.equal(local.data.dayTrend[30].sent, 1);
	assert.equal(local.data.hourlyHeatmap[1].count, 1);
	assert.equal(local.data.hourlyHeatmap[2].count, 0);
	assert.equal(local.data.hourlyHeatmap[3].count, 1);
	assert.equal(local.data.topRecipients[0].count, 1);
	assert.equal(local.data.accountBreakdown[0].email, 'one@example.test');
	assert.equal((await request(url + '&timeZone=America%2FNew_York', { authorization: two })).data.stats.total, 1);
	assert.equal((await request(url + '&scope=admin', { authorization })).code, 403);
	assert.equal((await request(url + '&timeZone=Invalid%2FZone', { authorization })).code, 400);
	assert.equal((await request('/report/data?year=2025&month=13', { authorization })).code, 400);
});

function chunks(...sizes) {
	const bytes = new TextEncoder().encode('data: {"response":"邮"}\r\n\r\ndata: {"response":"件"}\n\ndata: [DONE]');
	return new ReadableStream({
		start(controller) {
			let index = 0;
			for (const size of sizes) {
				controller.enqueue(bytes.slice(index, index + size));
				index += size;
			}
			controller.enqueue(bytes.slice(index));
			controller.close();
		}
	});
}

test('AI forwards complete events with UTF-8 across chunks and returns stream errors explicitly', async t => {
	const { env, init, request, session, sqlite } = fixture(t);
	await init();
	sqlite.exec(`INSERT INTO user (user_id, email, password, salt) VALUES (1, 'one@example.test', '', '');
		INSERT INTO role_perm (role_id, perm_id) SELECT 1, perm_id FROM perm WHERE perm_key = 'ai:use';`);
	const authorization = await session(1, 'one@example.test');
	let systemPrompt;
	env.ai = { async run(_model, { messages }) {
		systemPrompt = messages[0].content;
		return chunks(21, 1, 4, 2);
	} };
	const post = body => request('/ai/chat', { authorization, method: 'POST', body });
	const response = await post({ action: 'generate', prompt: 'A short message' });
	assert.match(response.headers.get('content-type'), /^text\/event-stream/);
	const events = [];
	for await (const data of readEventData(response.body)) events.push(data);
	assert.deepEqual(events, ['{"content":"邮"}', '{"content":"件"}', '[DONE]']);
	assert.match(systemPrompt, /email-friendly Markdown/);
	const report = await post({ action: 'report', content: 'Fixture statistics' });
	await report.text();
	assert.doesNotMatch(systemPrompt, /email-friendly Markdown/);
	assert.equal((await post({ action: 'generate', prompt: '' })).code, 400);
	env.ai = { async run() { throw new Error('private upstream data'); } };
	const failed = await post({ action: 'reply', content: 'Reply context' });
	const raw = await failed.text();
	assert.match(raw, /"error":/);
	assert.doesNotMatch(raw, /private upstream data|\[DONE]/);
	env.ai = { async run() { return new Response('data: {"response":"unfinished"}\n\n').body; } };
	const interrupted = await post({ action: 'reply', content: 'Reply context' });
	const partial = await interrupted.text();
	assert.match(partial, /unfinished/);
	assert.match(partial, /"error":/);
	assert.doesNotMatch(partial, /\[DONE]/);
});
