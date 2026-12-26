#!/usr/bin/env node
/**
 * Personal Knowledge Hub — phase 1 static check (no side effects).
 *
 * Usage:
 *   node scripts/check.mjs [--root <dir>] [--verbose]
 *
 * Checks:
 *   - required files exist (package, host entry, client build, locales, patch...)
 *   - all JSON files parse; package metadata matches the phase-1 contract
 *   - `node --check` passes for every JS/MJS source file and client.js
 *   - client.js matches the deterministic build of client-src (`build --check`)
 *   - static risk scan: no network URLs, no eval/new Function, no
 *     dangerouslySetInnerHTML/innerHTML, no child_process/shell execution,
 *     no non-React requires in the client, only built-ins in the host
 *   - client bundle markers: ModuleLoader wrapper id, factory inject, react only
 *   - icon.svg is inline and script-free; cordis.patch.yml points at this package
 *
 * The check never writes inside the project: `build --check` is required to be
 * read-only and we additionally snapshot client.js/client-src and fail if their
 * bytes change.  A temp-copy rebuild is used only when the build script does
 * not support --check (still no project writes).  External commands are only
 * `node --check` and the client build script; no network is used.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..');
const PACKAGE_NAME = '@local/personal-knowledge-hub';
const CLIENT_ID = '@local/personal-knowledge-hub';
const RPC_PATH = '/api/pkh/rpc';
const API_RPC = 'api/pkh/rpc';
const API_IMPORT = 'api/pkh/import';
const API_FILE = 'api/pkh/file';

/* -------------------------------------------------------------------------- */
/* CLI                                                                        */
/* -------------------------------------------------------------------------- */

function parseArgs(argv) {
  const args = { root: DEFAULT_ROOT, verbose: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') {
      args.root = path.resolve(argv[i + 1] || '');
      i += 1;
    } else if (arg.startsWith('--root=')) {
      args.root = path.resolve(arg.slice('--root='.length));
    } else if (arg === '--verbose' || arg === '-v') {
      args.verbose = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/check.mjs [--root <project-dir>] [--verbose]');
      process.exit(0);
    } else {
      console.error(`check: unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return args;
}

/* -------------------------------------------------------------------------- */
/* Result collection                                                          */
/* -------------------------------------------------------------------------- */

const results = [];

function record(group, name, ok, detail) {
  results.push({ group, name, ok: Boolean(ok), detail: detail || '' });
}

function pass(group, name, detail) {
  record(group, name, true, detail);
}

function fail(group, name, detail) {
  record(group, name, false, detail);
}

/** Run a synchronous check function; a throw becomes a failure. */
function check(group, name, fn) {
  try {
    const detail = fn();
    record(group, name, true, typeof detail === 'string' ? detail : '');
  } catch (err) {
    record(group, name, false, err && err.message ? err.message : String(err));
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function readText(file) {
  return readFileSync(file, 'utf8');
}

function rel(root, file) {
  return path.relative(root, file) || '.';
}

function walkFiles(dir, { filter } = {}) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, { filter }));
    else if (!filter || filter(full)) out.push(full);
  }
  return out;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/* -------------------------------------------------------------------------- */
/* JavaScript lexer: strip comments and regex literals, keep strings          */
/* -------------------------------------------------------------------------- */

/**
 * Returns a same-length string where comments and regex literals are replaced
 * by spaces (newlines preserved) and string/template contents are kept.
 * This lets the risk scanner see URLs and identifiers inside strings while
 * ignoring prose in comments and regex patterns such as /https?:\/\//.
 */
export function sanitizeJs(source) {
  const out = [];
  const n = source.length;
  let i = 0;
  let state = 'code';
  let lastSig = '';
  let lastWord = '';
  const templateFrames = []; // brace depth for each active `${ ... }`
  const REGEX_PREFIX_WORDS = new Set([
    'return', 'case', 'throw', 'delete', 'void', 'typeof', 'instanceof', 'in',
    'of', 'yield', 'await', 'else', 'do', 'new',
  ]);
  const REGEX_PREFIX_CHARS = '([{,:;=!&|?+-*%^~<>';

  const regexAllowed = () => {
    if (lastWord && REGEX_PREFIX_WORDS.has(lastWord)) return true;
    if (lastSig === '') return true;
    return REGEX_PREFIX_CHARS.includes(lastSig);
  };

  const blank = (from, to) => {
    for (let k = from; k < to; k += 1) out.push(source[k] === '\n' ? '\n' : ' ');
  };

  while (i < n) {
    const ch = source[i];

    if (state === 'lineComment') {
      if (ch === '\n') {
        out.push('\n');
        state = 'code';
      } else {
        out.push(' ');
      }
      i += 1;
      continue;
    }

    if (state === 'blockComment') {
      if (ch === '*' && source[i + 1] === '/') {
        out.push('  ');
        i += 2;
        state = 'code';
      } else {
        out.push(ch === '\n' ? '\n' : ' ');
        i += 1;
      }
      continue;
    }

    if (state === 'single' || state === 'double') {
      const quote = state === 'single' ? "'" : '"';
      if (ch === '\\') {
        out.push(ch);
        if (i + 1 < n) out.push(source[i + 1]);
        i += 2;
        continue;
      }
      out.push(ch);
      i += 1;
      if (ch === quote) {
        state = 'code';
        lastSig = 'value';
        lastWord = '';
      }
      continue;
    }

    if (state === 'template') {
      if (ch === '\\') {
        out.push(ch);
        if (i + 1 < n) out.push(source[i + 1]);
        i += 2;
        continue;
      }
      if (ch === '`') {
        out.push(ch);
        i += 1;
        state = 'code';
        lastSig = 'value';
        lastWord = '';
        continue;
      }
      if (ch === '$' && source[i + 1] === '{') {
        out.push('${');
        i += 2;
        templateFrames.push(0);
        state = 'code';
        lastWord = '';
        lastSig = '{';
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    // state === 'code'
    if (ch === '\n' || ch === '\r') {
      out.push(ch);
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v') {
      out.push(ch);
      i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      out.push('  ');
      i += 2;
      state = 'lineComment';
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      out.push('  ');
      i += 2;
      state = 'blockComment';
      continue;
    }
    if (ch === '/' && regexAllowed()) {
      // Consume the regex literal, including character classes and flags.
      const start = i;
      i += 1;
      let inClass = false;
      let closed = false;
      while (i < n) {
        const c = source[i];
        if (c === '\n' || c === '\r') break;
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (closed) {
        while (i < n && /[a-z]/i.test(source[i])) i += 1;
        blank(start, i);
        lastSig = 'value';
        lastWord = '';
        continue;
      }
      // Not a valid regex literal after all; emit the slash as division.
      i = start + 1;
      out.push('/');
      lastSig = '/';
      lastWord = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      out.push(ch);
      i += 1;
      state = ch === "'" ? 'single' : ch === '"' ? 'double' : 'template';
      continue;
    }
    if (ch === '{') {
      out.push(ch);
      if (templateFrames.length > 0) templateFrames[templateFrames.length - 1] += 1;
      i += 1;
      lastSig = '{';
      lastWord = '';
      continue;
    }
    if (ch === '}') {
      out.push(ch);
      if (templateFrames.length > 0) {
        const top = templateFrames[templateFrames.length - 1];
        if (top === 0) {
          templateFrames.pop();
          state = 'template';
          lastSig = 'value';
          lastWord = '';
        } else {
          templateFrames[templateFrames.length - 1] = top - 1;
          lastSig = '}';
          lastWord = '';
        }
      } else {
        lastSig = '}';
        lastWord = '';
      }
      i += 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(source[j])) j += 1;
      const word = source.slice(i, j);
      out.push(word);
      i = j;
      lastWord = word;
      lastSig = 'value';
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[0-9A-Za-z_.]/.test(source[j])) j += 1;
      out.push(source.slice(i, j));
      i = j;
      lastWord = '';
      lastSig = 'value';
      continue;
    }
    out.push(ch);
    i += 1;
    lastSig = ch;
    lastWord = '';
  }
  return out.join('');
}

/* -------------------------------------------------------------------------- */
/* Static scan patterns                                                       */
/* -------------------------------------------------------------------------- */

const HOST_FORBIDDEN = [
  { label: 'dynamic code execution (eval)', re: /\beval\s*\(/g },
  { label: 'dynamic code execution (new Function)', re: /\bnew\s+Function\b|\bFunction\s*\(/g },
  {
    label: 'shell/process execution',
    // Note: plain `.exec(` (e.g. SQLite's db.exec, RegExp.exec) is legitimate;
    // only process/shell execution APIs are forbidden.
    re: /\bchild_process\b|node:child_process|\bexecSync\b|\bexecFileSync\b|\bexecFile\b|\bspawnSync\b|\bspawn\s*\(|\bfork\s*\(/g,
  },
  {
    label: 'network API',
    re: /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b|\bhttps?\.request\b|\bhttp2\.connect\b|\bnet\.connect\b|\bnet\.createConnection\b|\btls\.connect\b|\bdns\.(?:lookup|resolve)\b/g,
  },
  { label: 'external URL', re: /\b(?:https?|wss?|ftp):\/\/[^\s'"`)\]}]+/g },
  { label: 'protocol-relative URL', re: /(?:^|[\s'"`(=])\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?\//gi },
  { label: 'HTML injection sink', re: /dangerouslySetInnerHTML|\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\bdocument\.write\b|<script\b/gi },
];

const CLIENT_FORBIDDEN = [
  { label: 'dynamic code execution (eval)', re: /\beval\s*\(/g },
  { label: 'dynamic code execution (new Function)', re: /\bnew\s+Function\b|\bFunction\s*\(/g },
  {
    label: 'HTML injection sink',
    re: /dangerouslySetInnerHTML|\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\bdocument\.write\b|<script\b|<iframe\b/gi,
  },
  {
    label: 'external URL',
    re: /\b(?:https?|wss?|ftp):\/\/[^\s'"`)\]}]+/g,
  },
  { label: 'protocol-relative URL', re: /(?:^|[\s'"`(=])\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?\//gi },
  { label: 'javascript: URL', re: /\bjavascript\s*:/gi },
  { label: 'external network API (XHR/WebSocket)', re: /\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b/g },
  { label: 'CSS @import', re: /@import\b/g },
  { label: 'node/process access from browser code', re: /\bchild_process\b|\bprocess\.(?:env|binding|dlopen)\b|\bnode:fs\b/g },
  { label: 'credential handling in client', re: /\bAuthorization\b|\bBearer\b|\bdocument\.cookie\b|\b(?:accessToken|authToken|sessionToken)\b/g },
];

const FORBIDDEN_CLIENT_REQUIRES = new Set(['react', 'react/jsx-runtime']);

const BLOCKED_HOST_BUILTINS = new Set([
  'http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'child_process', 'cluster', 'vm', 'inspector',
]);

const BUILTIN_SET = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

function scanPatterns(text, patterns) {
  const findings = [];
  for (const { label, re } of patterns) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      const start = match.index + (match[0].startsWith('//') ? 2 : 0);
      findings.push({ label, line: lineOf(text, match.index), sample: match[0].slice(0, 120) });
      if (match[0].length === 0) re.lastIndex += 1;
    }
  }
  return findings;
}

function describeFindings(findings) {
  return findings
    .slice(0, 12)
    .map((f) => `line ${f.line}: ${f.label} (${JSON.stringify(f.sample)})`)
    .join('; ') + (findings.length > 12 ? `; ... and ${findings.length - 12} more` : '');
}

/**
 * Replace string/template contents with spaces (quotes included) while keeping
 * offsets and newlines.  Applied to comment-stripped code, this lets us find
 * real `import`/`require`/`export` keywords without matching text inside string
 * literals such as `audit('document.import', ...)`.
 */
function maskStrings(source) {
  const out = [];
  let state = 'code';
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (state === 'code') {
      if (ch === "'" || ch === '"') {
        state = ch === "'" ? 'single' : 'double';
        out.push(' ');
        continue;
      }
      if (ch === '`') {
        state = 'template';
        out.push(' ');
        continue;
      }
      out.push(ch);
      continue;
    }
    if (ch === '\\') {
      out.push(' ');
      if (i + 1 < source.length) {
        i += 1;
        out.push(source[i] === '\n' ? '\n' : ' ');
      }
      continue;
    }
    if (state === 'template') {
      if (ch === '`') {
        state = 'code';
        out.push(' ');
        continue;
      }
      out.push(ch === '\n' ? '\n' : ' ');
      continue;
    }
    if ((state === 'single' && ch === "'") || (state === 'double' && ch === '"')) {
      state = 'code';
      out.push(' ');
      continue;
    }
    out.push(ch === '\n' ? '\n' : ' ');
  }
  return out.join('');
}

/**
 * Extract only real module specifiers:
 * - static `import ... from 'x'`, side-effect `import 'x'`
 * - dynamic `import('x')` (non-literal → `<dynamic-import>` marker)
 * - `export ... from 'x'`
 * - CommonJS `require('x')` (non-literal → `<dynamic-require>` marker)
 * Keywords inside strings/templates/comments/regex literals are ignored.
 */
function extractModuleSpecifiers(sanitized) {
  const masked = maskStrings(sanitized);
  const specs = [];
  const precededByDot = (index) => masked.slice(0, index).trimEnd().endsWith('.');

  for (const m of masked.matchAll(/\bimport\b/g)) {
    const pos = m.index;
    if (precededByDot(pos)) continue;
    const restMasked = masked.slice(pos);
    const rest = sanitized.slice(pos);
    if (/^import\s*\./.test(restMasked)) continue; // import.meta
    if (/^import\s*\(/.test(restMasked)) {
      const dyn = /^import\s*\(\s*(['"])([^'"]+)\1/.exec(rest);
      specs.push({ kind: 'import', specifier: dyn ? dyn[2] : '<dynamic-import>', index: pos });
      continue;
    }
    const stat = /^import\b\s*(?:[^;'"`]*?\bfrom\s*)?(['"])([^'"]+)\1/.exec(rest);
    if (stat) specs.push({ kind: 'import', specifier: stat[2], index: pos });
  }

  for (const m of masked.matchAll(/\bexport\b/g)) {
    const pos = m.index;
    if (precededByDot(pos)) continue;
    const rest = sanitized.slice(pos);
    const stat = /^export\b[^;'"`]*?\bfrom\s*(['"])([^'"]+)\1/.exec(rest);
    if (stat) specs.push({ kind: 'export', specifier: stat[2], index: pos });
  }

  for (const m of masked.matchAll(/\brequire\b/g)) {
    const pos = m.index;
    if (precededByDot(pos)) continue;
    const restMasked = masked.slice(pos);
    if (!/^require\s*\(/.test(restMasked)) continue;
    const rest = sanitized.slice(pos);
    const req = /^require\s*\(\s*(['"])([^'"]+)\1/.exec(rest);
    specs.push({ kind: 'require', specifier: req ? req[2] : '<dynamic-require>', index: pos });
  }

  return specs;
}

/* -------------------------------------------------------------------------- */
/* Required files                                                             */
/* -------------------------------------------------------------------------- */

const REQUIRED_FILES = [
  'package.json',
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'icon.svg',
  'locale/zh.json',
  'locale/en.json',
  'lib/host/app.js',
  'lib/host/plugin.js',
  'scripts/build-client.mjs',
];

const REQUIRED_DIRS = ['client-src', 'lib/host', 'test', 'docs'];

/* -------------------------------------------------------------------------- */
/* Snapshot helpers (no-side-effect verification)                             */
/* -------------------------------------------------------------------------- */

function snapshotTree(root, entries) {
  const map = new Map();
  for (const relPath of entries) {
    const abs = path.join(root, relPath);
    if (!existsSync(abs)) {
      map.set(relPath, '<missing>');
      continue;
    }
    const st = statSync(abs);
    if (st.isDirectory()) {
      for (const file of walkFiles(abs)) {
        map.set(rel(root, file), sha256(readFileSync(file)));
      }
    } else {
      map.set(relPath, sha256(readFileSync(abs)));
    }
  }
  return map;
}

function mapsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* Checks                                                                     */
/* -------------------------------------------------------------------------- */

function run(args) {
  const root = args.root;

  /* ---- files ---- */
  check('files', 'project root exists', () => {
    assert(existsSync(root), `not found: ${root}`);
    return root;
  });

  check('files', 'required files present', () => {
    const missing = REQUIRED_FILES.filter((f) => !existsSync(path.join(root, f)));
    assert(missing.length === 0, `missing: ${missing.join(', ')}`);
    return `${REQUIRED_FILES.length} files`;
  });

  check('files', 'required directories present', () => {
    const missing = REQUIRED_DIRS.filter((d) => !existsSync(path.join(root, d)));
    assert(missing.length === 0, `missing: ${missing.join(', ')}`);
    return REQUIRED_DIRS.join(', ');
  });

  check('files', 'client-src has JavaScript sources', () => {
    const files = walkFiles(path.join(root, 'client-src'), { filter: (f) => f.endsWith('.js') });
    assert(files.length > 0, 'no .js files under client-src/');
    return `${files.length} files`;
  });

  /* ---- JSON ---- */
  check('json', 'package.json parses as JSON', () => {
    const pkg = JSON.parse(readText(path.join(root, 'package.json')));
    assert(pkg && typeof pkg === 'object', 'package.json must be an object');
    return 'ok';
  });

  check('json', 'locale JSON files parse', () => {
    const dir = path.join(root, 'locale');
    assert(existsSync(dir), 'locale/ missing');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    assert(files.length > 0, 'no locale/*.json files');
    for (const f of files) {
      let parsed;
      try {
        parsed = JSON.parse(readText(path.join(dir, f)));
      } catch (err) {
        throw new Error(`locale/${f}: ${err.message}`);
      }
      assert(parsed && typeof parsed === 'object' && !Array.isArray(parsed), `locale/${f}: expected an object`);
    }
    assert(files.includes('zh.json'), 'locale/zh.json missing');
    assert(files.includes('en.json'), 'locale/en.json missing');
    return files.join(', ');
  });

  /* ---- package metadata ---- */
  check('package', 'package metadata matches phase-1 contract', () => {
    const pkg = JSON.parse(readText(path.join(root, 'package.json')));
    const problems = [];
    if (pkg.name !== PACKAGE_NAME) problems.push(`name should be ${PACKAGE_NAME}`);
    if (pkg.type !== 'module') problems.push('type should be "module"');
    if (!pkg.private) problems.push('private should be true');
    if (!pkg.scripts?.test?.includes('node --test')) problems.push('scripts.test should run node --test');
    if (!pkg.scripts?.['build:client']) problems.push('scripts["build:client"] missing');
    if (!pkg.scripts?.check) problems.push('scripts.check missing');
    if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') problems.push('dsh.bundle.patch should point at ./cordis.patch.yml');
    if (pkg.dsh?.client?.platform !== 'web') problems.push('dsh.client.platform should be "web"');
    const clientInject = pkg.dsh?.client?.inject || [];
    if (!clientInject.includes('@deepseek-ai/dsh-client-connection')) {
      problems.push('dsh.client.inject must include @deepseek-ai/dsh-client-connection');
    }
    if (pkg.exports?.['.'] !== './index.js') problems.push('exports["."] should be ./index.js');
    if (pkg.exports?.['./client'] !== './client.js') problems.push('exports["./client"] should be ./client.js');
    const deps = Object.keys(pkg.dependencies || {});
    const devDeps = Object.keys(pkg.devDependencies || {});
    if (deps.length > 0) problems.push(`runtime dependencies must be empty (found: ${deps.join(', ')})`);
    if (devDeps.length > 0) problems.push(`devDependencies must be empty (found: ${devDeps.join(', ')})`);
    const nodeEngine = String(pkg.engines?.node || '');
    if (!nodeEngine) problems.push('engines.node missing');
    assert(problems.length === 0, problems.join('; '));
    return 'name/scripts/exports/client metadata ok, zero npm dependencies';
  });

  check('package', 'cordis patch inserts this plugin', () => {
    const text = readText(path.join(root, 'cordis.patch.yml'));
    assert(/insert\s*:/.test(text), 'cordis.patch.yml must contain an insert list');
    assert(text.includes('personal-knowledge-hub'), 'cordis.patch.yml must reference personal-knowledge-hub');
    assert(new RegExp(`name:\\s*['"]?${escapeRegExp(PACKAGE_NAME)}['"]?`).test(text), 'cordis.patch.yml must insert the package name');
    return 'insert/personal-knowledge-hub present';
  });

  /* ---- index.js / host exports ---- */
  check('host', 'index.js delegates to lib/host/plugin.js', () => {
    const text = readText(path.join(root, 'index.js'));
    assert(text.includes('lib/host/plugin.js'), 'index.js should import ./lib/host/plugin.js');
    assert(/\bexport\s+(?:async\s+)?(?:function\s+apply\b|const\s+apply\b|\{[^}]*\bapply\b)/.test(text), 'index.js should export apply');
    assert(/\bexport\s+(?:const|let|var|\{[^}]*)\s*inject\b|\bexport\s*\{[^}]*\binject\b/.test(text), 'index.js should export inject');
    return 'apply/inject exported';
  });

  check('host', 'plugin.js exports apply', () => {
    const text = readText(path.join(root, 'lib/host/plugin.js'));
    assert(/\bexport\s+(?:async\s+)?function\s+apply\b|\bexport\s+const\s+apply\b|\bexport\s*\{[^}]*\bapply\b/.test(text), 'lib/host/plugin.js must export apply');
    assert(text.includes('createApp') || text.includes('./app.js') || text.includes("./app.js"), 'plugin.js should wire lib/host/app.js');
    return 'apply + app wiring present';
  });

  check('host', 'host uses only node built-ins and relative imports', () => {
    const files = [path.join(root, 'index.js'), ...walkFiles(path.join(root, 'lib/host'), { filter: (f) => f.endsWith('.js') || f.endsWith('.mjs') })];
    const problems = [];
    for (const file of files) {
      const sanitized = sanitizeJs(readText(file));
      for (const { kind, specifier, index } of extractModuleSpecifiers(sanitized)) {
        const s = specifier;
        if (s === '<dynamic-import>' || s === '<dynamic-require>') {
          problems.push(`${rel(root, file)}:${lineOf(sanitized, index)} non-literal dynamic ${kind === 'import' ? 'import()' : 'require()'}`);
          continue;
        }
        if (kind === 'require') {
          problems.push(`${rel(root, file)}:${lineOf(sanitized, index)} CommonJS require("${s}") in host ESM (contract requires ESM imports only)`);
          continue;
        }
        const isRelative = s.startsWith('./') || s.startsWith('../');
        const base = s.replace(/^node:/, '');
        if (isRelative) continue;
        if (!BUILTIN_SET.has(s) && !builtinModules.includes(base)) {
          problems.push(`${rel(root, file)}:${lineOf(sanitized, index)} non-builtin import "${s}"`);
          continue;
        }
        if (BLOCKED_HOST_BUILTINS.has(base)) {
          problems.push(`${rel(root, file)}:${lineOf(sanitized, index)} forbidden builtin "${s}" (network/process/vm)`);
        }
      }
    }
    assert(problems.length === 0, problems.slice(0, 10).join('; '));
    return `${files.length} files use built-ins/relative imports only`;
  });

  check('host', 'host source has no network/exec/eval/HTML risks', () => {
    const files = [path.join(root, 'index.js'), ...walkFiles(path.join(root, 'lib/host'), { filter: (f) => f.endsWith('.js') || f.endsWith('.mjs') })];
    const findings = [];
    for (const file of files) {
      const sanitized = sanitizeJs(readText(file));
      for (const f of scanPatterns(sanitized, HOST_FORBIDDEN)) findings.push({ ...f, file: rel(root, file) });
    }
    assert(
      findings.length === 0,
      findings.map((f) => `${f.file}:${f.line}: ${f.label} (${JSON.stringify(f.sample)})`).slice(0, 12).join('; '),
    );
    return `${files.length} files clean`;
  });

  check('host', 'no source file exceeds a sane size (1 MiB)', () => {
    const files = [path.join(root, 'index.js'), ...walkFiles(path.join(root, 'lib/host'), { filter: (f) => f.endsWith('.js') || f.endsWith('.mjs') })];
    const huge = files.filter((f) => statSync(f).size > 1024 * 1024).map((f) => `${rel(root, f)}=${statSync(f).size}B`);
    assert(huge.length === 0, `unexpectedly large source: ${huge.join(', ')}`);
    return `${files.length} files < 1 MiB`;
  });

  /* ---- client ---- */
  const clientFiles = walkFiles(path.join(root, 'client-src'), { filter: (f) => f.endsWith('.js') });
  const clientBundlePath = path.join(root, 'client.js');

  check('client', 'client-src has no ESM imports/exports', () => {
    const bad = [];
    for (const file of clientFiles) {
      const masked = maskStrings(sanitizeJs(readText(file)));
      if (/^\s*(?:import|export)\s/m.test(masked)) bad.push(rel(root, file));
      if (/\bimport\s*\(/.test(masked)) bad.push(`${rel(root, file)} (dynamic import)`);
      if (/\bexport\s+/.test(masked)) bad.push(`${rel(root, file)} (export)`);
    }
    assert(bad.length === 0, `ESM syntax not allowed in client-src: ${[...new Set(bad)].join(', ')}`);
    return `${clientFiles.length} files`;
  });

  check('client', 'client source only requires react', () => {
    const problems = [];
    for (const file of [...clientFiles, ...(existsSync(clientBundlePath) ? [clientBundlePath] : [])]) {
      const sanitized = sanitizeJs(readText(file));
      for (const { kind, specifier, index } of extractModuleSpecifiers(sanitized)) {
        if (kind !== 'require') continue;
        if (specifier === '<dynamic-require>') {
          problems.push(`${rel(root, file)}:${lineOf(sanitized, index)} non-literal require()`);
        } else if (!FORBIDDEN_CLIENT_REQUIRES.has(specifier)) {
          problems.push(`${rel(root, file)}:${lineOf(sanitized, index)} require("${specifier}")`);
        }
      }
    }
    assert(problems.length === 0, problems.slice(0, 10).join('; '));
    return 'react / react/jsx-runtime only';
  });

  check('client', 'client source has no external URL/HTML/network/credential risks', () => {
    const findings = [];
    for (const file of [...clientFiles, ...(existsSync(clientBundlePath) ? [clientBundlePath] : [])]) {
      const sanitized = sanitizeJs(readText(file));
      for (const f of scanPatterns(sanitized, CLIENT_FORBIDDEN)) findings.push({ ...f, file: rel(root, file) });
      // fetch() must target the relative plugin API only; never an absolute URL.
      const fetchRe = /\bfetch\s*\(\s*(['"`])([^'"`]*)/g;
      let m;
      while ((m = fetchRe.exec(sanitized)) !== null) {
        const target = m[2];
        if (target && !target.startsWith(API_IMPORT) && !target.startsWith('api/')) {
          findings.push({
            file: rel(root, file),
            line: lineOf(sanitized, m.index),
            label: 'non-relative fetch target',
            sample: target,
          });
        }
      }
    }
    assert(findings.length === 0, describeFindingsWithFile(findings));
    return `${clientFiles.length} source files + bundle clean`;
  });

  check('client', 'client uses relative api/pkh rpc/import/file endpoints', () => {
    const source = clientFiles.map((f) => sanitizeJs(readText(f))).join('\n');
    for (const api of [API_RPC, API_IMPORT, API_FILE]) {
      assert(new RegExp(escapeRegExp(api)).test(source), `client-src must reference relative "${api}"`);
    }
    const bundle = existsSync(clientBundlePath) ? sanitizeJs(readText(clientBundlePath)) : '';
    assert(new RegExp(escapeRegExp(API_RPC)).test(bundle), `client.js must reference relative "${API_RPC}"`);
    assert(!/(['"`])\/api\//.test(source), 'client must not use absolute /api/... paths');
    return `${API_RPC} + ${API_IMPORT} + ${API_FILE} referenced relatively`;
  });

  check('client', 'client.js is a ModuleLoader bundle for this plugin', () => {
    const text = readText(clientBundlePath);
    assert(text.length > 200, 'client.js looks empty');
    assert(text.includes('__ModuleLoader__'), 'client.js must call window.__ModuleLoader__.load');
    assert(/__ModuleLoader__\s*\.\s*load\s*\(/.test(text), 'client.js must use window.__ModuleLoader__.load(...)');
    assert(text.includes(CLIENT_ID), `client.js must use id ${CLIENT_ID}`);
    assert(/factory\s*\(\s*require\s*\)/.test(text), 'client.js factory must accept require');
    assert(/['"]react['"]/.test(text), 'client.js should load react');
    assert(!/^\s*(?:import|export)\s/m.test(sanitizeJs(text)), 'client.js must not contain ESM import/export');
    const injectArrays = [...text.matchAll(/(?:inject\s*:\s*|const\s+inject\s*=\s*)\[([^\]]*)\]/g)].map((m) => m[1]);
    const hasInject = injectArrays.some(
      (body) => ['slots', 'locale', 'connection'].every((name) => new RegExp(`['"]${name}['"]`).test(body)),
    );
    assert(hasInject, 'client factory inject must include slots, locale, connection');
    assert(/\bapply\b/.test(text), 'client factory must expose apply');
    return `${(text.length / 1024).toFixed(1)} KiB bundle`;
  });

  /* ---- syntax ---- */
  check('syntax', 'node --check passes for all JS sources', () => {
    const files = [
      path.join(root, 'index.js'),
      clientBundlePath,
      ...clientFiles,
      ...walkFiles(path.join(root, 'lib/host'), { filter: (f) => f.endsWith('.js') || f.endsWith('.mjs') }),
      path.join(root, 'scripts/build-client.mjs'),
    ].filter((f) => existsSync(f));
    const failures = [];
    for (const file of files) {
      const res = spawnSync(process.execPath, ['--check', file], { cwd: root, encoding: 'utf8', timeout: 60000 });
      if (res.status !== 0) {
        failures.push(`${rel(root, file)}: ${(res.stderr || res.stdout || '').trim().split('\n').slice(0, 4).join(' | ')}`);
      }
    }
    assert(failures.length === 0, failures.slice(0, 6).join(' ;; '));
    return `${files.length} files`;
  });

  /* ---- build consistency ---- */
  check('build', 'client.js matches the deterministic build of client-src', () => {
    const buildScript = path.join(root, 'scripts/build-client.mjs');
    const buildSource = readText(buildScript);
    const srcFiles = walkFiles(path.join(root, 'client-src')).filter((f) => f.endsWith('.js'));
    const snapshotPaths = ['client.js', ...srcFiles.map((f) => rel(root, f))];
    const before = snapshotTree(root, snapshotPaths);
    const supportsCheck = /--check\b/.test(buildSource);
    let detail;

    if (supportsCheck) {
      const res = spawnSync(process.execPath, [buildScript, '--check'], { cwd: root, encoding: 'utf8', timeout: 120000 });
      assert(
        res.status === 0,
        `build-client.mjs --check failed (exit ${res.status}): ${(res.stderr || res.stdout || '').trim().split('\n').slice(0, 8).join(' | ')}`,
      );
      detail = 'build --check passed';
    } else {
      // Side-effect-free fallback: rebuild in a disposable copy of client-src/scripts.
      const tmp = mkdtempSync(path.join(tmpdir(), 'pkh-check-build-'));
      try {
        cpSync(path.join(root, 'client-src'), path.join(tmp, 'client-src'), { recursive: true });
        cpSync(buildScript, path.join(tmp, 'scripts', 'build-client.mjs'));
        cpSync(path.join(root, 'package.json'), path.join(tmp, 'package.json'));
        const res = spawnSync(process.execPath, ['scripts/build-client.mjs'], { cwd: tmp, encoding: 'utf8', timeout: 120000 });
        assert(
          res.status === 0,
          `temp rebuild failed (exit ${res.status}): ${(res.stderr || res.stdout || '').trim().split('\n').slice(0, 8).join(' | ')}`,
        );
        const generated = walkFiles(tmp, { filter: (f) => path.basename(f) === 'client.js' });
        assert(generated.length > 0, 'temp rebuild did not produce client.js');
        const built = readFileSync(generated[0]);
        const committed = readFileSync(clientBundlePath);
        assert(
          built.equals(committed),
          `client.js is stale: committed ${committed.length}B vs built ${built.length}B (run npm run build:client)`,
        );
        detail = 'temp rebuild matched (no --check support)';
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }

    const after = snapshotTree(root, snapshotPaths);
    assert(
      mapsEqual(before, after),
      'client build check mutated client.js or client-src; check must be side-effect free',
    );
    return detail;
  });

  /* ---- icon ---- */
  check('icon', 'icon.svg is a local inline SVG without scripts/external refs', () => {
    const svg = readText(path.join(root, 'icon.svg'));
    assert(/<svg[\s>]/.test(svg), 'icon.svg must contain an <svg> element');
    assert(!/<script\b/i.test(svg), 'icon.svg must not contain <script>');
    assert(!/\son\w+\s*=/i.test(svg), 'icon.svg must not contain inline event handlers');
    assert(!/\bhref\s*=\s*['"]\s*(?:https?:)?\/\//i.test(svg), 'icon.svg must not load external resources');
    assert(!/url\(\s*['"]?\s*(?:https?:)?\/\//i.test(svg), 'icon.svg must not load external URLs');
    return `${svg.length}B`;
  });

  /* ---- locale content risk ---- */
  check('locale', 'locale values contain no external URLs', () => {
    const dir = path.join(root, 'locale');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    const findings = [];
    for (const f of files) {
      const text = readText(path.join(dir, f));
      const re = /\b(?:https?|wss?|ftp):\/\/[^\s"'<>]+/g;
      let m;
      while ((m = re.exec(text)) !== null) findings.push(`${f}: ${m[0]}`);
    }
    assert(findings.length === 0, findings.slice(0, 8).join('; '));
    return files.join(', ');
  });

  /* ---- endpoint constants used by client (sanity) ---- */
  check('plugin', 'plugin registers the three /api/pkh fetch routes; no legacy RPC channel', () => {
    const pluginSource = readText(path.join(root, 'lib/host/plugin.js'));
    const plugin = sanitizeJs(pluginSource);
    for (const route of [RPC_PATH, '/api/pkh/import', '/api/pkh/file']) {
      // Require the exact quoted route literal so '/api/pkh/rpc-legacy' or a
      // comment mentioning the path cannot satisfy the check.
      assert(
        new RegExp(`['"]${escapeRegExp(route)}['"]`).test(pluginSource),
        `plugin.js must register route ${route}`,
      );
      assert(plugin.includes('connection.fetch.register') || plugin.includes('fetch.register'), 'plugin must use ctx.connection.fetch.register');
    }
    assert(plugin.includes("requestBody: 'streaming'") || plugin.includes('requestBody: "streaming"'), 'import route must be streaming');
    assert(
      !/connection\.rpc\.handle\s*\(/.test(plugin),
      'plugin must not use the deprecated ctx.connection.rpc.handle channel',
    );
    const host = [
      readText(path.join(root, 'lib/host/app.js')),
      ...walkFiles(path.join(root, 'lib/host'), { filter: (f) => f.endsWith('.js') }).map((f) => readText(f)),
    ].join('\n');
    const client = clientFiles.map((f) => sanitizeJs(readText(f))).join('\n');
    assert(host.includes('/api/pkh') || host.includes("'/api'"), 'host should serve /api/pkh routes');
    assert(client.includes(API_RPC), `client should call relative ${API_RPC}`);
    assert(!/connection\.rpc\.handle/.test(sanitizeJs(host)), 'host must not use the deprecated connection.rpc channel');
    return `${RPC_PATH}, /api/pkh/import, /api/pkh/file registered via fetch; legacy RPC channel unused`;
  });
}

function describeFindingsWithFile(findings) {
  return findings
    .slice(0, 12)
    .map((f) => `${f.file}:${f.line}: ${f.label}${f.sample ? ` (${JSON.stringify(f.sample)})` : ''}`)
    .join('; ') + (findings.length > 12 ? `; ... and ${findings.length - 12} more` : '');
}

/* -------------------------------------------------------------------------- */
/* Main                                                                       */
/* -------------------------------------------------------------------------- */

function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`Personal Knowledge Hub check — ${args.root}`);
  try {
    run(args);
  } catch (err) {
    record('internal', 'check script completed', false, err && err.stack ? err.stack : String(err));
  }

  const groups = [];
  for (const r of results) {
    if (!groups.includes(r.group)) groups.push(r.group);
  }
  for (const group of groups) {
    console.log(`\n[${group}]`);
    for (const r of results.filter((x) => x.group === group)) {
      const mark = r.ok ? 'ok  ' : 'FAIL';
      const detail = r.detail && (args.verbose || !r.ok) ? ` — ${r.detail}` : '';
      console.log(`  ${mark} ${r.name}${detail}`);
    }
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nSummary: ${passed} passed, ${failed} failed, ${results.length} total`);
  if (failed > 0) {
    console.log('FAILED checks:');
    for (const r of results.filter((x) => !x.ok)) console.log(`  - [${r.group}] ${r.name}: ${r.detail}`);
  }
  process.exitCode = failed > 0 ? 1 : 0;
}

// Allow tests to import sanitizeJs without running the CLI.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
