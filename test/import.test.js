/**
 * Import/archive behaviour: nine types, signature checks, filename safety,
 * limits, duplicates, raw-object immutability, body draining and concurrency.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  FIXTURE_BUILDERS,
  NINE_TYPES,
  TEXT_FIXTURES,
  assertFileMode,
  createTempDir,
  createTestApp,
  dbRows,
  fixture,
  fixtureSignatures,
  importReadyText,
  listFilesRecursive,
  makeBytes,
  makeImportRequest,
  makeObservedStream,
  objectFile,
  readObject,
  removeTempDir,
  sha256,
  useTestApp,
  writeTestFile,
} from './helpers.js';

const DOC_SUMMARY_KEYS = [
  'id', 'title', 'originalName', 'ext', 'mime', 'sizeBytes', 'sha256', 'folderId', 'folderName',
  'sourceKind', 'sourceLabel', 'sourceNote', 'fileCreatedAt', 'importedAt', 'updatedAt', 'trashedAt',
  'revision', 'contentStatus', 'contentError', 'categories', 'tags', 'keywords',
];

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

test('all nine supported types import, archive raw bytes and expose the exact DocSummary fields', async (t) => {
  const app = await useTestApp(t);
  const entries = [];

  for (const type of NINE_TYPES) {
    const f = fixture(type);
    const res = await app.importRaw(f.name, f.data);
    assert.equal(res.status, 200, `${type}: ${res.text}`);
    assert.equal(res.body.status, 'imported', `${type}: status`);
    const doc = res.body.document;
    entries.push({ type, f, doc });

    assert.deepEqual(Object.keys(doc).sort(), [...DOC_SUMMARY_KEYS].sort(), `${type}: DocSummary keys`);
    assert.equal(typeof doc.id, 'string');
    assert.ok(doc.id.length > 0);
    assert.equal(doc.originalName, f.name);
    assert.equal(doc.title, f.name.replace(/\.[^.]+$/, ''), 'default title = filename without extension');
    assert.equal(doc.ext, type);
    assert.equal(doc.mime, FIXTURE_BUILDERS[type].mime);
    assert.equal(doc.sizeBytes, f.data.length);
    assert.equal(doc.sha256, sha256(f.data));
    assert.equal(doc.folderId, null);
    assert.equal(doc.folderName, null);
    assert.equal(doc.sourceKind, 'import');
    assert.equal(typeof doc.sourceLabel, 'string');
    assert.equal(typeof doc.sourceNote, 'string');
    assert.equal(doc.fileCreatedAt, null);
    assert.match(doc.importedAt, ISO_UTC);
    assert.match(doc.updatedAt, ISO_UTC);
    assert.ok(Date.parse(doc.importedAt) <= Date.parse(doc.updatedAt));
    assert.equal(doc.trashedAt, null);
    assert.equal(doc.revision, 1);
    assert.equal(doc.contentError, null);
    assert.deepEqual(doc.categories, []);
    assert.deepEqual(doc.tags, []);
    assert.deepEqual(doc.keywords, []);
    if (['pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg'].includes(type)) {
      assert.equal(doc.contentStatus, 'deferred', `${type} must be archived as deferred`);
    } else {
      assert.ok(['pending', 'processing', 'ready'].includes(doc.contentStatus), `${type}: ${doc.contentStatus}`);
    }

    // Content-addressed raw object: bytes, hash, size and restrictive modes.
    const objFile = objectFile(app, doc);
    assert.equal(objFile, path.join(app.dataDir, 'objects', doc.sha256.slice(0, 2), doc.sha256));
    assert.ok(existsSync(objFile), `${type}: raw object missing`);
    assert.deepEqual(readObject(app, doc), f.data, `${type}: raw bytes must be exact`);
    assertFileMode(objFile, 0o600, `${type}: raw object mode`);
    assertFileMode(path.dirname(objFile), 0o700, `${type}: object shard dir mode`);
    assert.equal(statSync(objFile).size, f.data.length);

    // One files row and one object reference.
    const fileRows = dbRows(app, 'SELECT sha256, size_bytes, document_id, version_no FROM files WHERE document_id = ?', doc.id);
    assert.equal(fileRows.length, 1);
    assert.equal(fileRows[0].sha256, doc.sha256);
    assert.equal(fileRows[0].size_bytes, f.data.length);
    assert.equal(fileRows[0].version_no, 1);
  }

  for (const { type, f, doc } of entries) {
    if (['txt', 'md', 'csv'].includes(type)) {
      const detail = await app.waitForExtraction(doc.id);
      assert.equal(detail.document.contentStatus, 'ready', `${type} extraction`);
      assert.equal(detail.excerpt, f.data.toString('utf8').replace(/\r\n?/g, '\n'));
      const derived = path.join(app.dataDir, 'derived', doc.id, 'text.txt');
      assert.ok(existsSync(derived), `${type}: derived text missing`);
      assert.equal(await (await import('node:fs')).readFileSync(derived, 'utf8'), f.data.toString('utf8'));
      assertFileMode(derived, 0o600, `${type}: derived text mode`);
      assert.equal(detail.document.revision, 1, 'extraction must not change revision');
    } else {
      assert.equal((await app.getDoc(doc.id)).contentStatus, 'deferred');
      assert.equal(existsSync(path.join(app.dataDir, 'derived', doc.id)), false, `${type} must not create derived text`);
    }
  }

  // Wait until the FIFO is idle, then verify overview/list aggregates.
  await app.whenIdle();
  const listed = await app.list({ pageSize: 100 });
  assert.equal(listed.total, 9);
  assert.equal(listed.items.length, 9);
  assert.equal(listed.hasMore, false);
  assert.deepEqual(new Set(listed.items.map((d) => d.ext)), new Set(NINE_TYPES));

  const overview = await app.rpcOk('overview.get');
  assert.equal(overview.stats.active, 9);
  assert.equal(overview.stats.trashed, 0);
  assert.equal(overview.stats.deferred, 6);
  assert.equal(overview.stats.processing, 0);
  assert.equal(overview.stats.unclassified, 9);
  assert.equal(overview.stats.totalBytes, entries.reduce((sum, e) => sum + e.f.data.length, 0));
  assert.equal(overview.stats.tags, 0);
  assert.equal(overview.stats.folders, 0);

  // No orphaned staging files, no temp files, exactly nine objects.
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
  const objects = listFilesRecursive(path.join(app.dataDir, 'objects'));
  assert.equal(objects.length, 9);
  assert.ok(objects.every((file) => /^[0-9a-f]{64}$/.test(path.basename(file))));
  // Top-level objects/ holds only 2-hex shard dirs.
  assert.ok(readdirSync(path.join(app.dataDir, 'objects')).every((name) => /^[0-9a-f]{2}$/.test(name)));
});

test('extension rules: uppercase names normalize, .jpeg maps to jpg, whitespace is trimmed', async (t) => {
  const app = await useTestApp(t);
  const upper = await app.importBuffer('  大写扩展.TXT  ', Buffer.from('大写扩展内容\n', 'utf8'));
  assert.equal(upper.document.originalName, '大写扩展.TXT');
  assert.equal(upper.document.ext, 'txt');
  assert.equal(upper.document.title, '大写扩展');
  assert.equal(upper.document.mime, 'text/plain');

  const jpeg = await app.importRaw('照片.JPEG', fixture('jpg').data);
  assert.equal(jpeg.status, 200, jpeg.text);
  assert.equal(jpeg.body.document.ext, 'jpg');
  assert.equal(jpeg.body.document.mime, 'image/jpeg');
  assert.equal(jpeg.body.document.title, '照片');
  assert.equal(jpeg.body.document.contentStatus, 'deferred');

  const pdf = await app.importRaw('REPORT.PDF', fixture('pdf').data);
  assert.equal(pdf.status, 200, pdf.text);
  assert.equal(pdf.body.document.ext, 'pdf');

  // Uppercase names with the same bytes stay one document (hash dedupe).
  const dup = await app.importRaw('report.pdf', fixture('pdf').data);
  assert.equal(dup.status, 200, dup.text);
  assert.equal(dup.body.status, 'duplicate');
  assert.equal(dup.body.document.id, pdf.body.document.id);
  assert.equal(dup.body.document.originalName, 'REPORT.PDF', 'existing original name is preserved');
});

test('fileCreatedAt uses lastModified when valid', async (t) => {
  const app = await useTestApp(t);
  const ms = Date.UTC(2024, 4, 6, 7, 8, 9, 123);
  const res = await app.importRaw('dated.txt', Buffer.from('时间测试\n', 'utf8'), { lastModified: ms });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.document.fileCreatedAt, new Date(ms).toISOString());
  const other = await app.importRaw('undated.txt', Buffer.from('没有时间\n', 'utf8'));
  assert.equal(other.body.document.fileCreatedAt, null);
});

test('extension/signature mismatches and unsupported types are rejected with 415 and leave no residue', async (t) => {
  const app = await useTestApp(t);
  const pdf = fixture('pdf').data;
  const png = fixture('png').data;
  const jpg = fixture('jpg').data;
  const marker = 'IMPORT-REJECT-SECRET-MARKER';
  const cases = [
    ['text-as.pdf', Buffer.from(`${marker} this is not a pdf`)],
    ['pdf-head.pdf', Buffer.from('PDF but not the magic')],
    ['png-as.pdf', png],
    ['png-as.jpg', png],
    ['jpg-as.png', jpg],
    ['pdf-as.docx', pdf],
    ['text-as.xlsx', Buffer.from('not a zip')],
    ['text-as.pptx', Buffer.from('not a zip')],
    ['png-as.txt', Buffer.concat([Buffer.from(marker), png])],
    ['nul-as.md', Buffer.from(`${marker}\u0000binary`)],
    ['control-heavy.csv', Buffer.concat([Buffer.from(marker), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4])])],
    ['evil.exe', Buffer.from('MZ fake executable')],
    ['evil.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['evil.html', Buffer.from('<html><body>hi</body></html>')],
    ['no-extension', Buffer.from('plain text')],
    ['archive.tar.gz', Buffer.from('not gzip')],
    ['../evil.exe', Buffer.from('path and type both bad')],
  ];
  for (const [name, data] of cases) {
    const res = await app.importRaw(name, data);
    assert.ok(res.status >= 400 && res.status < 500, `${name}: expected 4xx, got ${res.status} ${res.text}`);
    assert.equal(typeof res.body, 'object', `${name}: error must be JSON (${res.text})`);
    assert.equal(typeof res.body.error?.code, 'string', `${name}: error.code`);
    assert.equal(typeof res.body.error?.message, 'string', `${name}: error.message`);
    assert.ok(res.body.error.message.length > 0);
    // Signature/type mismatches are 415; unsafe names (../evil.exe) are 400.
    if (!name.includes('..')) assert.equal(res.status, 415, `${name}: signature/type errors must be 415 (${res.text})`);
    else assert.equal(res.status, 400, `${name}: unsafe name must be 400`);
  }

  // No documents, no objects, no imports rows for rejected attempts, tmp empty.
  assert.equal((await app.list()).total, 0);
  assert.deepEqual(listFilesRecursive(path.join(app.dataDir, 'objects')), []);
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM documents')[0].c, 0);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM files')[0].c, 0);

  // Rejections are audited without leaking payload content.
  const rejectedAudit = dbRows(app, "SELECT action, entity_type, entity_id, detail_json FROM audit_log WHERE action = 'import.rejected'");
  assert.ok(rejectedAudit.length >= 1, 'rejected imports must produce import.rejected audit rows');
  for (const row of rejectedAudit) {
    assert.equal(row.entity_type, 'import');
    assert.ok(!String(row.detail_json ?? '').includes(marker), 'audit detail must not contain request body');
  }
  const allAudit = JSON.stringify(dbRows(app, 'SELECT detail_json FROM audit_log'));
  assert.ok(!allAudit.includes(marker), 'audit must not contain rejected body content');

  // The service still works after rejections.
  const ok = await app.importRaw('still-works.txt', Buffer.from('还能导入\n'));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, 'imported');
});

test('unsafe file names (traversal, separators, controls, overlong, empty) are rejected safely', async (t) => {
  const app = await useTestApp(t);
  const token = `pkh-${process.pid}-${Date.now()}`;
  const marker = 'NAME-SAFETY-SECRET-MARKER';
  const body = Buffer.from(`${marker}\n安全测试\n`);
  const escapedTargets = [
    `../${token}-a.txt`,
    `..${path.sep}${token}-b.txt`,
    `../../${token}-c.txt`,
    `sub/${token}-d.txt`,
    `sub\\${token}-e.txt`,
    `/abs/${token}-f.txt`,
  ];
  const badNames = [
    ...escapedTargets,
    `bad\u0000name.txt`,
    `bad\u0001name.txt`,
    `bad\u001fname.txt`,
    `bad\u007fname.txt`,
    'newline\nname.txt',
    'tab\tname.txt',
    `long-${'x'.repeat(260)}.txt`,
    '',
    '   ',
    '.',
    '..',
  ];
  for (const name of badNames) {
    const res = await app.importRaw(name, body);
    assert.equal(res.status, 400, `name ${JSON.stringify(name)} should be 400, got ${res.status} ${res.text}`);
    assert.equal(typeof res.body, 'object', `name ${JSON.stringify(name)}: JSON error`);
    assert.equal(res.body.error?.code, 'bad_request', `name ${JSON.stringify(name)} error code: ${res.text}`);
    assert.ok(res.body.error.message.length > 0);
  }

  // Nothing was written outside (or inside) objects/ by the traversal names.
  for (const name of escapedTargets) {
    const base = name.replace(/^.*[\\/]/, '');
    for (const dir of [app.dataDir, app.tempRoot, path.dirname(app.tempRoot), path.dirname(path.dirname(app.tempRoot))]) {
      assert.equal(existsSync(path.join(dir, base)), false, `traversal target ${path.join(dir, base)} must not exist`);
    }
  }
  assert.equal((await app.list()).total, 0);
  assert.deepEqual(listFilesRecursive(path.join(app.dataDir, 'objects')), []);
  // Top-level layout is unchanged (no directories named after the bad names).
  assert.deepEqual(readdirSync(app.dataDir).sort(), ['backups', 'db', 'derived', 'objects', 'tmp']);
  assert.ok(readdirSync(path.join(app.dataDir, 'tmp')).length === 0);

  // Audit rows for rejections do not contain the payload marker.
  const auditJson = JSON.stringify(dbRows(app, 'SELECT action, entity_type, detail_json FROM audit_log'));
  assert.ok(!auditJson.includes(marker), 'rejected-name payload must not leak into audit');
  assert.ok(dbRows(app, "SELECT COUNT(*) AS c FROM audit_log WHERE action = 'import.rejected'")[0].c >= badNames.length);

  // Weird but safe names (quotes, spaces, emoji/surrogates, multiple dots, dotfiles) import fine.
  const safeNames = [
    '报告 "最终" 版.txt',
    '𠀀𠀁 表情.txt',
    'a.b.c.txt',
    '.hidden.txt',
  ];
  for (const [i, name] of safeNames.entries()) {
    const data = Buffer.from(`安全文件名 ${i} ${token}\n`, 'utf8');
    const res = await app.importRaw(name, data);
    assert.equal(res.status, 200, `${name}: ${res.text}`);
    assert.equal(res.body.document.originalName, name);
    assert.equal(res.body.document.sha256, sha256(data));
    assert.ok(existsSync(objectFile(app, res.body.document)));
    assert.equal(readObject(app, res.body.document).equals(data), true);
  }
  assert.equal((await app.list()).total, safeNames.length);
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
});

test('per-file and per-image limits return 413, drain the body and clean staging', async (t) => {
  const app = await useTestApp(t, {
    limits: { maxFileBytes: 4096, maxImageBytes: 64 },
  });
  const limitApp = app;
  const text = Buffer.from('a'.repeat(8192));
  const observed = makeObservedStream([text.subarray(0, 3000), text.subarray(3000)]);
  const req = app.buildImportRequest('too-big.txt', text, { bodyStream: observed.stream });
  const res = await app.importRaw('too-big.txt', text, { request: req });
  assert.equal(res.status, 413, res.text);
  assert.equal(typeof res.body?.error?.code, 'string');
  assert.equal(typeof res.body?.error?.message, 'string');
  assert.equal(observed.state.pulled, observed.total, 'oversize upload body must be fully drained');
  assert.equal(observed.state.cancelled, false);
  assert.equal((await limitApp.list()).total, 0);
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
  assert.deepEqual(listFilesRecursive(path.join(app.dataDir, 'objects')), []);

  // Oversize without Content-Length (chunked) must also be rejected and drained.
  const observedChunked = makeObservedStream([text.subarray(0, 4097), text.subarray(4097)]);
  const chunkedReq = app.buildImportRequest('chunked-big.txt', text, {
    bodyStream: observedChunked.stream,
    contentLength: false,
  });
  const chunkedRes = await app.importRaw('chunked-big.txt', text, { request: chunkedReq });
  assert.equal(chunkedRes.status, 413, chunkedRes.text);
  assert.equal(observedChunked.state.pulled, observedChunked.total, 'chunked oversize body must be drained');
  assert.equal(observedChunked.state.cancelled, false);

  // Image limit is lower than the generic limit: the 1x1 PNG (~70 bytes) is over 64.
  const png = fixture('png').data;
  assert.ok(png.length > 64);
  const pngRes = await app.importRaw('too-big-image.png', png);
  assert.equal(pngRes.status, 413, pngRes.text);
  // JPEG likewise.
  const jpgRes = await app.importRaw('too-big-image.jpg', fixture('jpg').data);
  assert.equal(jpgRes.status, 413, jpgRes.text);
  // A small text file well below maxFileBytes is still accepted.
  const small = Buffer.from('小文本 ok\n', 'utf8');
  assert.ok(small.length < 4096);
  const okRes = await app.importRaw('small.txt', small);
  assert.equal(okRes.status, 200, okRes.text);
  // An image below the image limit is accepted (use a tiny PNG-like payload? real
  // signature + 8 bytes is enough to validate the limit boundary).
  const tinyPng = fixture('png').data.subarray(0, 16);
  assert.ok(tinyPng.length <= 64);
  const tinyRes = await app.importRaw('tiny.png', tinyPng);
  assert.equal(tinyRes.status, 200, tinyRes.text);
  assert.equal(tinyRes.body.document.contentStatus, 'deferred');
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
});

test('upload handler drains the request body on success, duplicate, 400, 404/400 and 415 responses', async (t) => {
  const app = await useTestApp(t);
  const data = Buffer.from('排水测试内容 关键词 drain\n'.repeat(20), 'utf8');
  const folder = (await app.rpcOk('folders.create', { name: '排水文件夹' })).folder;

  async function drained(label, name, bodyData, opts = {}) {
    const observed = makeObservedStream([bodyData.subarray(0, 37), bodyData.subarray(37)]);
    const request = app.buildImportRequest(name, bodyData, { ...opts, bodyStream: observed.stream });
    const res = await app.importRaw(name, bodyData, { ...opts, request });
    assert.equal(observed.state.pulled, observed.total, `${label}: body must be fully consumed (${observed.state.pulled}/${observed.total})`);
    assert.equal(observed.state.cancelled, false, `${label}: body must not be cancelled`);
    return res;
  }

  const ok = await drained('success', 'drain.txt', data, { folderId: folder.id });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.status, 'imported');
  assert.equal(ok.body.document.folderId, folder.id);
  assert.equal(ok.body.document.folderName, '排水文件夹');

  const dup = await drained('duplicate', 'drain-copy.txt', data);
  assert.equal(dup.status, 200, dup.text);
  assert.equal(dup.body.status, 'duplicate');

  const badExt = await drained('bad extension', 'drain.exe', data);
  assert.equal(badExt.status, 415, badExt.text);

  const badName = await drained('bad name', '../drain.txt', data);
  assert.equal(badName.status, 400, badName.text);

  const badFolder = await drained('missing folder', 'drain-folder.txt', Buffer.from('other body\n'), { folderId: 'folder-does-not-exist' });
  assert.ok(badFolder.status >= 400 && badFolder.status < 500, `missing folder: ${badFolder.status} ${badFolder.text}`);
  assert.equal(typeof badFolder.body?.error?.code, 'string');
  // The rejected body with an unknown folder must not create a document.
  assert.equal((await app.list({ folderId: folder.id })).total, 1);

  const badQuery = await drained('missing name', 'drain-query.txt', Buffer.from('query body\n'), { query: `folderId=${folder.id}` });
  assert.equal(badQuery.status, 400, `missing name query: ${badQuery.status} ${badQuery.text}`);
  assert.equal(typeof badQuery.body?.error?.code, 'string');

  // No partial objects or staging files remain.
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
  assert.equal((await app.list()).total, 1);
});

test('duplicate policy: active and trashed duplicates return the existing record, record history and keep revision/updatedAt', async (t) => {
  const app = await useTestApp(t);
  const folderA = (await app.rpcOk('folders.create', { name: 'A 文件夹' })).folder;
  const folderB = (await app.rpcOk('folders.create', { name: 'B 文件夹' })).folder;
  const body = Buffer.from('重复导入内容 DUPLICATE-SECRET-BODY 第一行\n第二行\n', 'utf8');
  const secret = 'DUPLICATE-SECRET-BODY';

  const first = await app.importRaw('first.txt', body, { folderId: folderA.id });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.body.status, 'imported');
  const doc0 = first.body.document;
  assert.equal(doc0.revision, 1);
  assert.equal(doc0.folderId, folderA.id);

  // Same content, different name, different target folder: existing record wins.
  const dup1 = await app.importRaw('second-copy.txt', body, { folderId: folderB.id });
  assert.equal(dup1.status, 200, dup1.text);
  assert.equal(dup1.body.status, 'duplicate');
  assert.equal(dup1.body.document.id, doc0.id);
  assert.equal(dup1.body.document.originalName, 'first.txt');
  assert.equal(dup1.body.document.folderId, folderA.id, 'duplicate must not move the document');
  assert.equal(dup1.body.document.folderName, 'A 文件夹');
  assert.equal(dup1.body.document.revision, 1);
  assert.equal(dup1.body.document.updatedAt, doc0.updatedAt);
  assert.equal(dup1.body.document.importedAt, doc0.importedAt);

  // Trash, then duplicate again: returns the trashed record, does not resurrect it.
  const trashed = await app.trash(doc0.id);
  assert.equal(trashed.document.revision, 2);
  assert.ok(trashed.document.trashedAt);
  const dup2 = await app.importRaw('third-copy.txt', body, { folderId: folderB.id });
  assert.equal(dup2.status, 200, dup2.text);
  assert.equal(dup2.body.status, 'duplicate');
  assert.equal(dup2.body.document.id, doc0.id);
  assert.equal(dup2.body.document.trashedAt, trashed.document.trashedAt);
  assert.equal(dup2.body.document.revision, 2);
  assert.equal(dup2.body.document.updatedAt, trashed.document.updatedAt);
  assert.equal(dup2.body.document.folderId, folderA.id);

  assert.equal((await app.list()).total, 0, 'active view hides the trashed doc');
  const trashView = await app.list({ view: 'trash' });
  assert.equal(trashView.total, 1);
  assert.equal(trashView.items[0].id, doc0.id);
  assert.equal(trashView.items[0].trashedAt, trashed.document.trashedAt);

  // One physical object, one files row, one document row.
  const objects = listFilesRecursive(path.join(app.dataDir, 'objects'));
  assert.equal(objects.length, 1);
  assert.equal(readObject(app, dup2.body.document).equals(body), true);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM documents')[0].c, 1);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM files')[0].c, 1);

  // imports history: one imported, two duplicates (insertion order).
  const imports = dbRows(
    app,
    'SELECT result, document_id, original_name, size_bytes, sha256, error_code FROM imports ORDER BY rowid',
  );
  assert.deepEqual(imports.map((r) => r.result), ['imported', 'duplicate', 'duplicate']);
  assert.ok(imports.every((r) => r.document_id === doc0.id));
  assert.ok(imports.every((r) => r.sha256 === doc0.sha256 && r.size_bytes === body.length && r.error_code === null));
  assert.deepEqual(imports.map((r) => r.original_name), ['first.txt', 'second-copy.txt', 'third-copy.txt']);

  // Detail: revisions latest-first, audit actions complete and content-free.
  const detail = await app.getDetail(doc0.id);
  assert.deepEqual(detail.revisions.map((r) => r.revision), [2, 1]);
  assert.deepEqual(detail.revisions.map((r) => r.action), ['trash', 'import']);
  assert.deepEqual(detail.revisions[1].changedFields, ['import']);
  assert.deepEqual(detail.revisions[0].changedFields, ['trash']);
  assert.equal(detail.revisions[0].snapshot, undefined, 'revision projection must not expose snapshot internals');
  const actions = detail.audit.map((a) => a.action);
  assert.equal(actions.filter((a) => a === 'document.import').length, 1, actions.join(','));
  assert.equal(actions.filter((a) => a === 'document.duplicate_import').length, 2, actions.join(','));
  assert.equal(actions.filter((a) => a === 'document.trash').length, 1, actions.join(','));
  assert.ok(detail.audit.every((a) => ISO_UTC.test(a.at) && typeof a.actor === 'string' && (a.detail === null || typeof a.detail === 'object')));
  assert.ok(!JSON.stringify(detail.audit).includes(secret), 'audit must not embed document body');

  // The duplicate history is also visible from the DB audit log and never stores body.
  const auditRows = dbRows(app, "SELECT action, entity_type, entity_id, detail_json FROM audit_log WHERE entity_id = ? ORDER BY id", doc0.id);
  for (const row of auditRows) {
    assert.ok(!String(row.detail_json ?? '').includes(secret));
    assert.equal(row.entity_type, 'document');
  }
});

test('same original filename with different content creates distinct documents', async (t) => {
  const app = await useTestApp(t);
  const a = await app.importRaw('同名.txt', Buffer.from('同名内容 A\n'));
  const b = await app.importRaw('同名.txt', Buffer.from('同名内容 B\n'));
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.body.status, 'imported');
  assert.equal(b.body.status, 'imported');
  assert.notEqual(a.body.document.id, b.body.document.id);
  assert.equal(a.body.document.originalName, '同名.txt');
  assert.equal(b.body.document.originalName, '同名.txt');
  assert.equal((await app.list()).total, 2);
  assert.equal(listFilesRecursive(path.join(app.dataDir, 'objects')).length, 2);
  assert.ok(existsSync(objectFile(app, a.body.document)));
  assert.ok(existsSync(objectFile(app, b.body.document)));
});

test('zero-byte and truncated/corrupt inputs never corrupt state or raw originals', async (t) => {
  const app = await useTestApp(t);
  const zero = Buffer.alloc(0);

  // Binary formats without their signature are rejected outright.
  for (const name of ['zero.pdf', 'zero.png', 'zero.jpg', 'zero.docx', 'zero.xlsx', 'zero.pptx']) {
    const res = await app.importRaw(name, zero);
    assert.equal(res.status, 415, `${name}: ${res.status} ${res.text}`);
    assert.equal(typeof res.body?.error?.code, 'string');
  }
  // Text formats with zero bytes are either rejected or archived as "empty";
  // neither may produce a bogus ready document or a partial object.
  for (const name of ['zero.txt', 'zero.md', 'zero.csv']) {
    const res = await app.importRaw(name, zero);
    if (res.status === 200) {
      const doc = res.body.document;
      assert.equal(doc.sizeBytes, 0);
      assert.equal(doc.sha256, sha256(zero));
      assert.equal(readObject(app, doc).length, 0);
      const detail = await app.waitForExtraction(doc.id);
      assert.ok(['empty', 'ready'].includes(detail.document.contentStatus), `${name}: ${detail.document.contentStatus}`);
      if (detail.document.contentStatus === 'empty') {
        assert.equal(detail.excerpt, '');
        assert.equal((await app.list({ q: 'anything' })).items.some((x) => x.id === doc.id), false);
      }
    } else {
      assert.ok(res.status >= 400 && res.status < 500, `${name}: ${res.status}`);
      assert.equal(typeof res.body?.error?.code, 'string');
    }
  }
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);

  // Signature-only "corrupt" binaries are archived as deferred; the raw bytes
  // are immutable and no parser is invoked in phase 1.
  const truncated = [
    ['truncated.pdf', Buffer.from('%PDF-')],
    ['truncated.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ['truncated.jpg', Buffer.from([0xff, 0xd8, 0xff])],
    ['truncated.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04])],
    ['truncated.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00])],
    ['truncated.pptx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xde, 0xad])],
  ];
  const accepted = [];
  for (const [name, data] of truncated) {
    const res = await app.importRaw(name, data);
    if (res.status === 200) {
      const doc = res.body.document;
      accepted.push({ name, data, doc });
      assert.equal(doc.contentStatus, 'deferred');
      assert.equal(readObject(app, doc).equals(data), true, `${name}: raw bytes preserved`);
      assert.equal(doc.sha256, sha256(data));
      assert.ok(objectFile(app, doc).startsWith(path.join(app.dataDir, 'objects') + path.sep));
      assert.equal(await app.getDoc(doc.id).then((d) => d.contentStatus), 'deferred');
    } else {
      // A Host is allowed to be stricter than signature-only, but must reject cleanly.
      assert.equal(res.status, 415, `${name}: ${res.status} ${res.text}`);
    }
  }
  if (accepted.length > 0) {
    const detail = await app.getDetail(accepted[0].doc.id);
    assert.equal(detail.excerpt, '');
    await app.trash(accepted[0].doc.id);
    assert.equal(readObject(app, accepted[0].doc).equals(accepted[0].data), true, 'trash must not alter raw');
  }

  // A valid text import still works and the DB/object counts stay consistent.
  const ok = await importReadyText(app, 'after-corrupt.txt', '损坏测试后的正常内容 关键词\n');
  assert.equal(ok.contentStatus, 'ready');
  const totalDocs = (await app.list()).total + (await app.list({ view: 'trash' })).total;
  const objectFiles = listFilesRecursive(path.join(app.dataDir, 'objects'));
  assert.equal(objectFiles.length, totalDocs, 'objects must exist only for accepted documents');
  const docRows = dbRows(app, 'SELECT id, sha256, size_bytes FROM documents');
  for (const row of docRows) {
    const file = path.join(app.dataDir, 'objects', row.sha256.slice(0, 2), row.sha256);
    assert.ok(existsSync(file), `object missing for ${row.id}`);
    assert.equal(statSync(file).size, row.size_bytes);
  }
  // Zero-size accepted docs (if any) must not leave derived junk.
  for (const row of dbRows(app, "SELECT id, content_status FROM documents WHERE size_bytes = 0")) {
    assert.notEqual(row.content_status, 'ready');
  }
});

test('raw object stays immutable across metadata updates, trash and restore', async (t) => {
  const app = await useTestApp(t);
  const body = Buffer.from('原始对象不可变 RAW-IMMUTABLE\n第二行\n', 'utf8');
  const res = await app.importRaw('immutable.txt', body);
  assert.equal(res.status, 200);
  const doc = res.body.document;
  const objPath = objectFile(app, doc);
  const before = { sha: doc.sha256, bytes: readObject(app, doc), mode: statSync(objPath).mode & 0o777 };
  assert.deepEqual(readObject(app, doc), body);

  await app.updateDoc(doc.id, { title: '新标题', sourceNote: '新来源', keywords: ['不可变'] });
  assert.equal(readObject(app, doc).equals(before.bytes), true);
  assert.equal(statSync(objPath).mode & 0o777, before.mode);
  await app.waitForExtraction(doc.id);
  await app.trash(doc.id);
  assert.equal(readObject(app, doc).equals(before.bytes), true);
  await app.restore(doc.id);
  assert.equal(readObject(app, doc).equals(before.bytes), true);
  assert.equal(sha256(readObject(app, doc)), before.sha);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM files WHERE document_id = ?', doc.id)[0].c, 1);
  assert.equal(listFilesRecursive(path.join(app.dataDir, 'objects')).length, 1);
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
});

test('concurrent imports of the same content produce exactly one active document', async (t) => {
  const app = await useTestApp(t);
  const line = '并发导入唯一关键词 CONCURRENT-UNIQUE-TOKEN 第%d行\n';
  const text = Buffer.from(Array.from({ length: 3000 }, (_, i) => line.replace('%d', String(i))).join(''), 'utf8');
  assert.ok(text.length > 100_000, `payload should be large enough to interleave (${text.length}B)`);

  const names = ['race-1.txt', 'race-2.txt', 'race-3.txt'];
  const observed = names.map(() => makeObservedStream([text.subarray(0, 40000), text.subarray(40000, 90000), text.subarray(90000)]));
  const results = await Promise.all(names.map((name, i) => app.importRaw(name, text, {
    bodyStream: observed[i].stream,
  })));
  for (let i = 0; i < names.length; i += 1) {
    assert.equal(results[i].status, 200, `${names[i]}: ${results[i].status} ${results[i].text}`);
    assert.equal(typeof results[i].body?.document?.id, 'string');
    assert.equal(observed[i].state.pulled, observed[i].total, `${names[i]}: upload body drain`);
    assert.equal(observed[i].state.cancelled, false);
  }
  const ids = new Set(results.map((r) => r.body.document.id));
  assert.equal(ids.size, 1, `all responses must reference one document: ${[...ids].join(', ')}`);
  const statuses = results.map((r) => r.body.status);
  assert.equal(statuses.filter((s) => s === 'imported').length, 1, `statuses: ${statuses.join(',')}`);
  assert.equal(statuses.filter((s) => s === 'duplicate').length, 2, `statuses: ${statuses.join(',')}`);

  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM documents')[0].c, 1);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM files')[0].c, 1);
  assert.equal(listFilesRecursive(path.join(app.dataDir, 'objects')).length, 1);
  assert.equal(dbRows(app, "SELECT COUNT(*) AS c FROM imports WHERE result = 'duplicate'")[0].c, 2);
  assert.equal(dbRows(app, "SELECT COUNT(*) AS c FROM imports WHERE result = 'imported'")[0].c, 1);

  // Extraction still settles and the unique body token is searchable once.
  const id = [...ids][0];
  const detail = await app.waitForExtraction(id);
  assert.equal(detail.document.contentStatus, 'ready');
  const found = await app.list({ q: 'CONCURRENT-UNIQUE-TOKEN' });
  assert.equal(found.total, 1);
  assert.equal(found.items[0].id, id);
  assert.equal(found.items[0].snippet.includes('[[CONCURRENT-UNIQUE-TOKEN]]'), true);
  assert.deepEqual(readdirSync(path.join(app.dataDir, 'tmp')), []);
});
