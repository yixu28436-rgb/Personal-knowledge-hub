/**
 * Self-tests for scripts/check.mjs: it must pass on the real project, fail on
 * missing files/broken JSON/stale client.js/policy violations, catch injected
 * security risks in client code, and never modify the project.
 *
 * To keep the suite fast, failure scenarios are grouped into a single mutated
 * temporary copy (each check runs independently, so one check run can assert
 * several failures at once).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT, createTempDir, removeTempDir, sha256 } from './helpers.js';

const CHECK_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'check.mjs');

function runCheck(root) {
  return spawnSync(process.execPath, [CHECK_SCRIPT, '--root', root], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    timeout: 180_000,
  });
}

function copyProject(t) {
  const dir = createTempDir('pkh-tooling-');
  t.after(() => removeTempDir(dir));
  cpSync(PROJECT_ROOT, dir, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(PROJECT_ROOT, src);
      if (rel === 'node_modules' || rel.startsWith(`node_modules${path.sep}`)) return false;
      if (rel === '.git' || rel.startsWith(`.git${path.sep}`)) return false;
      return true;
    },
  });
  return dir;
}

function snapshotClient(dir) {
  const files = ['client.js', ...readdirSync(path.join(dir, 'client-src')).sort().map((f) => `client-src/${f}`)];
  return new Map(files.map((rel) => [rel, sha256(readFileSync(path.join(dir, rel)))]));
}

function rebuildClient(dir) {
  const res = spawnSync(process.execPath, ['scripts/build-client.mjs'], { cwd: dir, encoding: 'utf8', timeout: 120_000 });
  assert.equal(res.status, 0, `temp build failed: ${res.stderr || res.stdout}`);
}

function hasFail(output, pattern) {
  return output.split('\n').some((line) => /^\s*FAIL /.test(line) && pattern.test(line));
}

test('check.mjs passes on the real project, confirms build consistency and is read-only', () => {
  const before = snapshotClient(PROJECT_ROOT);
  const res = runCheck(PROJECT_ROOT);
  assert.equal(res.status, 0, `check failed:\n${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /Summary: \d+ passed, 0 failed/);
  assert.equal(/^\s*FAIL/m.test(res.stdout), false, res.stdout);
  assert.ok(res.stdout.includes('client.js matches the deterministic build of client-src'), 'build --check must be reported');
  assert.ok(res.stdout.includes('plugin registers the three /api/pkh fetch routes'), 'plugin route check must run');
  assert.deepEqual(snapshotClient(PROJECT_ROOT), before, 'check.mjs must not modify client.js/client-src');
});

test('check fails on missing files, broken locale JSON, host policy violation, wrong plugin route and stale bundle', (t) => {
  const dir = copyProject(t);

  // 1) Required files missing (one config file + one icon).
  rmSync(path.join(dir, 'cordis.patch.yml'));
  rmSync(path.join(dir, 'icon.svg'));
  // 2) Broken locale JSON.
  writeFileSync(path.join(dir, 'locale', 'zh.json'), '{ "meta": ', 'utf8');
  // 3) Forbidden network builtin in a host module.
  const corePath = path.join(dir, 'lib', 'host', 'core.js');
  writeFileSync(corePath, `${readFileSync(corePath, 'utf8')}\nimport http from 'node:http'\n`, 'utf8');
  // 4) Plugin no longer registers the exact /api/pkh/rpc route.
  const pluginPath = path.join(dir, 'lib', 'host', 'plugin.js');
  writeFileSync(
    pluginPath,
    readFileSync(pluginPath, 'utf8').replace("const RPC_PATH = '/api/pkh/rpc'", "const RPC_PATH = '/api/pkh/rpc-legacy'"),
    'utf8',
  );
  // 5) client.js is stale relative to client-src (trailing comment is enough).
  const bundlePath = path.join(dir, 'client.js');
  writeFileSync(bundlePath, `${readFileSync(bundlePath, 'utf8')}\n// manual edit not produced by the build\n`, 'utf8');

  const res = runCheck(dir);
  assert.equal(res.status, 1, `check should fail:\n${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /Summary: \d+ passed, [1-9]\d* failed/);

  assert.match(res.stdout, /missing:.*cordis\.patch\.yml/);
  assert.match(res.stdout, /missing:.*icon\.svg/);
  assert.ok(hasFail(res.stdout, /locale JSON files parse/), res.stdout);
  assert.match(res.stdout, /locale\/zh\.json/);
  assert.ok(hasFail(res.stdout, /host uses only node built-ins and relative imports/), res.stdout);
  assert.match(res.stdout, /forbidden builtin "node:http"/);
  assert.ok(hasFail(res.stdout, /plugin registers the three \/api\/pkh fetch routes/), res.stdout);
  assert.match(res.stdout, /plugin\.js must register route \/api\/pkh\/rpc/);
  assert.ok(hasFail(res.stdout, /client\.js matches the deterministic build/), res.stdout);
  // The host source scanner itself stays clean (the failure is the import policy).
  assert.equal(hasFail(res.stdout, /host source has no network\/exec\/eval\/HTML risks/), false, res.stdout);
});

test('check catches injected eval/innerHTML/dangerouslySetInnerHTML risks in client code (even after rebuilding)', (t) => {
  const dir = copyProject(t);
  const riskyFile = path.join(dir, 'client-src', '99-injected-risk.js');
  writeFileSync(riskyFile, [
    '// injected by the check self-test',
    "const pkhInjectedEval = eval('1 + 1');",
    "const pkhInjectedInner = document.body.innerHTML;",
    "const pkhInjectedProps = { dangerouslySetInnerHTML: { __html: '<b>x</b>' } };",
    '',
  ].join('\n'), 'utf8');
  // Rebuild so the only failing check is the risk scanner (not build staleness).
  rebuildClient(dir);
  const res = runCheck(dir);
  assert.equal(res.status, 1, `check should catch injected risks:\n${res.stdout}`);
  assert.ok(hasFail(res.stdout, /client source has no external URL\/HTML\/network\/credential risks/), res.stdout);
  assert.match(res.stdout, /dynamic code execution \(eval\)/);
  assert.match(res.stdout, /HTML injection sink/);
  assert.match(res.stdout, /99-injected-risk\.js/);
  assert.equal(hasFail(res.stdout, /client\.js matches the deterministic build/), false, res.stdout);
  // The check must not have modified the client sources or bundle.
  assert.ok(existsSync(riskyFile));
  assert.match(readFileSync(riskyFile, 'utf8'), /pkhInjectedEval/);
});

test('the real client API layer references all three relative /api/pkh routes only', () => {
  const clientApi = readFileSync(path.join(PROJECT_ROOT, 'client-src', '03-api.js'), 'utf8');
  for (const route of ['api/pkh/rpc', 'api/pkh/import', 'api/pkh/file']) {
    assert.ok(clientApi.includes(route), `client API layer must reference ${route}`);
  }
  assert.equal(/['"`]\/api\//.test(clientApi), false, 'client must not use absolute /api/... paths');
});
