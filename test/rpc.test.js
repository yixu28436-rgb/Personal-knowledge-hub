/**
 * RPC channel behaviour: owner enforcement, unknown endpoints, payload
 * validation, revision conflicts, DocumentDetail shape and documents.update
 * semantics (full-set replacement, dedupe, origin/confirmed, revisions/audit).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NON_OWNER_PEER,
  OWNER_PEER,
  dbRows,
  importReadyText,
  useTestApp,
} from './helpers.js';

const ALL_ENDPOINTS = [
  'overview.get', 'documents.list', 'documents.get', 'documents.update', 'documents.trash',
  'documents.restore', 'documents.purge.request', 'documents.purge.confirm', 'documents.retryExtract',
  'folders.list', 'folders.create', 'folders.update', 'folders.delete',
  'categories.list', 'categories.create', 'categories.update', 'categories.delete',
  'tags.list', 'tags.create', 'tags.rename', 'tags.delete',
  'settings.get', 'maintenance.rebuildIndex',
];

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

async function expectError(app, endpoint, payload, code, opts = {}) {
  const res = await app.callRpc(endpoint, payload, opts);
  assert.equal(res.ok, false, `${endpoint} should fail: ${JSON.stringify(res)}`);
  assert.equal(res.error.code, code, `${endpoint} error code (${res.error.message})`);
  assert.equal(typeof res.error.message, 'string');
  assert.ok(res.error.message.length > 0);
  return res.error;
}

test('owner check runs first for every RPC endpoint; non-owner gets forbidden', async (t) => {
  const app = await useTestApp(t);
  const nonOwners = [
    ['user principal', { id: 'p1', principal: { kind: 'user', id: 'u' } }],
    ['agent principal', { id: 'p2', principal: { kind: 'agent', id: 'a' } }],
    ['empty principal', { id: 'p3', principal: {} }],
    ['missing principal', { id: 'p4' }],
    ['null peer', null],
    ['undefined peer', undefined],
    ['empty object peer', {}],
  ];
  for (const endpoint of ALL_ENDPOINTS) {
    for (const [label, peer] of nonOwners) {
      const res = await app.callRpc(endpoint, {}, { peer });
      assert.equal(res.ok, false, `${endpoint} / ${label}`);
      assert.equal(res.error.code, 'forbidden', `${endpoint} / ${label}: ${JSON.stringify(res.error)}`);
      assert.equal(typeof res.error.message, 'string');
    }
    // Even with otherwise invalid payloads the owner check wins.
    const res = await app.callRpc(endpoint, 'not-an-object', { peer: NON_OWNER_PEER });
    assert.equal(res.error.code, 'forbidden', `${endpoint} invalid payload`);
  }
  // Unknown endpoints also reject non-owners before endpoint resolution.
  for (const endpoint of ['', 'nope', 'documents'].concat(['__proto__', 'constructor', 'toString'])) {
    const res = await app.callRpc(endpoint, {}, { peer: NON_OWNER_PEER });
    assert.equal(res.error.code, 'forbidden', `unknown endpoint ${JSON.stringify(endpoint)} non-owner`);
  }
  // A well-formed owner peer passes the check.
  for (const endpoint of ALL_ENDPOINTS) {
    const res = await app.callRpc(endpoint, {});
    assert.notEqual(res.error?.code, 'forbidden', `${endpoint} owner must not be forbidden`);
  }
  // Owner + unknown endpoint is unknown_endpoint (including prototype keys).
  for (const endpoint of ['nope', '', 'documents', '__proto__', 'constructor', 'toString', 'documents.unknown']) {
    const res = await app.callRpc(endpoint, {});
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'unknown_endpoint', `endpoint ${JSON.stringify(endpoint)}: ${JSON.stringify(res.error)}`);
    assert.ok(!('value' in res));
  }
});

test('payload validation: non-object payloads, missing/unknown ids and null/undefined envelopes', async (t) => {
  const app = await useTestApp(t);
  for (const badPayload of [[], ['x'], 'string', 42, true]) {
    const res = await app.callRpc('documents.list', badPayload);
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'bad_request', `payload ${JSON.stringify(badPayload)}`);
  }
  // null/undefined payloads are treated as {}.
  assert.equal((await app.callRpc('documents.list', null)).ok, true);
  assert.equal((await app.callRpc('documents.list', undefined)).ok, true);
  assert.equal((await app.callRpc('overview.get', null)).ok, true);
  assert.equal((await app.callRpc('settings.get', undefined)).ok, true);
  // documents.get id validation.
  for (const id of [undefined, null, '', '   ', 123, {}, [], true, 'x'.repeat(201), 'bad\u0000id', 'bad\nid']) {
    const res = await app.callRpc('documents.get', id === undefined ? {} : { id });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'bad_request', `id ${JSON.stringify(id)}: ${JSON.stringify(res.error)}`);
  }
  await expectError(app, 'documents.get', { id: 'missing-id' }, 'not_found');
  // Missing document ids on other document endpoints.
  await expectError(app, 'documents.update', { expectedRevision: 1, patch: { title: 'x' } }, 'bad_request');
  await expectError(app, 'documents.trash', {}, 'bad_request');
  await expectError(app, 'documents.restore', { id: 'missing-id' }, 'not_found');
  await expectError(app, 'documents.restore', { id: 'missing-id', expectedRevision: 1 }, 'not_found');
  await expectError(app, 'documents.purge.request', { id: 'missing-id', expectedRevision: 1 }, 'not_found');
  await expectError(app, 'documents.purge.request', { id: 'missing-id' }, 'not_found');
  await expectError(app, 'documents.purge.confirm', { id: 'missing-id', ticket: 't' }, 'ticket_invalid');
  await expectError(app, 'documents.retryExtract', { id: 'missing-id' }, 'not_found');
  // Folder/category/tag endpoints validate ids.
  await expectError(app, 'folders.update', { id: 'missing-folder' }, 'not_found');
  await expectError(app, 'folders.delete', { id: 'missing-folder' }, 'not_found');
  await expectError(app, 'categories.update', { id: 'missing-category' }, 'not_found');
  await expectError(app, 'categories.delete', { id: 'missing-category' }, 'not_found');
  await expectError(app, 'tags.rename', { id: 'missing-tag', name: 'x' }, 'not_found');
  await expectError(app, 'tags.delete', { id: 'missing-tag' }, 'not_found');
  // Unknown endpoint on owner.
  await expectError(app, 'not.an.endpoint', {}, 'unknown_endpoint');
});

test('revision and trashed-state errors: state checks precede revision; conflicts carry currentRevision', async (t) => {
  const app = await useTestApp(t);
  const doc = await importReadyText(app, 'state.txt', '状态与修订 内容\n');
  const id = doc.id;
  assert.equal(doc.revision, 1);

  // Missing/invalid expectedRevision.
  for (const expectedRevision of [undefined, null, 0, -1, 1.5, '1', true, {}]) {
    const res = await app.callRpc('documents.update', {
      id,
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
      patch: { title: '不会生效' },
    });
    assert.equal(res.ok, false);
    assert.equal(res.error.code, 'bad_request', `expectedRevision ${JSON.stringify(expectedRevision)}`);
  }
  assert.equal((await app.getDoc(id)).revision, 1);
  assert.equal((await app.getDoc(id)).title, 'state');

  // Wrong revision → revision_conflict with currentRevision, nothing changes.
  const conflict = await expectError(
    app, 'documents.update', { id, expectedRevision: 5, patch: { title: '冲突标题' } }, 'revision_conflict',
  );
  assert.equal(conflict.details?.currentRevision, 1);
  const unchanged = await app.getDoc(id);
  assert.equal(unchanged.revision, 1);
  assert.equal(unchanged.title, 'state');

  // patch validation runs after revision validation.
  await expectError(app, 'documents.update', { id, expectedRevision: 1, patch: [] }, 'bad_request');
  await expectError(app, 'documents.update', { id, expectedRevision: 1, patch: {} }, 'nothing_to_update');
  await expectError(app, 'documents.update', { id, expectedRevision: 1, patch: { unknownKey: 1 } }, 'nothing_to_update');
  await expectError(app, 'documents.update', { id, expectedRevision: 1, patch: { title: undefined } }, 'nothing_to_update');
  await expectError(app, 'documents.update', { id, expectedRevision: 1, patch: { title: null } }, 'name_required');

  // Trash: state before revision; trash twice is document_trashed.
  await expectError(app, 'documents.trash', { id, expectedRevision: 5 }, 'revision_conflict');
  let detail = await app.trash(id, 1);
  assert.equal(detail.document.revision, 2);
  assert.ok(detail.document.trashedAt);
  await expectError(app, 'documents.trash', { id, expectedRevision: 1 }, 'document_trashed');
  await expectError(app, 'documents.trash', { id, expectedRevision: 2 }, 'document_trashed');
  // update/retryExtract on a trashed doc: state check before revision/other validation.
  await expectError(app, 'documents.update', { id, expectedRevision: 1, patch: { title: 'x' } }, 'document_trashed');
  await expectError(app, 'documents.update', { id, expectedRevision: 2, patch: {} }, 'document_trashed');
  await expectError(app, 'documents.retryExtract', { id }, 'document_trashed');
  // restore wrong revision → revision_conflict with current revision 2.
  const restoreConflict = await expectError(app, 'documents.restore', { id, expectedRevision: 1 }, 'revision_conflict');
  assert.equal(restoreConflict.details?.currentRevision, 2);
  // purge.request on trashed doc with wrong revision.
  const purgeConflict = await expectError(app, 'documents.purge.request', { id, expectedRevision: 1 }, 'revision_conflict');
  assert.equal(purgeConflict.details?.currentRevision, 2);
  // purge.request on an active doc → document_not_trashed (before revision).
  await app.restore(id, 2);
  await expectError(app, 'documents.purge.request', { id, expectedRevision: 5 }, 'document_not_trashed');
  await expectError(app, 'documents.restore', { id, expectedRevision: 5 }, 'document_not_trashed');
  await expectError(app, 'documents.restore', { id, expectedRevision: 3 }, 'document_not_trashed');

  // A valid update now works and bumps the revision.
  const updated = await app.updateDoc(id, { title: '状态标题' }, 3);
  assert.equal(updated.document.revision, 4);
  await expectError(app, 'documents.update', { id, expectedRevision: 3, patch: { title: '旧修订' } }, 'revision_conflict');
  const finalDetail = await app.getDetail(id);
  assert.equal(finalDetail.document.revision, 4);
  assert.equal(finalDetail.document.title, '状态标题');
});

test('documents.update writes all fields with full-set replacement, dedupe, origin=user, confirmed=1, revision and audit', async (t) => {
  const t0 = Date.UTC(2025, 0, 2, 3, 4, 5, 0);
  let clock = t0;
  const app = await useTestApp(t, { now: () => clock });
  const doc = await importReadyText(app, 'update.txt', '更新语义 正文内容 关键词\n');
  assert.equal(doc.revision, 1);
  const folder = (await app.rpcOk('folders.create', { name: '更新目标文件夹' })).folder;

  clock = t0 + 60_000;
  const t1 = clock;
  const patch = {
    title: '  新标题  ',
    folderId: folder.id,
    categoryIds: ['cat:work:workflow', 'cat:investment:stocks', 'cat:work:workflow'],
    tagNames: ['Beta', 'alpha', 'BETA', 'beta', 'Gamma'],
    keywords: ['Value', 'value', '投资', '  spaced  '],
    sourceNote: '  来源备注  ',
  };
  const detail = await app.rpcOk('documents.update', { id: doc.id, expectedRevision: 1, patch });
  const d = detail.document;

  assert.equal(d.title, '新标题');
  assert.equal(d.folderId, folder.id);
  assert.equal(d.folderName, '更新目标文件夹');
  assert.deepEqual(d.categories.map((c) => c.id), ['cat:work:workflow', 'cat:investment:stocks'], 'categoryIds dedupe preserving first order');
  assert.deepEqual(d.categories.map((c) => c.name), ['工作流程', '股票投资']);
  assert.deepEqual(d.tags, ['Beta', 'alpha', 'Gamma'], 'tagNames dedupe case-insensitively preserving first order');
  assert.deepEqual(d.keywords, ['Value', '投资', 'spaced'], 'keywords trim + dedupe case-insensitively');
  assert.equal(d.sourceNote, '来源备注');
  assert.equal(d.revision, 2);
  assert.equal(d.updatedAt, new Date(t1).toISOString());
  assert.equal(d.importedAt, new Date(t0).toISOString(), 'importedAt must not change');
  assert.equal(d.sha256, doc.sha256);
  assert.equal(d.contentStatus, 'ready', 'metadata update must not touch content status');

  // Association rows are user-confirmed.
  const catRows = dbRows(app, 'SELECT category_id, origin, confirmed, ord FROM doc_categories WHERE document_id = ? ORDER BY ord', doc.id);
  assert.deepEqual(catRows.map((r) => [r.category_id, r.origin, r.confirmed]), [
    ['cat:work:workflow', 'user', 1],
    ['cat:investment:stocks', 'user', 1],
  ]);
  const tagRows = dbRows(
    app,
    'SELECT t.name, dt.origin, dt.confirmed, dt.ord FROM doc_tags dt JOIN tags t ON t.id = dt.tag_id WHERE dt.document_id = ? ORDER BY dt.ord',
    doc.id,
  );
  assert.deepEqual(tagRows.map((r) => [r.name, r.origin, r.confirmed]), [
    ['Beta', 'user', 1],
    ['alpha', 'user', 1],
    ['Gamma', 'user', 1],
  ]);
  const keywordRows = dbRows(app, 'SELECT keyword, origin, confirmed FROM document_keywords WHERE document_id = ? ORDER BY rowid', doc.id);
  assert.deepEqual(keywordRows.map((r) => [r.keyword, r.origin, r.confirmed]), [
    ['Value', 'user', 1],
    ['投资', 'user', 1],
    ['spaced', 'user', 1],
  ]);
  // New tags are created once with audit rows; list sorted by name_norm.
  const tags = (await app.rpcOk('tags.list')).tags;
  assert.deepEqual(tags.map((tag) => tag.name), ['alpha', 'Beta', 'Gamma']);
  assert.ok(tags.every((tag) => tag.count === 1));
  assert.equal((await app.getDoc(doc.id)).tags.length, 3);
  const createdTagAudits = dbRows(app, "SELECT entity_id, detail_json FROM audit_log WHERE action = 'tag.create'");
  assert.equal(createdTagAudits.length, 3);

  // Revision/audit projections (newest first) and changedFields order.
  const expectedChanged = ['title', 'folderId', 'categories', 'tags', 'keywords', 'sourceNote'];
  assert.deepEqual(detail.revisions.map((r) => r.revision), [2, 1]);
  assert.equal(detail.revisions[0].action, 'update');
  assert.deepEqual(detail.revisions[0].changedFields, expectedChanged);
  assert.deepEqual(detail.revisions[1].changedFields, ['import']);
  assert.equal(detail.revisions[0].actor, 'owner');
  assert.equal(detail.revisions[0].createdAt, new Date(t1).toISOString());
  const updateAudit = detail.audit.find((a) => a.action === 'document.update');
  assert.ok(updateAudit);
  assert.equal(updateAudit.actor, 'owner');
  assert.deepEqual(updateAudit.detail.changedFields, expectedChanged);
  assert.equal(updateAudit.at, new Date(t1).toISOString());
  // revision snapshot stored in DB is a real summary with the new values.
  const snapRow = dbRows(app, 'SELECT snapshot_json, changed_fields_json FROM document_revisions WHERE document_id = ? AND revision = 2', doc.id)[0];
  const snapshot = JSON.parse(snapRow.snapshot_json);
  assert.equal(snapshot.id, doc.id);
  assert.equal(snapshot.title, '新标题');
  assert.deepEqual(snapshot.tags, ['Beta', 'alpha', 'Gamma']);
  assert.deepEqual(JSON.parse(snapRow.changed_fields_json), expectedChanged);

  // Full replacement, clearing arrays, clearing folder and clearing sourceNote.
  clock = t1 + 60_000;
  const t2 = clock;
  const replaced = await app.updateDoc(doc.id, {
    categoryIds: ['cat:investment:stocks'],
    tagNames: ['alpha'],
    keywords: [],
    sourceNote: '',
    folderId: null,
  });
  assert.deepEqual(replaced.document.categories.map((c) => c.id), ['cat:investment:stocks']);
  assert.deepEqual(replaced.document.tags, ['alpha']);
  assert.deepEqual(replaced.document.keywords, [], 'empty keywords replaces the full set');
  assert.equal(replaced.document.sourceNote, '');
  assert.equal(replaced.document.folderId, null);
  assert.equal(replaced.document.folderName, null);
  assert.equal(replaced.document.title, '新标题', 'unprovided title is unchanged');
  assert.equal(replaced.document.revision, 3);
  assert.equal(replaced.document.updatedAt, new Date(t2).toISOString());
  assert.deepEqual(replaced.revisions[0].changedFields, ['folderId', 'categories', 'tags', 'keywords', 'sourceNote']);
  // The tags Beta/Gamma still exist (unused), counts drop to 0.
  const tagsAfter = (await app.rpcOk('tags.list')).tags;
  assert.deepEqual(tagsAfter.map((tag) => [tag.name, tag.count]), [['alpha', 1], ['Beta', 0], ['Gamma', 0]]);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM doc_categories WHERE document_id = ?', doc.id)[0].c, 1);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM doc_tags WHERE document_id = ?', doc.id)[0].c, 1);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM document_keywords WHERE document_id = ?', doc.id)[0].c, 0);

  // Existing tags are reused case-insensitively, keeping the stored display name.
  const doc2 = await importReadyText(app, 'update2.txt', '第二份 内容\n');
  const reused = await app.updateDoc(doc2.id, { tagNames: ['ALPHA'] });
  assert.deepEqual(reused.document.tags, ['alpha']);
  assert.equal((await app.rpcOk('tags.list')).tags.length, 3, 'no duplicate tag is created');
  assert.equal((await app.rpcOk('tags.list')).tags.find((tag) => tag.name === 'alpha').count, 2);

  // Providing the same value still counts as a provided patch key and bumps revision.
  clock = t2 + 60_000;
  const t3 = clock;
  const same = await app.updateDoc(doc.id, { title: '新标题' });
  assert.equal(same.document.revision, 4);
  assert.equal(same.document.updatedAt, new Date(t3).toISOString());
  assert.deepEqual(same.revisions[0].changedFields, ['title']);

  // Category counts reflect assignments (active docs only).
  const catShape = (await app.rpcOk('categories.list')).categories.find((c) => c.id === 'cat:investment');
  assert.equal(catShape.totalCount, 1);
  assert.equal(catShape.count, 0);
});

test('documents.update field constraints: title/tags/keywords/sourceNote/category/folder validation is atomic', async (t) => {
  const app = await useTestApp(t);
  const doc = await importReadyText(app, 'limits.txt', '字段校验 正文\n');
  const id = doc.id;
  await app.waitForExtraction(id);
  const base = (await app.getDetail(id)).document;

  async function rejects(patch, code, label) {
    const res = await app.callRpc('documents.update', { id, expectedRevision: base.revision, patch });
    assert.equal(res.ok, false, `${label}: expected failure`);
    assert.equal(res.error.code, code, `${label}: ${res.error.code} (${res.error.message})`);
    const after = await app.getDoc(id);
    assert.equal(after.revision, base.revision, `${label}: revision must not change on validation failure`);
    assert.equal(after.title, base.title, `${label}: title must not change on validation failure`);
    assert.deepEqual(after.categories, base.categories, `${label}: categories must not change`);
  }

  // title
  await rejects({ title: '' }, 'name_required', 'empty title');
  await rejects({ title: '   ' }, 'name_required', 'blank title');
  await rejects({ title: 'x'.repeat(301) }, 'name_too_long', 'title >300');
  await rejects({ title: 'bad\u0000title' }, 'bad_request', 'title control char');
  await rejects({ title: 5 }, 'bad_request', 'title type');
  // folder
  await rejects({ folderId: 'missing-folder' }, 'not_found', 'missing folder');
  await rejects({ folderId: 7 }, 'bad_request', 'folder type');
  // categories
  await rejects({ categoryIds: 'cat:life:knowledge' }, 'bad_request', 'categoryIds type');
  await rejects({ categoryIds: [5] }, 'bad_request', 'categoryIds item type');
  await rejects({ categoryIds: ['cat:life:knowledge', 'missing-category'] }, 'not_found', 'missing category');
  await rejects({ categoryIds: Array.from({ length: 101 }, () => 'cat:life:knowledge') }, 'bad_request', '>100 categories');
  // tags
  await rejects({ tagNames: 'x' }, 'bad_request', 'tagNames type');
  await rejects({ tagNames: Array.from({ length: 33 }, (_, i) => `标签${i}`) }, 'bad_request', '>32 tags');
  await rejects({ tagNames: [''] }, 'name_required', 'empty tag name');
  await rejects({ tagNames: ['x'.repeat(41)] }, 'name_too_long', 'tag >40');
  await rejects({ tagNames: ['ok', 5] }, 'bad_request', 'tag item type');
  await rejects({ tagNames: ['bad\u0000tag'] }, 'bad_request', 'tag control char');
  // keywords
  await rejects({ keywords: 'x' }, 'bad_request', 'keywords type');
  await rejects({ keywords: Array.from({ length: 51 }, (_, i) => `关键词${i}`) }, 'bad_request', '>50 keywords');
  await rejects({ keywords: [''] }, 'bad_request', 'empty keyword');
  await rejects({ keywords: ['   '] }, 'bad_request', 'blank keyword');
  await rejects({ keywords: ['x'.repeat(81)] }, 'bad_request', 'keyword >80');
  await rejects({ keywords: ['ok', 5] }, 'bad_request', 'keyword item type');
  // sourceNote
  await rejects({ sourceNote: 'x'.repeat(501) }, 'bad_request', 'sourceNote >500');
  await rejects({ sourceNote: 5 }, 'bad_request', 'sourceNote type');
  await rejects({ sourceNote: null }, 'bad_request', 'sourceNote null');
  // whole patch
  await rejects({ categoryIds: null }, 'bad_request', 'categoryIds null');
  await rejects({ tagNames: null }, 'bad_request', 'tagNames null');
  await rejects({ keywords: null }, 'bad_request', 'keywords null');

  // Confirm none of the failed attempts bumped the revision or wrote history/associations.
  const detail = await app.getDetail(id);
  assert.equal(detail.document.revision, base.revision);
  assert.equal(detail.document.categories.length, 0);
  assert.equal(detail.document.tags.length, 0);
  assert.equal(detail.document.keywords.length, 0);
  assert.equal(detail.revisions.length, 1);
  assert.equal((await app.rpcOk('tags.list')).tags.length, 0);

  // Boundary values are accepted: 300-char title, 40-char tag, 80-char keyword, 500-char sourceNote.
  const title300 = '题'.repeat(300);
  const tag40 = '标'.repeat(40);
  const keyword80 = '词'.repeat(80);
  const note500 = '注'.repeat(500);
  const ok = await app.updateDoc(id, {
    title: title300,
    tagNames: [tag40],
    keywords: [keyword80],
    sourceNote: note500,
    categoryIds: ['cat:life:knowledge'],
  });
  assert.equal(ok.document.title, title300);
  assert.deepEqual(ok.document.tags, [tag40]);
  assert.deepEqual(ok.document.keywords, [keyword80]);
  assert.equal(ok.document.sourceNote, note500);
  assert.deepEqual(ok.document.categories.map((c) => c.id), ['cat:life:knowledge']);
});

test('DocumentDetail exposes the exact shape, excerpt, versions and downloadUrl', async (t) => {
  const app = await useTestApp(t);
  const longText = `${'首段内容 '.repeat(400)}\n结尾行\n`; // > 1500 chars
  const doc = await importReadyText(app, 'detail.txt', longText);
  const detail = await app.getDetail(doc.id);
  assert.deepEqual(Object.keys(detail).sort(), ['audit', 'document', 'downloadUrl', 'excerpt', 'revisions', 'versions']);
  assert.equal(detail.downloadUrl, `api/pkh/file?id=${encodeURIComponent(doc.id)}`);
  assert.equal(detail.excerpt.length, 1500);
  assert.ok(longText.startsWith(detail.excerpt));
  assert.ok(detail.excerpt.startsWith('首段内容'));
  assert.equal(detail.document.id, doc.id);
  assert.equal(detail.versions.length, 1);
  assert.deepEqual(Object.keys(detail.versions[0]).sort(), ['createdAt', 'id', 'note', 'sha256', 'sizeBytes', 'versionNo']);
  assert.equal(detail.versions[0].versionNo, 1);
  assert.equal(detail.versions[0].sha256, doc.sha256);
  assert.equal(detail.versions[0].sizeBytes, doc.sizeBytes);
  assert.equal(detail.versions[0].note, '');
  assert.match(detail.versions[0].createdAt, ISO_UTC);
  assert.ok(detail.revisions.every((r) => {
    return Object.keys(r).sort().join(',') === 'action,actor,changedFields,createdAt,revision'
      && Number.isInteger(r.revision) && Array.isArray(r.changedFields) && ISO_UTC.test(r.createdAt);
  }));
  assert.ok(detail.audit.every((a) => {
    return Object.keys(a).sort().join(',') === 'action,actor,at,detail'
      && ISO_UTC.test(a.at) && (a.detail === null || typeof a.detail === 'object');
  }));
  // The audit projection includes extraction events but never the body text.
  assert.ok(detail.audit.some((a) => a.action === 'content.indexed' && a.actor === 'system'));
  assert.ok(!JSON.stringify(detail.audit).includes('首段内容'));

  // Deferred binary detail: empty excerpt, no body, still a download URL.
  const pdf = await app.importBuffer('detail.pdf', (await import('./helpers.js')).fixture('pdf').data);
  const pdfDetail = await app.getDetail(pdf.document.id);
  assert.equal(pdfDetail.excerpt, '');
  assert.equal(pdfDetail.document.contentStatus, 'deferred');
  assert.equal(pdfDetail.document.contentError, null);
  assert.equal(pdfDetail.revisions.length, 1);
  assert.equal(pdfDetail.versions.length, 1);

  // Unknown id.
  await expectError(app, 'documents.get', { id: 'no-such-doc' }, 'not_found');

  // The document summary is stable through get/list/import response for unchanged data.
  const listed = (await app.list({ q: 'detail' })).items.find((item) => item.id === doc.id);
  assert.ok(listed);
  for (const key of Object.keys(detail.document)) {
    assert.deepEqual(listed[key], detail.document[key], `list item field ${key} must equal detail document`);
  }
});
