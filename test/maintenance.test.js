/**
 * Extraction failure/retry safety and rebuildable search index.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  dbRows,
  fixture,
  importReadyText,
  objectFile,
  readDerivedText,
  readObject,
  useTestApp,
  withRawDb,
} from './helpers.js';

function failExtraction(app) {
  const derived = path.join(app.dataDir, 'derived');
  rmSync(derived, { recursive: true, force: true });
  writeFileSync(derived, 'not a directory'); // makes mkdirSync(derived/<docId>) fail even as root
  return derived;
}

function repairExtraction(app) {
  const derived = path.join(app.dataDir, 'derived');
  rmSync(derived, { force: true });
  mkdirSync(derived, { recursive: true, mode: 0o700 });
  return derived;
}

test('failed extraction keeps raw/derived safe, retryExtract recovers to ready without touching revision', async (t) => {
  const app = await useTestApp(t);
  const text = '提取失败 EXTRACTFAIL-TOKEN 正文\n第二行 内容\n';
  const bytes = Buffer.from(text, 'utf8');
  failExtraction(app);

  const res = await app.importRaw('extract-fail.txt', bytes);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.status, 'imported');
  const id = res.body.document.id;
  await app.whenIdle();

  const failed = await app.getDetail(id);
  assert.equal(failed.document.contentStatus, 'failed');
  assert.equal(typeof failed.document.contentError, 'string');
  assert.ok(failed.document.contentError.length > 0);
  assert.equal(failed.document.revision, 1, 'failed extraction must not change revision');
  assert.equal(failed.document.updatedAt, failed.document.importedAt, 'failed extraction must not change updatedAt');
  assert.equal(failed.excerpt, '');
  // Raw object and files row are intact and hash-consistent.
  assert.equal(existsSync(objectFile(app, res.body.document)), true);
  assert.deepEqual(readObject(app, res.body.document), bytes);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM files WHERE document_id = ?', id)[0].c, 1);
  // No rows in FTS; no derived directory on disk.
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM search_chunks WHERE doc_id = ?', id)[0].c, 0);
  assert.equal(existsSync(path.join(app.dataDir, 'derived', id)), false);
  assert.equal((await app.list({ q: 'EXTRACTFAIL-TOKEN' })).total, 0);
  // Exposed as failed in the active view and overview.
  const listed = await app.list();
  assert.equal(listed.total, 1);
  assert.equal(listed.items[0].contentStatus, 'failed');
  const overview = await app.rpcOk('overview.get');
  assert.equal(overview.stats.failed, 1);
  assert.equal(overview.stats.processing, 0);
  assert.equal(overview.stats.active, 1);
  // Audit records the system failure without body content.
  const failedAudit = failed.audit.filter((a) => a.action === 'content.failed');
  assert.equal(failedAudit.length, 1);
  assert.equal(failedAudit[0].actor, 'system');
  assert.equal(typeof failedAudit[0].detail?.code, 'string');
  assert.equal(JSON.stringify(failed.audit).includes('EXTRACTFAIL-TOKEN'), false);
  assert.deepEqual(failed.revisions.map((r) => r.action), ['import']);

  // Retry while the obstacle is still present: accepted, fails again, revision unchanged.
  const retry1 = await app.rpcOk('documents.retryExtract', { id });
  assert.equal(retry1.document.contentStatus, 'pending');
  assert.equal(retry1.document.contentError, null);
  assert.equal(retry1.document.revision, 1);
  await app.whenIdle();
  const failedAgain = await app.getDetail(id);
  assert.equal(failedAgain.document.contentStatus, 'failed');
  assert.ok(failedAgain.document.contentError.length > 0);
  assert.equal(failedAgain.document.revision, 1);
  assert.equal(readObject(app, res.body.document).equals(bytes), true, 'raw stays intact after repeated failures');
  assert.equal(dbRows(app, "SELECT COUNT(*) AS c FROM audit_log WHERE action = 'content.failed' AND entity_id = ?", id)[0].c, 2);
  assert.equal(dbRows(app, "SELECT COUNT(*) AS c FROM audit_log WHERE action = 'document.retry_extract' AND entity_id = ?", id)[0].c, 1);

  // Fix the filesystem and retry: ready, derived + FTS restored, revision/updatedAt untouched.
  repairExtraction(app);
  const retry2 = await app.rpcOk('documents.retryExtract', { id });
  assert.equal(retry2.document.contentStatus, 'pending');
  const ready = await app.waitForExtraction(id);
  assert.equal(ready.document.contentStatus, 'ready');
  assert.equal(ready.document.contentError, null);
  assert.equal(ready.document.revision, 1);
  assert.equal(ready.document.updatedAt, failed.document.updatedAt);
  assert.equal(readDerivedText(app, id), text);
  assert.equal(readObject(app, res.body.document).equals(bytes), true);
  assert.deepEqual(ready.revisions.map((r) => r.action), ['import'], 'retry must not add revision rows');
  const found = await app.list({ q: 'EXTRACTFAIL-TOKEN' });
  assert.equal(found.total, 1);
  assert.equal(found.items[0].id, id);
  assert.ok(found.items[0].snippet.includes('[[EXTRACTFAIL-TOKEN]]'));
  const indexedAudit = ready.audit.filter((a) => a.action === 'content.indexed');
  assert.equal(indexedAudit.length, 1);
  assert.equal(indexedAudit[0].actor, 'system');
  assert.equal(JSON.stringify(ready.audit).includes('EXTRACTFAIL-TOKEN'), false);
  const overviewAfter = await app.rpcOk('overview.get');
  assert.equal(overviewAfter.stats.failed, 0);
  assert.equal(overviewAfter.stats.processing, 0);
  assert.equal(overviewAfter.stats.active, 1);

  // retryExtract validation: only failed/pending text docs, never trashed or deferred.
  await app.rpcError('documents.retryExtract', { id }, 'unsupported_action'); // ready
  const pdf = await app.importBuffer('retry.pdf', fixture('pdf').data);
  await app.rpcError('documents.retryExtract', { id: pdf.document.id }, 'unsupported_action'); // deferred
  await app.trash(id);
  await app.rpcError('documents.retryExtract', { id }, 'document_trashed');
  await app.rpcError('documents.retryExtract', { id: 'missing-id' }, 'not_found');
  await app.rpcError('documents.retryExtract', { id: 5 }, 'bad_request');
  await app.rpcError('documents.retryExtract', {}, 'bad_request');
});

test('maintenance.rebuildIndex rebuilds FTS from derived text; missing derived becomes failed and retry recovers', async (t) => {
  const app = await useTestApp(t);
  const doc1 = await importReadyText(app, 'rebuild1.txt', '重建索引 甲 原有词\n第二行\n');
  const doc2 = await importReadyText(app, 'rebuild2.txt', '重建索引 乙 原有词\n');
  const blank = await app.importRaw('rebuild-blank.txt', Buffer.from('   \n', 'utf8'));
  assert.equal((await app.waitForExtraction(blank.body.document.id)).document.contentStatus, 'empty');
  const pdf = await app.importBuffer('rebuild.pdf', fixture('pdf').data);
  assert.equal(pdf.document.contentStatus, 'deferred');
  assert.equal((await app.list({ q: '原有词' })).total, 2);

  // Corrupt the index: drop FTS rows, then extend derived text with a new phrase.
  withRawDb(app, (db) => {
    db.prepare('DELETE FROM search_chunks').run();
  }, { write: true });
  assert.equal((await app.list({ q: '原有词' })).total, 0, 'dropped index is not searchable before rebuild');
  const extended1 = '重建索引 甲 原有词\n第二行\n新增词 重建发现\n';
  writeFileSync(path.join(app.dataDir, 'derived', doc1.id, 'text.txt'), extended1, 'utf8');
  assert.equal((await app.list({ q: '重建发现' })).total, 0);

  // Rebuild: indexed = ready/empty docs (doc1, doc2, blank); deferred PDF not counted.
  const rebuilt = await app.rpcOk('maintenance.rebuildIndex');
  assert.deepEqual(rebuilt, { indexed: 3, failed: 0 });
  const again = await app.list({ q: '原有词' });
  assert.equal(again.total, 2);
  assert.deepEqual(new Set(again.items.map((i) => i.id)), new Set([doc1.id, doc2.id]));
  const foundNew = await app.list({ q: '重建发现' });
  assert.equal(foundNew.total, 1, 'rebuild indexes the current derived text, not a cached copy');
  assert.equal(foundNew.items[0].id, doc1.id);
  assert.equal(foundNew.items[0].lineStart, 1);
  assert.equal(foundNew.items[0].lineEnd, 3);
  assert.ok(foundNew.items[0].snippet.includes('[[重建发现]]'));
  // Statuses/revisions of ready docs are unchanged by a rebuild.
  const d1After = await app.getDoc(doc1.id);
  assert.equal(d1After.contentStatus, 'ready');
  assert.equal(d1After.revision, 1);
  assert.equal(d1After.updatedAt, doc1.updatedAt);
  // Rebuild audit.
  const audit = dbRows(app, "SELECT actor, entity_type, detail_json FROM audit_log WHERE action = 'index.rebuilt' ORDER BY id DESC LIMIT 1")[0];
  assert.equal(audit.actor, 'owner', 'rebuild is an owner-initiated maintenance action');
  assert.equal(audit.entity_type, 'system');
  assert.deepEqual(JSON.parse(audit.detail_json), { indexed: 3, failed: 0 });
  const rebuiltAudits = dbRows(app, "SELECT COUNT(*) AS c FROM audit_log WHERE action = 'index.rebuilt'")[0].c;
  assert.equal(rebuiltAudits, 1);

  // Missing derived text: rebuild marks the doc failed, raw object intact and FTS empty for it.
  const derived2 = path.join(app.dataDir, 'derived', doc2.id);
  rmSync(derived2, { recursive: true, force: true });
  const rebuilt2 = await app.rpcOk('maintenance.rebuildIndex');
  assert.deepEqual(rebuilt2, { indexed: 2, failed: 1 });
  const failedDoc = await app.getDetail(doc2.id);
  assert.equal(failedDoc.document.contentStatus, 'failed');
  assert.ok(failedDoc.document.contentError.length > 0);
  assert.equal(failedDoc.document.revision, 1, 'rebuild failure must not change revision');
  assert.equal(existsSync(objectFile(app, doc2)), true, 'raw object must remain after rebuild failure');
  assert.deepEqual(readObject(app, doc2), Buffer.from('重建索引 乙 原有词\n', 'utf8'));
  assert.equal((await app.list({ q: '乙 原有词' })).total, 0);
  assert.equal((await app.list({ q: '原有词' })).total, 1, 'only doc1 remains indexed');
  const freshAudit = await app.getDetail(doc2.id);
  assert.ok(freshAudit.audit.some((a) => a.action === 'content.failed' && a.actor === 'system' && a.detail?.reason === 'missing_derived'));
  // overview reflects the failure (active docs only).
  assert.equal((await app.rpcOk('overview.get')).stats.failed, 1);

  // Retry the failed doc: ready again and searchable; rebuild counts it again.
  const retry = await app.rpcOk('documents.retryExtract', { id: doc2.id });
  assert.equal(retry.document.contentStatus, 'pending');
  const recovered = await app.waitForExtraction(doc2.id);
  assert.equal(recovered.document.contentStatus, 'ready');
  assert.equal((await app.list({ q: '原有词' })).total, 2);
  assert.equal(existsSync(path.join(app.dataDir, 'derived', doc2.id, 'text.txt')), true);
  const rebuilt3 = await app.rpcOk('maintenance.rebuildIndex');
  assert.deepEqual(rebuilt3, { indexed: 3, failed: 0 });
  // Deferred docs remain deferred and are never body-searchable.
  assert.equal((await app.getDoc(pdf.document.id)).contentStatus, 'deferred');
  assert.equal((await app.list({ q: '重建索引' })).total, 2);
});
