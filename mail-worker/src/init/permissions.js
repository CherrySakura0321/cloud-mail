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

export async function seedFolderPermissions(db) {
	// Preserve access for fork roles. Existing upstream grants are authoritative.
	await db.batch([
		db.prepare(`INSERT OR IGNORE INTO schema_migration (name) SELECT 'folder-permission-seed'
			WHERE NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = 'folder:add')
				AND NOT EXISTS (SELECT 1 FROM schema_migration WHERE name = 'folder-permission-v1')`),
		db.prepare(`UPDATE role SET folder_count = 0
			WHERE EXISTS (SELECT 1 FROM perm WHERE perm_key = 'ai:use')
				AND EXISTS (SELECT 1 FROM schema_migration WHERE name = 'folder-permission-seed')`),
		db.prepare(`INSERT INTO perm (name, perm_key, pid, type, sort)
			SELECT '文件夹', NULL, 0, 0, 1.1
			WHERE NOT EXISTS (SELECT 1 FROM perm WHERE name = '文件夹' AND pid = 0)`),
		db.prepare(`INSERT INTO perm (name, perm_key, pid, type, sort)
			SELECT '文件夹添加', 'folder:add', min(perm_id), 2, 0
			FROM perm WHERE name = '文件夹' AND pid = 0
			HAVING NOT EXISTS (SELECT 1 FROM perm WHERE perm_key = 'folder:add')`),
		db.prepare(`INSERT INTO role_perm (role_id, perm_id)
			SELECT role_id, (SELECT min(perm_id) FROM perm WHERE perm_key = 'folder:add') FROM role
			WHERE (is_default = 1 OR EXISTS (SELECT 1 FROM perm WHERE perm_key = 'ai:use'))
				AND EXISTS (SELECT 1 FROM schema_migration WHERE name = 'folder-permission-seed')`),
		db.prepare("DELETE FROM schema_migration WHERE name = 'folder-permission-seed'"),
		db.prepare("INSERT OR IGNORE INTO schema_migration (name) VALUES ('folder-permission-v1')")
	]);
}
