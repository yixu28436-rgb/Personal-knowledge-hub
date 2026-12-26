/**
 * Plugin wiring and HTTP route behaviour:
 * - apply registers POST /api/pkh/rpc (buffered JSON envelope), POST
 *   /api/pkh/import (streaming) and GET /api/pkh/file (buffered) through
 *   ctx.connection.fetch; no legacy connection.rpc channel.
 * - RPC route envelope/error shapes.
 * - import JSON error shapes, 413/415/404/400 and lastModified handling.
 * - download headers (RFC 5987), trashed access, 404s, path containment.
 *
 * Real Transport authentication (401/403 for non-owner/forged credentials) is
 * enforced by Connection's /api bridge and is covered by the live-broker test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { apply as pluginApply, inject as pluginInject } from '../lib/host/plugin.js';
import {
  createFakeContext,
  createPluginTestApp,
  createTempDir,
  createTestApp,
  fixture,
  objectFile,
  removeTempDir,
  useTestApp,
  withRawDb,
} from './helpers.js';

function importUrlFor(app, name, opts = {}) {
  return app.buildImportRequest(name, Buffer.alloc(0), opts).url;
}

function rfc5987(value) {
  return encodeURIComponent(value).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

test('plugin apply registers the three /api/pkh fetch routes and the RPC route works end to end', async (t) => {
  assert.deepEqual(pluginInject, ['connection']);
  const app = await createPluginTestApp();
  t.after(() => app.close());

  // No legacy rpc channel; exactly the three exact fetch routes.
  assert.equal(app.state.rpc.size, 0, 'deprecated connection.rpc channel must not be used');
  assert.deepEqual([...app.state.routes.keys()].sort(), ['/api/pkh/file', '/api/pkh/import', '/api/pkh/rpc']);
  for (const p of ['/api/pkh/file', '/api/pkh/import', '/api/pkh/rpc']) {
    assert.equal(app.state.routes.get(p).path, p);
  }
  const rpcRoute = app.state.routes.get('/api/pkh/rpc');
  const importRoute = app.state.routes.get('/api/pkh/import');
  const fileRoute = app.state.routes.get('/api/pkh/file');
  assert.deepEqual(rpcRoute.methods, ['POST']);
  assert.equal(rpcRoute.requestBody, 'buffered');
  assert.deepEqual(importRoute.methods, ['POST']);
  assert.equal(importRoute.requestBody, 'streaming');
  assert.deepEqual(fileRoute.methods, ['GET']);
  assert.equal(fileRoute.requestBody, 'buffered');
  assert.equal(typeof app.result.pluginApp?.stop, 'function', 'apply returns the app object');
  assert.equal(app.result.pluginApp.dataDir, app.dataDir);

  // POST /api/pkh/rpc success envelope + headers.
  const settings = await app.rpcHttp({ endpoint: 'settings.get', payload: {} });
  assert.equal(settings.status, 200);
  assert.equal(settings.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(settings.headers.get('cache-control'), 'no-store');
  assert.equal(settings.body.ok, true);
  assert.equal(settings.body.value.phase, 1);
  assert.equal(settings.body.value.dataDir, app.dataDir);
  assert.equal('error' in settings.body, false);

  // Business errors remain HTTP 200 with an error envelope.
  const unknown = await app.rpcHttp({ endpoint: 'not.an.endpoint', payload: {} });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body.ok, false);
  assert.equal(unknown.body.error.code, 'unknown_endpoint');
  const badPayload = await app.rpcHttp({ endpoint: 'documents.list', payload: [] });
  assert.equal(badPayload.status, 200);
  assert.equal(badPayload.body.ok, false);
  assert.equal(badPayload.body.error.code, 'bad_request');

  // Malformed / non-object request bodies → HTTP 400 with an envelope.
  for (const [label, body] of [
    ['invalid JSON', '{bad json'],
    ['array', [1, 2]],
    ['number', 42],
    ['string', 'hello'],
    ['null', null],
  ]) {
    const res = await app.rpcHttp(body);
    assert.equal(res.status, 400, `${label}: ${res.text}`);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.body?.ok, false, label);
    assert.equal(res.body?.error?.code, 'bad_request', label);
    assert.equal(typeof res.body.error.message, 'string');
    assert.ok(res.body.error.message.length > 0);
  }
  // Empty object: envelope with unknown endpoint (not a crash).
  const emptyBody = await app.rpcHttp({});
  assert.equal(emptyBody.status, 200);
  assert.equal(emptyBody.body.ok, false);
  assert.equal(emptyBody.body.error.code, 'unknown_endpoint');
  // Payload may be omitted.
  const noPayload = await app.rpcHttp({ endpoint: 'overview.get' });
  assert.equal(noPayload.status, 200);
  assert.equal(noPayload.body.ok, true);

  // Import + metadata + download all work through the registered routes.
  const imported = await app.importRaw('via-route.txt', Buffer.from('路由导入 内容\n', 'utf8'));
  assert.equal(imported.status, 200, imported.text);
  assert.equal(imported.body.status, 'imported');
  const list = await app.rpcOk('documents.list', {});
  assert.equal(list.total, 1);
  assert.equal(list.items[0].id, imported.body.document.id);
  await app.waitForExtraction(imported.body.document.id);
  const dl = await app.download(imported.body.document.id);
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), '路由导入 内容\n');

  // Disposing the plugin removes the routes (and closes the DB).
  await app.close();
  assert.equal(app.state.routes.size, 0, 'routes must be disposed on plugin unload');
  assert.equal(app.state.rpc.size, 0);
});

test('plugin-mode split RPC calls and import/download helpers reach the routes', async (t) => {
  // A second, independent plugin-mode app proves the helper path works without
  // touching the legacy direct rpcHandler/importRequest return values.
  const app = await createPluginTestApp();
  t.after(() => app.close());
  const folder = (await app.rpcOk('folders.create', { name: '插件文件夹' })).folder;
  const res = await app.importRaw('plugin-helper.txt', Buffer.from('插件助手 内容\n', 'utf8'), { folderId: folder.id });
  assert.equal(res.body.document.folderId, folder.id);
  const detail = await app.getDetail(res.body.document.id);
  assert.equal(detail.document.folderName, '插件文件夹');
  assert.equal(detail.downloadUrl, `api/pkh/file?id=${encodeURIComponent(detail.document.id)}`);
  const dl = await app.download(detail.document.id);
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), '插件助手 内容\n');
  await app.rpcError('documents.get', { id: 'missing' }, 'not_found');
});

test('import route returns JSON errors and status codes (400/404/413/415) with safe Chinese messages', async (t) => {
  const app = await createPluginTestApp({ limits: { maxFileBytes: 100, maxImageBytes: 50 } });
  t.after(() => app.close());
  const okText = Buffer.from('小文本\n', 'utf8');

  async function expectJsonError(res, status, code, label) {
    assert.equal(res.status, status, `${label}: ${res.status} ${res.text}`);
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8', label);
    assert.equal(res.headers.get('cache-control'), 'no-store', label);
    assert.equal(typeof res.body, 'object', `${label}: body must be JSON (${res.text})`);
    assert.equal(res.body.error?.code, code, `${label}: ${JSON.stringify(res.body)}`);
    assert.equal(typeof res.body.error.message, 'string', label);
    assert.ok(res.body.error.message.length > 0, label);
    assert.match(res.body.error.message, /[\u4e00-\u9fff]/, `${label}: message should be Chinese: ${res.body.error.message}`);
  }

  // Missing name (query without name) and empty name.
  await expectJsonError(await app.importRaw('x.txt', okText, { query: 'folderId=' }), 400, 'bad_request', 'missing name');
  await expectJsonError(await app.importRaw('', okText), 400, 'bad_request', 'empty name');
  await expectJsonError(await app.importRaw('bad/path.txt', okText), 400, 'bad_request', 'path name');
  // Unsupported extension / signature mismatch.
  await expectJsonError(await app.importRaw('x.exe', okText), 415, 'unsupported_type', 'unsupported extension');
  await expectJsonError(await app.importRaw('fake.pdf', okText), 415, 'unsupported_type', 'bad signature');
  await expectJsonError(await app.importRaw('binary.txt', Buffer.from([0x00, 0x01, 0x02, 0x03, 0x41])), 415, 'unsupported_type', 'binary text');
  // Nonexistent target folder.
  await expectJsonError(await app.importRaw('folder-miss.txt', okText, { folderId: 'missing-folder' }), 404, 'not_found', 'missing folder');
  // Per-file and per-image limits → 413 too_large.
  await expectJsonError(await app.importRaw('too-big.txt', Buffer.alloc(101, 0x61)), 413, 'too_large', 'file limit');
  await expectJsonError(await app.importRaw('too-big.png', fixture('png').data), 413, 'too_large', 'image limit');
  await expectJsonError(await app.importRaw('too-big.jpg', fixture('jpg').data), 413, 'too_large', 'jpeg limit');

  // Successful import shape and headers.
  const ok = await app.importRaw('ok.txt', okText);
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.body.status, 'imported');
  assert.equal(typeof ok.body.document.id, 'string');
  assert.equal((await app.list()).total, 1, 'rejected uploads must not create documents');

  // lastModified: only a valid positive integer within range is used.
  const invalidValues = ['abc', '0', '-3', '1e6', '1.5', '99999999999999999', ''];
  for (const [i, raw] of invalidValues.entries()) {
    const res = await app.importRaw(`lm-${i}.txt`, Buffer.from(`时间测试 ${i}\n`, 'utf8'), { lastModified: raw });
    assert.equal(res.status, 200, `${JSON.stringify(raw)}: ${res.text}`);
    assert.equal(res.body.document.fileCreatedAt, null, `lastModified=${JSON.stringify(raw)} must be ignored`);
  }
  const valid = await app.importRaw('lm-valid.txt', Buffer.from('有效时间\n', 'utf8'), { lastModified: '1700000000123' });
  assert.equal(valid.status, 200, valid.text);
  assert.equal(valid.body.document.fileCreatedAt, new Date(1700000000123).toISOString());
});

test('download route headers, RFC 5987 filename, trashed access and 404/Cache-Control shapes', async (t) => {
  const app = await createPluginTestApp();
  t.after(() => app.close());
  const name = '报告 "最终" 版.txt';
  const body = Buffer.from('下载内容 DOWNLOAD 正文\n', 'utf8');
  const doc = await app.importRaw(name, body);
  assert.equal(doc.status, 200, doc.text);
  const id = doc.body.document.id;

  const res = await app.download(id);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/plain');
  assert.equal(res.headers.get('content-length'), String(body.length));
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const cd = res.headers.get('content-disposition');
  assert.equal(cd, `attachment; filename*=UTF-8''${rfc5987(name)}`);
  assert.equal(cd.startsWith('attachment; filename*=UTF-8\'\''), true);
  assert.equal(/filename\s*=\s*"/.test(cd), false, 'must not add a raw quoted filename parameter');
  assert.equal(/[\r\n]/.test(cd), false, 'header must not contain CR/LF');
  assert.equal(decodeURIComponent(cd.split("UTF-8''")[1]), name, 'RFC 5987 filename must round-trip');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), body);

  // The detail downloadUrl is directly fetchable and resolves to the same file.
  const detail = await app.getDetail(id);
  const viaUrl = await app.state.routes.get('/api/pkh/file').fetch(new Request(`http://127.0.0.1/${detail.downloadUrl}`));
  assert.equal(viaUrl.status, 200);
  assert.deepEqual(Buffer.from(await viaUrl.arrayBuffer()), body);

  // ASCII names still use filename* only.
  const ascii = await app.importRaw('plain.txt', Buffer.from('纯文本\n', 'utf8'));
  const asciiRes = await app.download(ascii.body.document.id);
  assert.equal(asciiRes.headers.get('content-disposition'), "attachment; filename*=UTF-8''plain.txt");

  // Trashed docs remain downloadable; purged docs return 404 JSON.
  const doomedBody = Buffer.from('待删除下载 内容\n', 'utf8');
  const doomed = await app.importRaw('doomed.txt', doomedBody);
  const doomedId = doomed.body.document.id;
  await app.waitForExtraction(doomedId);
  await app.trash(doomedId);
  const trashedRes = await app.download(doomedId);
  assert.equal(trashedRes.status, 200);
  assert.deepEqual(Buffer.from(await trashedRes.arrayBuffer()), doomedBody);
  const rev = (await app.getDoc(doomedId)).revision;
  const ticket = (await app.rpcOk('documents.purge.request', { id: doomedId, expectedRevision: rev })).ticket;
  await app.rpcOk('documents.purge.confirm', { id: doomedId, ticket });
  const purgedRes = await app.download(doomedId);
  assert.equal(purgedRes.status, 404);
  assert.equal(purgedRes.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(purgedRes.headers.get('cache-control'), 'no-store');
  const purgedBody = await purgedRes.json();
  assert.equal(purgedBody.error.code, 'not_found');
  assert.equal(typeof purgedBody.error.message, 'string');
  assert.match(purgedBody.error.message, /[\u4e00-\u9fff]/);

  // Unknown id → 404 JSON.
  const unknown = await app.download('no-such-doc');
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, 'not_found');

  // Missing / malformed ids → 400 or 404 JSON, never a file.
  const missing = await app.state.routes.get('/api/pkh/file').fetch(new Request('http://127.0.0.1/api/pkh/file'));
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error.code, 'bad_request');
  for (const [label, query] of [
    ['empty', 'id='],
    ['blank', 'id=%20%20'],
    ['traversal', 'id=..%2F..%2Fpackage.json'],
    ['absolute', 'id=%2Fetc%2Fpasswd'],
    ['nul', 'id=bad%00id'],
    ['too long', `id=${'x'.repeat(201)}`],
    ['valid plus traversal', `id=${encodeURIComponent(id)}%2F..%2F..%2Fpackage.json`],
  ]) {
    const resp = await app.state.routes.get('/api/pkh/file').fetch(new Request(`http://127.0.0.1/api/pkh/file?${query}`));
    assert.ok([400, 404].includes(resp.status), `${label}: unexpected status ${resp.status}`);
    const text = await resp.text();
    assert.ok(!text.includes('@local/personal-knowledge-hub'), `${label}: leaked package.json`);
    assert.ok(!text.includes('root:'), `${label}: leaked host file`);
    const parsed = JSON.parse(text);
    assert.equal(typeof parsed.error?.code, 'string', `${label}: JSON error expected`);
    assert.ok(['bad_request', 'not_found'].includes(parsed.error.code), `${label}: ${parsed.error.code}`);
  }

  // Non-GET methods are refused by the handler with a JSON error.
  const postRes = await app.state.routes.get('/api/pkh/file').fetch(new Request(`http://127.0.0.1/api/pkh/file?id=${encodeURIComponent(id)}`, { method: 'POST' }));
  assert.equal(postRes.status, 405);
  const postBody = await postRes.json();
  assert.equal(postBody.error.code, 'bad_request');
  assert.equal(typeof postBody.error.message, 'string');
});

test('download path containment: tampered blob_path outside objects/ or wrong shard is rejected; missing object is 404', async (t) => {
  const app = await useTestApp(t);
  const body = Buffer.from('越界下载测试 BOUNDARY 内容\n', 'utf8');
  const imported = await app.importRaw('contained.txt', body);
  const id = imported.body.document.id;
  assert.equal(imported.status, 200, imported.text);
  const doc = imported.body.document;
  const original = withRawDb(app, (db) => db.prepare('SELECT blob_path, sha256, size_bytes FROM files WHERE document_id = ?').get(id));
  assert.ok(original.blob_path.startsWith('objects/'));

  // Sanity: normal download works before tampering.
  const before = await app.download(id);
  assert.equal(before.status, 200);
  assert.deepEqual(Buffer.from(await before.arrayBuffer()), body);

  // Point files.blob_path outside objects/ — must not leak package files.
  withRawDb(app, (db) => {
    db.prepare('UPDATE files SET blob_path = ? WHERE document_id = ?').run('../../package.json', id);
  }, { write: true });
  const escaped = await app.download(id);
  assert.equal(escaped.status, 404, `expected 404, got ${escaped.status}`);
  const escapedText = await escaped.text();
  assert.ok(!escapedText.includes('@local/personal-knowledge-hub'));
  assert.equal(JSON.parse(escapedText).error.code, 'not_found');

  // Point blob_path at another object's shard while the doc sha stays unchanged.
  withRawDb(app, (db) => {
    db.prepare('UPDATE files SET blob_path = ? WHERE document_id = ?').run(`objects/00/${'0'.repeat(64)}`, id);
  }, { write: true });
  assert.equal((await app.download(id)).status, 404, 'wrong shard/sha path must be rejected');

  // Restore the real blob_path: the file is served again (no lasting corruption).
  withRawDb(app, (db) => {
    db.prepare('UPDATE files SET blob_path = ? WHERE document_id = ?').run(original.blob_path, id);
  }, { write: true });
  const restored = await app.download(id);
  assert.equal(restored.status, 200);
  assert.deepEqual(Buffer.from(await restored.arrayBuffer()), body);

  // Missing raw object → 404 JSON, raw hash/size checks stay intact.
  const removed = await importReadyTextForDownload(app, 'missing-object.txt', '缺失对象 内容\n');
  const removedObject = objectFile(app, removed);
  assert.equal(existsSync(removedObject), true);
  const saved = Buffer.from([...Buffer.from('缺失对象 内容\n', 'utf8')]);
  // Delete the object; the route must report 404 without throwing.
  (await import('node:fs')).rmSync(removedObject);
  const missingRes = await app.download(removed.id);
  assert.equal(missingRes.status, 404);
  assert.equal((await missingRes.json()).error.code, 'not_found');
  // Recreate it (same bytes) and confirm recovery.
  (await import('node:fs')).writeFileSync(removedObject, saved, { mode: 0o600 });
  const recovered = await app.download(removed.id);
  assert.equal(recovered.status, 200);
  assert.deepEqual(Buffer.from(await recovered.arrayBuffer()), saved);
  assert.ok(objectFile(app, removed).includes(path.join('objects', removed.sha256.slice(0, 2))));
});

async function importReadyTextForDownload(app, name, text) {
  const res = await app.importRaw(name, Buffer.from(text, 'utf8'));
  assert.equal(res.status, 200, res.text);
  await app.waitForExtraction(res.body.document.id);
  return res.body.document;
}

test('createApp (non-plugin) still exposes importRequest/fileRequest and a direct rpcHandler with owner checks', async (t) => {
  // Guards the contract-level API independent of the plugin wiring.
  const app = await useTestApp(t);
  assert.equal(typeof app.result.rpcHandler, 'function');
  assert.equal(typeof app.result.importRequest, 'function');
  assert.equal(typeof app.result.fileRequest, 'function');
  assert.equal(typeof app.result.stop, 'function');
  assert.equal(typeof app.result.whenIdle, 'function');
  assert.equal(app.result.importFile, app.result.importRequest);
  assert.equal(app.result.rpc, app.result.rpcHandler);
  assert.equal(app.result.download, app.result.fileRequest);
  // Non-owner forged peer is rejected by the handler itself (the real /api
  // bridge does this before the route; the live broker test covers that path).
  const forged = await app.callRpc('settings.get', {}, { peer: { principal: { kind: 'user' } } });
  assert.equal(forged.ok, false);
  assert.equal(forged.error.code, 'forbidden');
});
