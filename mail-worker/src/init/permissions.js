const aiGroup = 'AI 助手';
const aiPermissions = [
	['AI 使用', 'ai:use'],
	['AI 分类', 'ai:classify'],
	['AI 自动分类', 'ai:auto-classify'],
	['AI 标签', 'ai:tag'],
	['AI 自动标签', 'ai:auto-tag']
];

export async function seedAiPermissions(db) {
	const statements = aiPermissions.map(([name, key], sort) => db.prepare(`
		INSERT INTO perm (name, perm_key, pid, type, sort)
		SELECT ?, ?, (SELECT min(perm_id) FROM perm WHERE name = ? AND pid = 0), 2, ?
		WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = ?)
	`).bind(name, key, aiGroup, sort, key));

	await db.batch([
		db.prepare(`
			INSERT INTO perm (name, perm_key, pid, type, sort)
			SELECT ?, NULL, 0, 1, 7
			WHERE NOT EXISTS (SELECT 1 FROM perm WHERE name = ? AND pid = 0)
		`).bind(aiGroup, aiGroup),
		...statements
	]);
}
