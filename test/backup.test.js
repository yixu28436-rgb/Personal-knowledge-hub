/**
 * Smoke tests for scripts/backup.mjs (phase-1 logical backup helper):
 * live-consistent SQLite snapshot, object/derived copy, manifest, sha256
 * sidecar, tar extraction, default output path, source left untouched and
 * clear failures. Restore itself stays manual/phase 4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  PROJECT_ROOT,
  createTempDir,
  createTestApp,
  fixture,
  importReadyText,
  objectFile,
  readDerivedText,
  readObject,
  removeTempDir,
  sha256,
  withRawDb,
} from './helpers.js';

const BACKUP_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'backup.mjs');
const HAS_TAR = spawnSync('tar', ['--version'], { encoding: 'utf8', timeout: 10_000 }).status === 0;
const TAR_SKIP = HAS_TAR ? false : 'system tar is not available';

function runBackup(args, { timeout = 60_000, tmpDir } = {}) {
  return spawnSync(process.execPath, [BACKUP_SCRIPT, ...args], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    timeout,
    env: { ...process.env, ...(tmpDir ? { TMPDIR: tmpDir } : {}) },
  });
}

function tarList(archive) {
  return spawnSync('tar', ['-tzf', archive], { encoding: 'utf8', timeout: 60_000 });
}

function tarExtract(archive, dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return spawnSync('tar', ['-xzf', archive, '-C', dir], { encoding: 'utf8', timeout: 60_000 });
}

function findFile(dir, predicate) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, predicate);
      if (found) return found;
    } else if (predicate(full)) return full;
  }
  return null;
}

test('backup creates a verifiable archive of a live temp hub (snapshot, objects, derived, manifest)', { skip: TAR_SKIP }, async (t) => {
  const root = createTempDir('pkh-backup-');
  t.after(() => removeTempDir(root));
  const dataDir = path.join(root, 'data');
  const app = await createTestApp({ dataDir });
  t.after(() => app.close());

  const textBody = Buffer.from('备份文本 BACKUP 内容\n第二行\n', 'utf8');
  const pdfBody = fixture('pdf').data;
  const textDoc = await importReadyText(app, 'backup-text.txt', textBody.toString('utf8'));
  await app.updateDoc(textDoc.id, { title: '备份标题', tagNames: ['备份标签'] });
  const folder = (await app.rpcOk('folders.create', { name: '备份文件夹' })).folder;
  const pdf = await app.importBuffer('backup.pdf', pdfBody, { folderId: folder.id });
  assert.equal(pdf.document.contentStatus, 'deferred');
  assert.equal((await app.list()).total, 2);
  const textObject = objectFile(app, textDoc);
  const pdfObject = objectFile(app, pdf.document);
  const derivedTextFile = path.join(dataDir, 'derived', textDoc.id, 'text.txt');
  const before = {
    textObject: sha256(readFileSync(textObject)),
    pdfObject: sha256(readFileSync(pdfObject)),
    derived: readFileSync(derivedTextFile, 'utf8'),
    list: (await app.list()).items.map((i) => [i.id, i.title]),
  };
  // Dedicated TMPDIR so staging cleanup is deterministic and independent of /tmp.
  const scratchTmp = path.join(root, 'scratch-tmp');
  mkdirSync(scratchTmp, { recursive: true, mode: 0o700 });

  // Run while the app is still open: VACUUM INTO must still produce a consistent snapshot.
  const outDir = path.join(root, 'my backups');
  const archive = path.join(outDir, 'hub backup.tar.gz');
  const res = runBackup(['--data-dir', dataDir, '--out', archive], { tmpDir: scratchTmp });
  assert.equal(res.status, 0, `backup failed: ${res.stderr}\n${res.stdout}`);
  assert.equal(typeof res.stdout, 'string');
  const summary = JSON.parse(res.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.backup, archive);
  assert.equal(summary.bytes, statSync(archive).size);
  assert.equal(summary.sha256, sha256(readFileSync(archive)));
  assert.ok(existsSync(archive));
  assert.ok(existsSync(`${archive}.sha256`));
  assert.equal(readFileSync(`${archive}.sha256`, 'utf8'), `${summary.sha256}  ${path.basename(archive)}\n`);

  // Manifest content.
  const manifest = summary.manifest;
  assert.equal(manifest.format, 'pkh-backup');
  assert.equal(manifest.formatVersion, 1);
  assert.equal(manifest.pluginVersion, '0.1.0');
  assert.equal(manifest.sourceDataDir, dataDir);
  assert.equal(manifest.archive, path.basename(archive));
  assert.equal(manifest.schema.version, 1);
  assert.equal(typeof manifest.schema.userVersion, 'number');
  assert.equal(manifest.counts.documents, 2);
  assert.equal(manifest.counts.objectFiles, 2);
  assert.equal(manifest.counts.derivedFiles, 1);
  assert.equal(manifest.counts.revisions, 3, 'text import + text update + pdf import');
  assert.ok(manifest.counts.auditEntries >= 4);
  assert.match(manifest.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

  // Archive listing + extraction.
  const list = tarList(archive);
  assert.equal(list.status, 0, list.stderr);
  assert.ok(list.stdout.includes('./manifest.json') || list.stdout.includes('manifest.json'));
  assert.ok(list.stdout.includes('db/knowledge.sqlite'));
  assert.ok(list.stdout.includes('objects/'));
  assert.ok(list.stdout.includes('derived/'));
  const extractDir = path.join(root, 'extracted');
  const extract = tarExtract(archive, extractDir);
  assert.equal(extract.status, 0, extract.stderr);
  const extractedManifest = JSON.parse(readFileSync(path.join(extractDir, 'manifest.json'), 'utf8'));
  assert.deepEqual(extractedManifest.counts, manifest.counts);
  const extractedDbPath = path.join(extractDir, 'db', 'knowledge.sqlite');
  assert.ok(existsSync(extractedDbPath));
  const db = new DatabaseSync(extractedDbPath, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    const docs = db.prepare('SELECT id, title, original_name, sha256 FROM documents ORDER BY rowid').all();
    assert.equal(docs.length, 2);
    assert.equal(docs.find((d) => d.id === textDoc.id).title, '备份标题');
    assert.equal(docs.find((d) => d.id === textDoc.id).sha256, sha256(textBody));
    assert.equal(docs.find((d) => d.id === pdf.document.id).original_name, 'backup.pdf');
    assert.equal(Number(db.prepare('SELECT COUNT(*) AS c FROM files').get().c), 2);
    assert.equal(Number(db.prepare('SELECT COUNT(*) AS c FROM document_revisions').get().c), 3);
    assert.ok(Number(db.prepare('SELECT COUNT(*) AS c FROM search_chunks').get().c) > 0, 'FTS index is included in the snapshot');
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS c FROM settings WHERE key = 'categories_seeded'").get().c), 1);
  } finally {
    db.close();
  }
  // Extracted objects/derived match the source bytes.
  const extractedTextObj = findFile(path.join(extractDir, 'objects'), (f) => path.basename(f) === textDoc.sha256);
  assert.ok(extractedTextObj, 'text object should be in the archive');
  assert.equal(sha256(readFileSync(extractedTextObj)), before.textObject);
  const extractedPdfObj = findFile(path.join(extractDir, 'objects'), (f) => path.basename(f) === pdf.document.sha256);
  assert.ok(extractedPdfObj);
  assert.equal(sha256(readFileSync(extractedPdfObj)), before.pdfObject);
  const extractedDerived = findFile(path.join(extractDir, 'derived'), (f) => path.basename(f) === 'text.txt');
  assert.ok(extractedDerived);
  assert.equal(readFileSync(extractedDerived, 'utf8'), before.derived);

  // Source untouched: live app still serves the same documents; no staging leftovers.
  assert.deepEqual((await app.list()).items.map((i) => [i.id, i.title]), before.list);
  assert.equal(sha256(readFileSync(textObject)), before.textObject);
  assert.equal(readFileSync(derivedTextFile, 'utf8'), before.derived);
  assert.equal(sha256(readFileSync(pdfObject)), before.pdfObject);
  assert.deepEqual(readdirSync(path.join(dataDir, 'tmp')), []);
  // Backup staging under TMPDIR is cleaned up.
  assert.deepEqual(readdirSync(scratchTmp), [], 'backup must clean its staging directory');
  // Wait for extraction if the app still has queue items, then verify no corruption.
  await app.whenIdle();
  assert.equal((await app.list({ q: '备份文本' })).total, 1, 'text body is searchable after live backup');
  assert.equal((await app.list({ q: 'backup' })).total, 2, 'text + pdf filename are both active');
});

test('backup default output goes under dataDir/backups; empty/missing DB fails cleanly', { skip: TAR_SKIP }, async (t) => {
  const root = createTempDir('pkh-backup-default-');
  t.after(() => removeTempDir(root));
  const dataDir = path.join(root, 'data');
  const app = await createTestApp({ dataDir });
  t.after(() => app.close());
  await importReadyText(app, 'default.txt', '默认备份 内容\n');
  await app.stop();

  const res = runBackup(['--data-dir', dataDir]);
  assert.equal(res.status, 0, `${res.stderr}\n${res.stdout}`);
  const summary = JSON.parse(res.stdout);
  assert.equal(path.dirname(summary.backup), path.join(dataDir, 'backups'));
  assert.match(path.basename(summary.backup), /^personal-knowledge-hub-\d{8}-\d{6}\.tar\.gz$/);
  assert.ok(existsSync(summary.backup));
  assert.ok(existsSync(`${summary.backup}.sha256`));
  assert.equal(summary.manifest.counts.documents, 1);
  assert.equal(summary.manifest.counts.objectFiles, 1);
  // The backup directory itself is excluded from the archive.
  const list = tarList(summary.backup);
  assert.equal(list.stdout.includes('backups/'), false, 'backups/ must not be recursively archived');
  assert.equal(list.stdout.includes('tmp/'), false, 'tmp/ must not be archived');

  // Missing database → non-zero exit, clear message, no output/sidecar created.
  const emptyDir = path.join(root, 'empty');
  mkdirSync(emptyDir, { recursive: true });
  const missingOut = path.join(root, 'missing.tar.gz');
  const missing = runBackup(['--data-dir', emptyDir, '--out', missingOut]);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /knowledge database not found/);
  assert.equal(existsSync(missingOut), false);
  assert.equal(existsSync(`${missingOut}.sha256`), false);

  // Unknown argument → non-zero exit, usage hint.
  const badArg = runBackup(['--nope']);
  assert.notEqual(badArg.status, 0);
  assert.match(badArg.stderr, /backup failed|unknown argument/);

  // Source data is still intact after the failed attempts and after reopening.
  const reopened = await createTestApp({ dataDir });
  t.after(() => reopened.close());
  assert.equal((await reopened.list()).total, 1);
  assert.equal((await reopened.list({ q: '默认备份' })).total, 1);
  const sha = sha256(readFileSync(path.join(dataDir, 'db', 'knowledge.sqlite')));
  assert.match(sha, /^[0-9a-f]{64}$/);
});
