/**
 * Storage, schema/migration idempotence, preset seeding and reopen behaviour.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  assertFileMode,
  createTempDir,
  createTestApp,
  dbRows,
  dbRun,
  fixtureSignatures,
  importReadyText,
  readDerivedText,
  readObject,
  removeTempDir,
  sha256,
  useTestApp,
  withRawDb,
} from './helpers.js';

const PRESET_ROOT_IDS = ['cat:investment', 'cat:work', 'cat:tech', 'cat:learning', 'cat:life'];

test('harness fixtures carry the required signatures (self-check)', () => {
  const sig = fixtureSignatures();
  assert.deepEqual(sig, { pdf: true, png: true, jpg: true, docx: true, xlsx: true, pptx: true });
});

test('fresh data root has the expected layout, 0700 dirs and 0600 files', async (t) => {
  const app = await useTestApp(t);
  for (const dir of ['db', 'objects', 'derived', 'tmp', 'backups']) {
    const full = path.join(app.dataDir, dir);
    assert.ok(existsSync(full), `missing subdir ${dir}`);
    assertFileMode(full, 0o700, `dataDir/${dir}`);
  }
  assertFileMode(app.dataDir, 0o700, 'dataDir');
  assertFileMode(path.join(app.dataDir, 'db', 'knowledge.sqlite'), 0o600, 'db/knowledge.sqlite');

  // Only the five known top-level entries plus maybe DB side files under db/.
  assert.deepEqual(
    readdirSync(app.dataDir).sort(),
    ['backups', 'db', 'derived', 'objects', 'tmp'],
  );
  for (const entry of readdirSync(path.join(app.dataDir, 'db'))) {
    assertFileMode(path.join(app.dataDir, 'db', entry), 0o600, `db/${entry}`);
  }
  assert.equal(statSync(path.join(app.dataDir, 'db', 'knowledge.sqlite')).isFile(), true);
  // No leftover staging files at rest.
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
});

test('schema contains all required tables/columns and a trigram FTS5 table', async (t) => {
  const app = await useTestApp(t);
  const tables = new Set(
    dbRows(app, "SELECT name FROM sqlite_master WHERE type = 'table'").map((row) => row.name),
  );
  for (const name of [
    'documents', 'files', 'folders', 'categories', 'doc_categories', 'tags', 'doc_tags',
    'document_keywords', 'document_revisions', 'audit_log', 'imports', 'settings', 'search_chunks',
  ]) {
    assert.ok(tables.has(name), `missing table ${name}`);
  }

  const requiredColumns = {
    documents: [
      'id', 'title', 'original_name', 'ext', 'mime', 'size_bytes', 'sha256', 'folder_id',
      'source_kind', 'source_label', 'source_note', 'file_created_at', 'imported_at', 'updated_at',
      'trashed_at', 'revision', 'content_status', 'content_error', 'current_file_id',
    ],
    files: ['id', 'document_id', 'version_no', 'blob_path', 'size_bytes', 'sha256', 'created_at', 'note'],
    folders: ['id', 'name', 'parent_id', 'sort', 'created_at', 'updated_at'],
    categories: ['id', 'name', 'parent_id', 'sort', 'preset', 'created_at', 'updated_at'],
    doc_categories: ['document_id', 'category_id', 'origin', 'confirmed', 'created_at'],
    tags: ['id', 'name', 'name_norm', 'created_at', 'updated_at'],
    doc_tags: ['document_id', 'tag_id', 'origin', 'confirmed', 'created_at'],
    document_keywords: ['document_id', 'keyword', 'keyword_norm', 'origin', 'confirmed', 'created_at'],
    document_revisions: ['id', 'document_id', 'revision', 'action', 'changed_fields_json', 'snapshot_json', 'actor', 'created_at'],
    audit_log: ['id', 'at', 'actor', 'action', 'entity_type', 'entity_id', 'detail_json'],
    imports: [
      'id', 'document_id', 'original_name', 'size_bytes', 'sha256', 'source_kind', 'source_label',
      'source_note', 'folder_id', 'file_created_at', 'result', 'error_code', 'created_at',
    ],
    settings: ['key', 'value_json', 'updated_at'],
  };
  for (const [table, columns] of Object.entries(requiredColumns)) {
    const actual = new Set(dbRows(app, `PRAGMA table_info(${table})`).map((row) => row.name));
    for (const col of columns) assert.ok(actual.has(col), `${table} missing column ${col}`);
  }

  const fts = dbRows(app, "SELECT sql FROM sqlite_master WHERE name = 'search_chunks'")[0];
  assert.ok(fts, 'search_chunks table missing');
  assert.match(fts.sql, /fts5/i);
  assert.match(fts.sql, /trigram/i);
  for (const col of ['doc_id', 'chunk_no', 'line_start', 'line_end', 'text']) {
    assert.match(fts.sql, new RegExp(`\\b${col}\\b`));
  }

  // sha256 and tag name_norm are unique; WAL is enabled.
  const docIndexes = dbRows(app, "PRAGMA index_list(documents)");
  const uniqueIndexes = docIndexes.filter((idx) => idx.unique === 1 || idx.unique === true);
  let uniqueColumns = [];
  for (const idx of uniqueIndexes) {
    uniqueColumns = uniqueColumns.concat(dbRows(app, `PRAGMA index_info(${idx.name})`).map((c) => c.name));
  }
  assert.ok(uniqueColumns.includes('sha256'), 'documents.sha256 must be UNIQUE');
  const tagIndexes = dbRows(app, "PRAGMA index_list(tags)");
  let tagUniqueCols = [];
  for (const idx of tagIndexes.filter((i) => i.unique === 1 || i.unique === true)) {
    tagUniqueCols = tagUniqueCols.concat(dbRows(app, `PRAGMA index_info(${idx.name})`).map((c) => c.name));
  }
  assert.ok(tagUniqueCols.includes('name_norm'), 'tags.name_norm must be UNIQUE');
  assert.equal(dbRows(app, 'PRAGMA journal_mode')[0].journal_mode.toLowerCase(), 'wal');
});

test('preset categories are seeded with stable ids, names, order and preset=1', async (t) => {
  const app = await useTestApp(t);
  const { categories } = await app.rpcOk('categories.list');
  assert.equal(categories.length, 24);
  assert.ok(categories.every((c) => c.preset === 1), 'all seeded categories are preset=1');
  assert.ok(categories.every((c) => c.count === 0 && c.totalCount === 0), 'fresh counts are zero');
  for (const c of categories) {
    assert.equal(typeof c.id, 'string');
    assert.equal(typeof c.name, 'string');
    assert.ok(c.parentId === null || typeof c.parentId === 'string');
    assert.equal(typeof c.sort, 'number');
  }

  const roots = categories.filter((c) => c.parentId === null);
  assert.deepEqual(roots.map((c) => c.id), PRESET_ROOT_IDS, 'initial root order must be investment, work, tech, learning, life');
  const byId = new Map(categories.map((c) => [c.id, c]));
  const expectedChildren = {
    'cat:investment': ['cat:investment:stocks', 'cat:investment:etf', 'cat:investment:financial-analysis', 'cat:investment:macro', 'cat:investment:asset-allocation'],
    'cat:work': ['cat:work:workflow', 'cat:work:project-management', 'cat:work:skills', 'cat:work:materials'],
    'cat:tech': ['cat:tech:ai', 'cat:tech:software-engineering', 'cat:tech:ai-agent', 'cat:tech:automation'],
    'cat:learning': ['cat:learning:notes', 'cat:learning:courses', 'cat:learning:reading'],
    'cat:life': ['cat:life:plans', 'cat:life:lessons', 'cat:life:knowledge'],
  };
  for (const [parentId, childIds] of Object.entries(expectedChildren)) {
    const children = categories.filter((c) => c.parentId === parentId);
    assert.deepEqual(children.map((c) => c.id), childIds, `children order of ${parentId}`);
  }
  assert.equal(byId.get('cat:investment').name, '投资与金融');
  assert.equal(byId.get('cat:investment:stocks').name, '股票投资');
  assert.equal(byId.get('cat:investment:etf').name, 'ETF');
  assert.equal(byId.get('cat:tech:ai-agent').name, 'AI Agent');
  assert.equal(byId.get('cat:life:knowledge').name, '实用知识');

  const seeded = dbRows(app, "SELECT value_json FROM settings WHERE key = 'categories_seeded'")[0];
  assert.ok(seeded, 'categories_seeded setting must exist');
  assert.equal(JSON.parse(seeded.value_json), true);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM categories')[0].c, 24);
});

test('settings.get reports phase-1 defaults and configured limits', async (t) => {
  const app = await useTestApp(t, {
    config: {
      limits: { maxFileBytes: 100 * 1024 * 1024, maxImageBytes: 30 * 1024 * 1024, maxBatchFiles: 50, maxBatchBytes: 500 * 1024 * 1024 },
    },
  });
  const settings = await app.rpcOk('settings.get');
  assert.equal(settings.version, '0.1.0');
  assert.equal(settings.phase, 1);
  assert.equal(settings.dataDir, app.dataDir);
  assert.deepEqual(settings.limits, {
    maxFileBytes: 100 * 1024 * 1024,
    maxImageBytes: 30 * 1024 * 1024,
    maxBatchFiles: 50,
    maxBatchBytes: 500 * 1024 * 1024,
  });
  assert.deepEqual(settings.search, { ok: true, engine: 'fts5-trigram', fallback: 'like-short-terms' });
  assert.deepEqual(settings.features, { ai: false, graph: false, review: false, backup: false });

  // settings.get exposes no content or secrets beyond the data root/limits.
  assert.equal(Object.keys(settings).sort().join(','), 'dataDir,features,limits,phase,search,version');
});

test('overview empty state and freshness stats are correct', async (t) => {
  const app = await useTestApp(t);
  const overview = await app.rpcOk('overview.get');
  assert.deepEqual(overview.stats, {
    active: 0, trashed: 0, totalBytes: 0, unclassified: 0, processing: 0, failed: 0,
    deferred: 0, categories: 24, tags: 0, folders: 0, importedThisWeek: 0,
  });
  assert.deepEqual(overview.recentImports, []);
  assert.deepEqual(overview.recentUpdates, []);
  assert.equal(overview.categoryStats.length, 5);
  assert.deepEqual(overview.categoryStats.map((c) => c.id), PRESET_ROOT_IDS);
  assert.ok(overview.categoryStats.every((c) => c.count === 0));
  assert.deepEqual(overview.pendingDocs, []);
  assert.deepEqual(overview.learningRecent, []);
});

test('reopening is idempotent: migration, seed and data survive multiple restarts', async (t) => {
  const dir = createTempDir('pkh-reopen-');
  t.after(() => removeTempDir(dir));
  let app = await createTestApp({ dataDir: dir });
  try {
    const text = '重开测试 第一行\n第二行 关键词：持久化\n';
    const doc = await importReadyText(app, 'reopen.txt', text);
    const docId = doc.id;
    const folder = (await app.rpcOk('folders.create', { name: '我的文件夹' })).folder;
    const category = (await app.rpcOk('categories.create', { name: '自建分类', parentId: 'cat:learning' })).category;
    const tag = (await app.rpcOk('tags.create', { name: '重开标签' })).tag;
    const updated = await app.updateDoc(docId, {
      title: '重开后的标题',
      folderId: folder.id,
      categoryIds: [category.id, 'cat:learning:notes'],
      tagNames: [tag.name, '重开标签2'],
      keywords: ['持久化', '关键词'],
      sourceNote: '来源备注',
    });
    // A second doc kept in the trash across restart.
    const trashed = await importReadyText(app, 'trash.txt', '回收站持久化内容\n');
    await app.trash(trashed.id);

    const before = await app.getDetail(docId);
    assert.equal(before.document.revision, updated.document.revision);
    const etcBefore = {
      cats: (await app.rpcOk('categories.list')).categories,
      tags: (await app.rpcOk('tags.list')).tags,
      folders: (await app.rpcOk('folders.list')).folders,
      audit: dbRows(app, 'SELECT id, action, entity_type, entity_id FROM audit_log ORDER BY id'),
      revisions: dbRows(app, 'SELECT id, document_id, revision, action, changed_fields_json, snapshot_json, actor, created_at FROM document_revisions ORDER BY id'),
      imports: dbRows(app, 'SELECT id, document_id, original_name, result FROM imports ORDER BY id'),
    };
    await app.stop();

    for (let round = 0; round < 2; round += 1) {
      app = await createTestApp({ dataDir: dir });
      const after = await app.getDetail(docId);
      assert.deepEqual(after.document, before.document, 'document summary must survive reopen');
      assert.deepEqual(after.revisions, before.revisions, 'revision history must survive reopen');
      assert.deepEqual(after.audit, before.audit, 'audit history must survive reopen');
      assert.equal(after.excerpt, before.excerpt);
      assert.equal(after.downloadUrl, before.downloadUrl);
      assert.deepEqual(after.versions, before.versions);

      assert.deepEqual((await app.rpcOk('categories.list')).categories, etcBefore.cats);
      assert.deepEqual((await app.rpcOk('tags.list')).tags, etcBefore.tags);
      assert.deepEqual((await app.rpcOk('folders.list')).folders, etcBefore.folders);

      const trashList = await app.list({ view: 'trash' });
      assert.equal(trashList.total, 1);
      assert.equal(trashList.items[0].id, trashed.id);
      assert.ok(trashList.items[0].trashedAt);

      const active = await app.list();
      assert.equal(active.total, 1);
      assert.equal(active.items[0].id, docId);

      // The raw object and derived text are untouched by restarts.
      assert.equal(sha256(readObject(app, before.document)), before.document.sha256);
      assert.equal(readDerivedText(app, docId), text.replace(/\r\n?/g, '\n'));

      // Full-text index still answers after reopen (no reindex needed).
      const found = await app.list({ q: '持久化' });
      assert.equal(found.total, 1);
      assert.equal(found.items[0].id, docId);

      // Schema migration and seed did not run a second time.
      assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM schema_migrations')[0].c, 1);
      assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM categories')[0].c, 25);
      assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM documents')[0].c, 2);
      assert.equal(
        dbRows(app, 'SELECT COUNT(*) AS c FROM document_revisions')[0].c,
        etcBefore.revisions.length,
      );
      assert.deepEqual(
        dbRows(app, 'SELECT id, document_id, original_name, result FROM imports ORDER BY id'),
        etcBefore.imports,
      );
      await app.stop();
    }
  } finally {
    await app.stop().catch(() => {});
    removeTempDir(dir);
  }
});

test('deleting a preset category is not undone by reopen (seed only once)', async (t) => {
  const dir = createTempDir('pkh-seed-');
  t.after(() => removeTempDir(dir));
  let app = await createTestApp({ dataDir: dir });
  try {
    const custom = (await app.rpcOk('categories.create', { name: '只建一次', parentId: null })).category;
    const del = await app.rpcOk('categories.delete', { id: 'cat:investment:etf' });
    assert.deepEqual(del, { deleted: true });
    assert.equal((await app.rpcOk('categories.list')).categories.length, 24); // 24 - 1 + 1 custom
    await app.stop();

    app = await createTestApp({ dataDir: dir });
    let cats = (await app.rpcOk('categories.list')).categories;
    assert.equal(cats.length, 24);
    assert.ok(!cats.some((c) => c.id === 'cat:investment:etf'), 'deleted preset must not be revived');
    assert.ok(cats.some((c) => c.id === custom.id), 'custom category must survive');
    assert.equal(cats.filter((c) => c.preset === 1).length, 23);
    await app.stop();

    // Reopen again; still no duplicate preset rows and no re-seed.
    app = await createTestApp({ dataDir: dir });
    cats = (await app.rpcOk('categories.list')).categories;
    assert.equal(cats.length, 24);
    assert.equal(new Set(cats.map((c) => c.id)).size, 24);
    assert.ok(!cats.some((c) => c.id === 'cat:investment:etf'));
    assert.equal(JSON.parse(dbRows(app, "SELECT value_json FROM settings WHERE key = 'categories_seeded'")[0].value_json), true);
    const audit = dbRows(app, "SELECT action, entity_type, entity_id FROM audit_log WHERE action = 'category.delete'");
    assert.equal(audit.length, 1);
    assert.equal(audit[0].entity_id, 'cat:investment:etf');
  } finally {
    await app.stop().catch(() => {});
    removeTempDir(dir);
  }
});

test('startup sweeps tmp/ staging leftovers', async (t) => {
  const dir = createTempDir('pkh-tmp-');
  t.after(() => removeTempDir(dir));
  let app = await createTestApp({ dataDir: dir });
  try {
    await app.stop();
    const tmpDir = path.join(dir, 'tmp');
    writeFileSync(path.join(tmpDir, 'partial-upload.bin'), 'left over');
    mkdirSync(path.join(tmpDir, 'nested'), { recursive: true });
    writeFileSync(path.join(tmpDir, 'nested', 'x'), 'x');
    app = await createTestApp({ dataDir: dir });
    assert.deepEqual(readdirSync(tmpDir), [], 'tmp/ must be emptied at startup');
  } finally {
    await app.stop().catch(() => {});
    removeTempDir(dir);
  }
});

test('startup resets processing docs to pending, re-enqueues them and rebuilds derived/FTS', async (t) => {
  const dir = createTempDir('pkh-processing-');
  t.after(() => removeTempDir(dir));
  let app = await createTestApp({ dataDir: dir });
  try {
    const text = '崩溃恢复 关键词 重新提取 安全边际\n第二行 内容\n';
    const doc = await importReadyText(app, 'crash.txt', text);
    assert.equal(doc.contentStatus, 'ready');
    assert.equal((await app.list({ q: '安全边际' })).total, 1);
    await app.stop();

    // Simulate a crash mid-extraction: status processing, derived and FTS gone.
    withRawDb(app, (db) => {
      db.prepare("UPDATE documents SET content_status = 'processing', content_error = NULL WHERE id = ?").run(doc.id);
      db.prepare('DELETE FROM search_chunks WHERE doc_id = ?').run(doc.id);
    }, { write: true });
    rmSync(path.join(dir, 'derived', doc.id), { recursive: true, force: true });
    assert.equal(existsSync(path.join(dir, 'derived', doc.id, 'text.txt')), false);

    app = await createTestApp({ dataDir: dir });
    const recovered = await app.waitForExtraction(doc.id);
    assert.equal(recovered.document.contentStatus, 'ready');
    assert.equal(recovered.document.contentError, null);
    assert.equal(recovered.excerpt.includes('崩溃恢复'), true);
    assert.equal(existsSync(path.join(dir, 'derived', doc.id, 'text.txt')), true);
    assert.equal(readDerivedText(app, doc.id), text);
    const found = await app.list({ q: '安全边际' });
    assert.equal(found.total, 1, 'pending text docs must be re-indexed on startup');
    assert.equal(found.items[0].id, doc.id);
    const revision = dbRows(app, 'SELECT revision, imported_at, updated_at FROM documents WHERE id = ?', doc.id)[0];
    assert.equal(revision.revision, 1, 'recovery must not bump revision');
  } finally {
    await app.stop().catch(() => {});
    removeTempDir(dir);
  }
});

test('dataDir must be an absolute path and is created with its parent as needed', async (t) => {
  const dir = createTempDir('pkh-abs-');
  t.after(() => removeTempDir(dir));
  await assert.rejects(
    () => createTestApp({ dataDir: 'relative/knowledge-hub' }),
    /absolute|绝对/i,
  );
  const nested = path.join(dir, 'a', 'b', 'knowledge-hub');
  const app = await createTestApp({ dataDir: nested });
  t.after(() => app.close());
  assert.ok(existsSync(path.join(nested, 'db', 'knowledge.sqlite')), 'nested dataDir should be created');
  assert.equal((await app.rpcOk('settings.get')).dataDir, nested);
});
