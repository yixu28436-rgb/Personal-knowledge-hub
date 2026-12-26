/**
 * Trash/restore lifecycle and the two-step purge flow: in-memory tickets
 * (wrong revision/id/expiry/reuse), cascade cleanup, audit tombstone, imports
 * history retention, object reference handling and content/FTS preservation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import {
  createTempDir,
  createTestApp,
  dbRows,
  importReadyText,
  objectFile,
  readDerivedText,
  readObject,
  removeTempDir,
  useTestApp,
  withRawDb,
} from './helpers.js';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

test('trash and restore bump revision, keep content/FTS/raw intact and update audit/updatedAt', async (t) => {
  const t0 = Date.UTC(2025, 5, 1, 8, 0, 0, 0);
  let clock = t0;
  const app = await useTestApp(t, { now: () => clock });
  const doc = await importReadyText(app, 'lifecycle.txt', '生命周期 唯一关键词LIFECYCLE 内容\n');
  const id = doc.id;
  const rawBefore = readObject(app, doc);
  const derivedBefore = readDerivedText(app, id);
  const sha = doc.sha256;

  clock = t0 + 60_000;
  const trashed = await app.trash(id, 1);
  assert.equal(trashed.document.revision, 2);
  assert.equal(trashed.document.trashedAt, new Date(clock).toISOString());
  assert.equal(trashed.document.updatedAt, new Date(clock).toISOString());
  assert.equal(trashed.document.importedAt, new Date(t0).toISOString());
  assert.equal(trashed.document.contentStatus, 'ready', 'trash must not touch content status');
  assert.equal(trashed.document.contentError, null);
  // Raw, derived and FTS rows are untouched; the raw hash still matches.
  assert.equal(readObject(app, doc).equals(rawBefore), true);
  assert.equal(readDerivedText(app, id), derivedBefore);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM search_chunks WHERE doc_id = ?', id)[0].c, 1);
  // Active listing/search hides it; trash view/search finds it.
  assert.equal((await app.list()).total, 0);
  assert.equal((await app.list({ q: '唯一关键词LIFECYCLE' })).total, 0);
  const trashView = await app.list({ view: 'trash', q: '唯一关键词LIFECYCLE' });
  assert.equal(trashView.total, 1);
  assert.equal(trashView.items[0].id, id);
  assert.equal(trashView.items[0].contentStatus, 'ready');
  assert.equal(trashView.items[0].revision, 2);
  // Audit/revision newest first.
  assert.deepEqual(trashed.revisions.map((r) => [r.revision, r.action]), [[2, 'trash'], [1, 'import']]);
  assert.deepEqual(trashed.revisions[0].changedFields, ['trash']);
  assert.equal(trashed.revisions[0].createdAt, new Date(clock).toISOString());
  assert.ok(trashed.audit.some((a) => a.action === 'document.trash' && a.at === new Date(clock).toISOString()));
  // Trashing twice is refused without changes.
  await app.rpcError('documents.trash', { id, expectedRevision: 2 }, 'document_trashed');
  assert.equal((await app.getDoc(id)).revision, 2);

  clock = t0 + 120_000;
  const restored = await app.restore(id, 2);
  assert.equal(restored.document.revision, 3);
  assert.equal(restored.document.trashedAt, null);
  assert.equal(restored.document.updatedAt, new Date(clock).toISOString());
  assert.equal(restored.document.contentStatus, 'ready');
  assert.deepEqual(restored.revisions.map((r) => [r.revision, r.action]), [[3, 'restore'], [2, 'trash'], [1, 'import']]);
  assert.deepEqual(restored.revisions[0].changedFields, ['restore']);
  assert.ok(restored.audit.some((a) => a.action === 'document.restore' && a.at === new Date(clock).toISOString()));
  assert.equal((await app.list()).total, 1);
  assert.equal((await app.list({ q: '唯一关键词LIFECYCLE' })).total, 1);
  assert.equal((await app.list({ view: 'trash' })).total, 0);
  assert.equal(readObject(app, doc).equals(rawBefore), true);
  assert.equal(sha, (await app.getDoc(id)).sha256);
  assert.equal(existsSync(objectFile(app, doc)), true);

  // Restoring an active doc fails cleanly.
  await app.rpcError('documents.restore', { id, expectedRevision: 3 }, 'document_not_trashed');
  assert.equal((await app.getDoc(id)).revision, 3);
  // Overview counts reflect the trash.
  assert.deepEqual(
    await app.rpcOk('overview.get').then((o) => ({ active: o.stats.active, trashed: o.stats.trashed })),
    { active: 1, trashed: 0 },
  );
});

test('restore re-enqueues a pending text doc: derived text and FTS are rebuilt without changing revision', async (t) => {
  const app = await useTestApp(t);
  const doc = await importReadyText(app, 'restore-pending.txt', '恢复重提取 PENDING-TOKEN 内容\n第二行\n');
  const id = doc.id;
  assert.equal(doc.contentStatus, 'ready');
  assert.equal((await app.list({ q: 'PENDING-TOKEN' })).total, 1);

  // Simulate a trashed doc whose derived text / FTS were lost while it was
  // pending (no queue task outstanding — the real queue only sees it on restore).
  withRawDb(app, (db) => {
    db.prepare("UPDATE documents SET content_status = 'pending', content_error = NULL WHERE id = ?").run(id);
    db.prepare('DELETE FROM search_chunks WHERE doc_id = ?').run(id);
  }, { write: true });
  rmSync(path.join(app.dataDir, 'derived', id), { recursive: true, force: true });

  const trashed = await app.trash(id);
  assert.equal(trashed.document.contentStatus, 'pending');
  assert.equal(trashed.document.revision, 2);
  await app.whenIdle();
  assert.equal((await app.getDoc(id)).contentStatus, 'pending', 'trash alone must not start extraction');
  assert.equal(existsSync(path.join(app.dataDir, 'derived', id, 'text.txt')), false);
  assert.equal((await app.list({ view: 'trash', q: 'PENDING-TOKEN' })).total, 0);

  const restored = await app.restore(id, 2);
  assert.equal(restored.document.revision, 3);
  const settled = await app.waitForExtraction(id);
  assert.equal(settled.document.contentStatus, 'ready');
  assert.equal(settled.document.contentError, null);
  assert.equal(settled.document.revision, 3, 'extraction must not bump revision');
  assert.equal(settled.document.updatedAt, restored.document.updatedAt, 'extraction must not bump updatedAt');
  assert.equal(readDerivedText(app, id), '恢复重提取 PENDING-TOKEN 内容\n第二行\n');
  const found = await app.list({ q: 'PENDING-TOKEN' });
  assert.equal(found.total, 1);
  assert.equal(found.items[0].id, id);
  // Audit includes the restore and the re-index, but no extra revision row.
  assert.ok(settled.audit.some((a) => a.action === 'document.restore'));
  assert.ok(settled.audit.some((a) => a.action === 'content.indexed' && a.actor === 'system'));
  assert.deepEqual(settled.revisions.map((r) => r.action), ['restore', 'trash', 'import']);
});

test('purge tickets: valid flow, bound revision, wrong id, expiry, reuse and state checks', async (t) => {
  const t0 = Date.UTC(2025, 5, 2, 9, 0, 0, 0);
  let clock = t0;
  const TTL = 1000;
  const dir = createTempDir('pkh-tickets-');
  t.after(() => removeTempDir(dir));
  const app = await createTestApp({ dataDir: dir, now: () => clock, purgeTicketTtlMs: TTL });
  t.after(() => app.stop().catch(() => {}));
  const docA = await importReadyText(app, 'ticket-a.txt', '票据 A 内容\n');
  const docB = await importReadyText(app, 'ticket-b.txt', '票据 B 内容\n');
  const docC = await importReadyText(app, 'ticket-c.txt', '票据 C 内容\n');
  const docD = await importReadyText(app, 'ticket-d.txt', '票据 D 内容\n');
  await app.trash(docA.id);
  await app.trash(docB.id);
  await app.trash(docC.id);
  await app.trash(docD.id);

  for (const d of [docA, docB, docC, docD]) {
    assert.equal((await app.getDoc(d.id)).revision, 2);
  }

  // Request validation: trashed only, revision must match, doc must exist.
  clock = t0 + 10_000;
  await app.rpcError('documents.purge.request', { id: docA.id, expectedRevision: 1 }, 'revision_conflict');
  const conflictRes = await app.callRpc('documents.purge.request', { id: docA.id, expectedRevision: 1 });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.error.details?.currentRevision, 2);
  await app.rpcError('documents.purge.request', { id: 'missing-doc', expectedRevision: 1 }, 'not_found');
  // Active docs cannot request a purge ticket.
  await app.restore(docD.id);
  await app.rpcError('documents.purge.request', { id: docD.id, expectedRevision: 5 }, 'document_not_trashed');
  await app.trash(docD.id); // revision back to 4
  assert.equal((await app.getDoc(docD.id)).revision, 4);

  // Ticket for A; expiresAt = request time + TTL.
  clock = t0 + 20_000;
  const reqA = await app.rpcOk('documents.purge.request', { id: docA.id, expectedRevision: 2 });
  assert.equal(typeof reqA.ticket, 'string');
  assert.ok(reqA.ticket.length > 0);
  assert.equal(reqA.expiresAt, new Date(clock + TTL).toISOString());
  assert.match(reqA.expiresAt, ISO_UTC);

  // Wrong id / wrong ticket / malformed ticket do not consume A's ticket.
  await app.rpcError('documents.purge.confirm', { id: docB.id, ticket: reqA.ticket }, 'ticket_invalid');
  await app.rpcError('documents.purge.confirm', { id: docA.id, ticket: 'not-a-ticket' }, 'ticket_invalid');
  await app.rpcError('documents.purge.confirm', { id: docA.id, ticket: '' }, 'ticket_invalid');
  await app.rpcError('documents.purge.confirm', { id: docA.id, ticket: 'x'.repeat(201) }, 'ticket_invalid');
  await app.rpcError('documents.purge.confirm', { id: docA.id }, 'ticket_invalid');
  await app.rpcError('documents.purge.confirm', { ticket: reqA.ticket }, 'bad_request');
  await app.rpcError('documents.purge.confirm', { id: 'missing-doc', ticket: reqA.ticket }, 'ticket_invalid');
  // Still valid right before expiry (ticket bound to A, revision 2, trashed).
  clock = t0 + 20_000 + TTL - 1;
  const purgedA = await app.rpcOk('documents.purge.confirm', { id: docA.id, ticket: reqA.ticket });
  assert.deepEqual(purgedA, { purged: true, id: docA.id });
  await app.rpcError('documents.get', { id: docA.id }, 'not_found');
  // Reusing the consumed ticket is rejected.
  await app.rpcError('documents.purge.confirm', { id: docA.id, ticket: reqA.ticket }, 'ticket_invalid');

  // Expiry: at exactly expiresAt the ticket is expired and removed.
  clock = t0 + 30_000;
  const reqB = await app.rpcOk('documents.purge.request', { id: docB.id, expectedRevision: 2 });
  assert.equal(reqB.expiresAt, new Date(clock + TTL).toISOString());
  clock += TTL;
  await app.rpcError('documents.purge.confirm', { id: docB.id, ticket: reqB.ticket }, 'ticket_expired');
  await app.rpcError('documents.purge.confirm', { id: docB.id, ticket: reqB.ticket }, 'ticket_invalid');
  assert.equal((await app.getDoc(docB.id)).trashedAt !== null, true, 'expired ticket must not purge');

  // Stale revision: ticket bound to revision 2; restore+trash changes it to 4.
  clock = t0 + 40_000;
  const reqC = await app.rpcOk('documents.purge.request', { id: docC.id, expectedRevision: 2 });
  await app.restore(docC.id, 2);
  await app.trash(docC.id, 3); // revision 4, still trashed
  await app.rpcError('documents.purge.confirm', { id: docC.id, ticket: reqC.ticket }, 'ticket_invalid');
  assert.equal((await app.getDoc(docC.id)).revision, 4);
  assert.equal((await app.getDoc(docC.id)).trashedAt !== null, true);

  // State change: restore after requesting a ticket → the ticket is refused as
  // document_not_trashed (and consumed).
  clock = t0 + 50_000;
  const reqD = await app.rpcOk('documents.purge.request', { id: docD.id, expectedRevision: 4 });
  await app.restore(docD.id, 4);
  await app.rpcError('documents.purge.confirm', { id: docD.id, ticket: reqD.ticket }, 'document_not_trashed');
  assert.equal((await app.getDoc(docD.id)).trashedAt, null);

  // After the failures, B and C are still present and intact.
  assert.equal((await app.list({ view: 'trash' })).total, 2, 'B and C remain trashed');
  assert.equal((await app.list()).total, 1, 'D was restored');
  // Tickets are in-memory only: a fresh app instance does not accept old tickets.
  const staleTicket = (await app.rpcOk('documents.purge.request', { id: docB.id, expectedRevision: 2 })).ticket;
  await app.stop();
  const app2 = await createTestApp({ dataDir: dir, now: () => clock });
  t.after(() => app2.close());
  await app2.rpcError('documents.purge.confirm', { id: docB.id, ticket: staleTicket }, 'ticket_invalid');
  assert.equal(Boolean((await app2.getDoc(docB.id)).trashedAt), true, 'B is still trashed after the stale-ticket attempt');
});

test('purge cleans DB/FTS/derived/object, keeps audit tombstone and imports history, and re-import works', async (t) => {
  const t0 = Date.UTC(2025, 5, 3, 9, 0, 0, 0);
  let clock = t0;
  const app = await useTestApp(t, { now: () => clock });
  const body = Buffer.from('永久删除 PURGE-SECRET-BODY 正文\n第二行 内容\n', 'utf8');
  const secret = 'PURGE-SECRET-BODY';
  const folder = (await app.rpcOk('folders.create', { name: '待清空文件夹' })).folder;
  const doc = await app.importRaw('purge-me.txt', body, { folderId: folder.id });
  const id = doc.body.document.id;
  const sha = doc.body.document.sha256;
  const dup = await app.importRaw('purge-me-copy.txt', body);
  assert.equal(dup.body.status, 'duplicate');
  const detail0 = await app.waitForExtraction(id);
  assert.equal(detail0.document.contentStatus, 'ready');
  // Assign taxonomy so cascade cleanup can be observed.
  await app.updateDoc(id, { categoryIds: ['cat:life:knowledge'], tagNames: ['清除标签'], keywords: ['清除关键词'] });
  const objPath = objectFile(app, doc.body.document);
  const derivedDir = path.join(app.dataDir, 'derived', id);
  assert.equal(existsSync(objPath), true);
  assert.equal(existsSync(path.join(derivedDir, 'text.txt')), true);
  assert.equal((await app.list({ q: 'PURGE-SECRET-BODY' })).total, 1);

  clock = t0 + 60_000;
  await app.trash(id);
  const ticket = (await app.rpcOk('documents.purge.request', { id, expectedRevision: (await app.getDoc(id)).revision })).ticket;
  clock += 60_000;
  const result = await app.rpcOk('documents.purge.confirm', { id, ticket });
  assert.deepEqual(result, { purged: true, id });

  // Document gone from every surface.
  await app.rpcError('documents.get', { id }, 'not_found');
  assert.equal((await app.list()).total, 0);
  assert.equal((await app.list({ view: 'trash' })).total, 0);
  assert.equal((await app.list({ q: 'PURGE-SECRET-BODY' })).total, 0);
  assert.equal((await app.rpcOk('overview.get')).stats.active, 0);
  assert.equal((await app.rpcOk('overview.get')).stats.trashed, 0);
  assert.equal((await app.rpcOk('overview.get')).stats.totalBytes, 0);

  // Relational rows are cascaded; FTS and files are gone; the object is unlinked.
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM documents')[0].c, 0);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM files')[0].c, 0);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM doc_categories')[0].c, 0);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM doc_tags')[0].c, 0);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM document_keywords')[0].c, 0);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM document_revisions')[0].c, 0);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM search_chunks WHERE doc_id = ?', id)[0].c, 0);
  assert.equal(existsSync(derivedDir), false, 'derived text directory must be removed');
  assert.equal(existsSync(objPath), false, 'unreferenced object must be removed');
  assert.equal(existsSync(path.join(app.dataDir, 'objects', sha.slice(0, 2))), true, 'object shard dir may remain');

  // Audit tombstone (and earlier audit rows) remain, without body content.
  const purgedAudit = dbRows(app, "SELECT action, entity_type, entity_id, detail_json FROM audit_log WHERE action = 'document.purge'");
  assert.equal(purgedAudit.length, 1);
  assert.equal(purgedAudit[0].entity_type, 'document');
  assert.equal(purgedAudit[0].entity_id, id);
  const purgeDetail = JSON.parse(purgedAudit[0].detail_json);
  assert.equal(purgeDetail.title, 'purge-me');
  assert.equal(purgeDetail.originalName, 'purge-me.txt');
  assert.equal(purgeDetail.sha256, sha);
  assert.equal(purgeDetail.sizeBytes, body.length);
  assert.equal(JSON.stringify(purgeDetail).includes(secret), false, 'audit detail must not contain the body');
  const allAudit = dbRows(app, 'SELECT action, entity_id, detail_json FROM audit_log');
  assert.ok(allAudit.some((a) => a.action === 'document.import' && a.entity_id === id), 'history rows are kept');
  assert.ok(allAudit.some((a) => a.action === 'document.trash' && a.entity_id === id));
  assert.ok(allAudit.some((a) => a.action === 'document.duplicate_import' && a.entity_id === id));
  assert.equal(JSON.stringify(allAudit).includes(secret), false, 'no audit row may contain the body');

  // Imports history is retained with document_id nulled.
  const imports = dbRows(app, 'SELECT document_id, original_name, result, sha256, size_bytes FROM imports ORDER BY rowid');
  assert.equal(imports.length, 2);
  assert.deepEqual(imports.map((r) => r.result), ['imported', 'duplicate']);
  assert.deepEqual(imports.map((r) => r.original_name), ['purge-me.txt', 'purge-me-copy.txt']);
  assert.ok(imports.every((r) => r.document_id === null), 'imports.document_id is set NULL on purge');
  assert.ok(imports.every((r) => r.sha256 === sha && r.size_bytes === body.length));

  // Folder/category/tag counts drop to zero; the folder can now be deleted.
  assert.equal((await app.rpcOk('folders.list')).folders.find((f) => f.id === folder.id).count, 0);
  const cat = (await app.rpcOk('categories.list')).categories.find((c) => c.id === 'cat:life:knowledge');
  assert.equal(cat.count, 0);
  assert.equal(cat.totalCount, 0);
  assert.equal((await app.rpcOk('tags.list')).tags.find((tg) => tg.name === '清除标签').count, 0);
  assert.deepEqual(await app.rpcOk('folders.delete', { id: folder.id }), { deleted: true });

  // Same bytes can be imported again as a fresh document; the object is recreated.
  const again = await app.importRaw('purge-again.txt', body);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.status, 'imported');
  assert.notEqual(again.body.document.id, id);
  assert.equal(again.body.document.sha256, sha);
  const againDetail = await app.waitForExtraction(again.body.document.id);
  assert.equal(againDetail.document.contentStatus, 'ready');
  assert.equal(existsSync(objectFile(app, again.body.document)), true);
  assert.deepEqual(readObject(app, again.body.document), body);
  assert.equal((await app.list({ q: 'PURGE-SECRET-BODY' })).total, 1);
  const reimported = dbRows(app, "SELECT COUNT(*) AS c FROM imports WHERE result = 'imported' AND document_id IS NOT NULL")[0];
  assert.equal(reimported.c, 1);
});

test('purging one document never removes another document’s object or derived text', async (t) => {
  const app = await useTestApp(t);
  const keepBody = Buffer.from('保留的文档 KEEP-BODY 内容\n', 'utf8');
  const trashBody = Buffer.from('要删除的文档 PURGE-BODY 内容\n', 'utf8');
  const keep = await app.importRaw('keep.txt', keepBody);
  const doomed = await app.importRaw('doomed.txt', trashBody);
  const keepId = keep.body.document.id;
  const doomedId = doomed.body.document.id;
  await app.waitForExtraction(keepId);
  await app.waitForExtraction(doomedId);
  const keepObj = objectFile(app, keep.body.document);
  const doomedObj = objectFile(app, doomed.body.document);
  const keepDerived = path.join(app.dataDir, 'derived', keepId);
  await app.trash(doomedId);
  const rev = (await app.getDoc(doomedId)).revision;
  const ticket = (await app.rpcOk('documents.purge.request', { id: doomedId, expectedRevision: rev })).ticket;
  await app.rpcOk('documents.purge.confirm', { id: doomedId, ticket });

  assert.equal(existsSync(doomedObj), false);
  assert.equal(existsSync(path.join(app.dataDir, 'derived', doomedId)), false);
  assert.equal(existsSync(keepObj), true);
  assert.equal(existsSync(path.join(keepDerived, 'text.txt')), true);
  assert.deepEqual(readObject(app, keep.body.document), keepBody);
  assert.equal((await app.list({ q: 'KEEP-BODY' })).total, 1);
  assert.equal((await app.list({ q: 'PURGE-BODY' })).total, 0);
  assert.equal((await app.list()).total, 1);
  const dl = await app.download(keepId);
  assert.equal(dl.status, 200);
  assert.equal(Buffer.from(await dl.arrayBuffer()).equals(keepBody), true);
  assert.equal((await app.getDetail(keepId)).document.revision, 1);
  // No orphaned files or temp entries.
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM documents')[0].c, 1);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM files')[0].c, 1);
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
});
