/**
 * SQLite schema, migrations and preset category seed.
 *
 * Uses the built-in `node:sqlite` DatabaseSync (Node 24). A single shared
 * connection is owned by the app; every multi-row mutation uses a transaction.
 */
import { DatabaseSync } from 'node:sqlite'
import { isoAt, parseJson } from './util.js'

export const SCHEMA_VERSION = 1

const MIGRATION_1 = `
CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES folders(id) ON DELETE RESTRICT,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES categories(id) ON DELETE RESTRICT,
  sort INTEGER NOT NULL DEFAULT 0,
  preset INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  original_name TEXT NOT NULL,
  ext TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL UNIQUE,
  folder_id TEXT REFERENCES folders(id) ON DELETE RESTRICT,
  source_kind TEXT NOT NULL DEFAULT 'import',
  source_label TEXT NOT NULL DEFAULT '',
  source_note TEXT NOT NULL DEFAULT '',
  file_created_at TEXT,
  imported_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  trashed_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  content_status TEXT NOT NULL DEFAULT 'pending',
  content_error TEXT,
  current_file_id TEXT
);

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL DEFAULT 1,
  blob_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE doc_categories (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  origin TEXT NOT NULL DEFAULT 'user',
  confirmed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  ord INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (document_id, category_id)
);

CREATE TABLE doc_tags (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  origin TEXT NOT NULL DEFAULT 'user',
  confirmed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  ord INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (document_id, tag_id)
);

CREATE TABLE document_keywords (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  keyword_norm TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'user',
  confirmed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (document_id, keyword_norm)
);

CREATE TABLE document_revisions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  action TEXT NOT NULL,
  changed_fields_json TEXT NOT NULL DEFAULT '[]',
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  actor TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'owner',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  detail_json TEXT
);

CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  original_name TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER,
  sha256 TEXT,
  source_kind TEXT NOT NULL DEFAULT 'import',
  source_label TEXT NOT NULL DEFAULT '',
  source_note TEXT NOT NULL DEFAULT '',
  folder_id TEXT,
  file_created_at TEXT,
  result TEXT NOT NULL,
  error_code TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE search_chunks USING fts5(
  doc_id UNINDEXED,
  chunk_no UNINDEXED,
  line_start UNINDEXED,
  line_end UNINDEXED,
  text,
  tokenize='trigram'
);

CREATE UNIQUE INDEX idx_folders_sibling_name ON folders(COALESCE(parent_id, ''), lower(name));
CREATE INDEX idx_folders_parent ON folders(parent_id);
CREATE UNIQUE INDEX idx_categories_sibling_name ON categories(COALESCE(parent_id, ''), lower(name));
CREATE INDEX idx_categories_parent ON categories(parent_id);
CREATE INDEX idx_documents_trashed ON documents(trashed_at);
CREATE INDEX idx_documents_folder ON documents(folder_id);
CREATE INDEX idx_documents_imported ON documents(imported_at);
CREATE INDEX idx_documents_updated ON documents(updated_at);
CREATE INDEX idx_documents_status ON documents(content_status);
CREATE INDEX idx_files_document ON files(document_id);
CREATE INDEX idx_files_sha ON files(sha256);
CREATE INDEX idx_doc_categories_category ON doc_categories(category_id);
CREATE INDEX idx_doc_tags_tag ON doc_tags(tag_id);
CREATE INDEX idx_doc_keywords_document ON document_keywords(document_id);
CREATE INDEX idx_revisions_document ON document_revisions(document_id, revision);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);
CREATE INDEX idx_audit_at ON audit_log(at);
CREATE INDEX idx_imports_created ON imports(created_at);
CREATE INDEX idx_imports_sha ON imports(sha256);
CREATE INDEX idx_imports_doc ON imports(document_id);
`

export const MIGRATIONS = [{ version: 1, sql: MIGRATION_1 }]

/** Preset category tree; stable ids, seeded once on a fresh database. */
export const PRESET_CATEGORIES = [
  { id: 'cat:investment', name: '投资与金融', parentId: null, sort: 0 },
  { id: 'cat:investment:stocks', name: '股票投资', parentId: 'cat:investment', sort: 0 },
  { id: 'cat:investment:etf', name: 'ETF', parentId: 'cat:investment', sort: 1 },
  { id: 'cat:investment:financial-analysis', name: '财务分析', parentId: 'cat:investment', sort: 2 },
  { id: 'cat:investment:macro', name: '宏观经济', parentId: 'cat:investment', sort: 3 },
  { id: 'cat:investment:asset-allocation', name: '资产配置', parentId: 'cat:investment', sort: 4 },
  { id: 'cat:work', name: '工作与职业', parentId: null, sort: 1 },
  { id: 'cat:work:workflow', name: '工作流程', parentId: 'cat:work', sort: 0 },
  { id: 'cat:work:project-management', name: '项目管理', parentId: 'cat:work', sort: 1 },
  { id: 'cat:work:skills', name: '专业技能', parentId: 'cat:work', sort: 2 },
  { id: 'cat:work:materials', name: '工作资料', parentId: 'cat:work', sort: 3 },
  { id: 'cat:tech', name: '技术与 AI', parentId: null, sort: 2 },
  { id: 'cat:tech:ai', name: '人工智能', parentId: 'cat:tech', sort: 0 },
  { id: 'cat:tech:software-engineering', name: '软件工程', parentId: 'cat:tech', sort: 1 },
  { id: 'cat:tech:ai-agent', name: 'AI Agent', parentId: 'cat:tech', sort: 2 },
  { id: 'cat:tech:automation', name: '自动化工具', parentId: 'cat:tech', sort: 3 },
  { id: 'cat:learning', name: '学习与教育', parentId: null, sort: 3 },
  { id: 'cat:learning:notes', name: '学习笔记', parentId: 'cat:learning', sort: 0 },
  { id: 'cat:learning:courses', name: '专业课程', parentId: 'cat:learning', sort: 1 },
  { id: 'cat:learning:reading', name: '读书笔记', parentId: 'cat:learning', sort: 2 },
  { id: 'cat:life', name: '生活与个人成长', parentId: null, sort: 4 },
  { id: 'cat:life:plans', name: '个人计划', parentId: 'cat:life', sort: 0 },
  { id: 'cat:life:lessons', name: '经验总结', parentId: 'cat:life', sort: 1 },
  { id: 'cat:life:knowledge', name: '实用知识', parentId: 'cat:life', sort: 2 },
]

export function getSetting(db, key) {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key)
  if (row === undefined) return undefined
  return parseJson(row.value_json, undefined)
}

export function setSetting(db, key, value, at) {
  db.prepare(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), at)
}

function applyMigration(db, migration, at) {
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(migration.sql)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(migration.version, at)
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore rollback failure */
    }
    throw error
  }
}

export function migrate(db, at) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((row) => Number(row.version)))
  for (const migration of MIGRATIONS) {
    if (!applied.has(migration.version)) applyMigration(db, migration, at)
  }
}

export function seedCategories(db, at) {
  const flag = getSetting(db, 'categories_seeded')
  if (flag !== undefined) return false
  const existing = Number(db.prepare('SELECT COUNT(*) AS c FROM categories').get().c)
  db.exec('BEGIN IMMEDIATE')
  try {
    if (existing === 0) {
      const insert = db.prepare(
        `INSERT OR IGNORE INTO categories (id, name, parent_id, sort, preset, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      for (const category of PRESET_CATEGORIES) {
        insert.run(category.id, category.name, category.parentId, category.sort, at, at)
      }
    }
    setSetting(db, 'categories_seeded', true, at)
    db.exec('COMMIT')
    return existing === 0
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore */
    }
    throw error
  }
}

/**
 * Open the shared connection and bring the schema up to date.
 * @param {string} dbPath absolute path to db/knowledge.sqlite
 */
export function openDatabase(dbPath, { nowMs } = {}) {
  const db = new DatabaseSync(dbPath)
  const at = isoAt(typeof nowMs === 'function' ? nowMs() : Date.now())
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA foreign_keys = ON')
  migrate(db, at)
  seedCategories(db, at)
  return db
}
