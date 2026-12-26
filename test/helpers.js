/**
 * Shared helpers and fixtures for the Personal Knowledge Hub phase-1 tests.
 *
 * Design goals:
 * - No external files, no network, no npm dependencies.
 * - Every test gets its own temp dataDir under os.tmpdir() and cleans it up.
 * - The app under test is constructed through `createApp` from lib/host/app.js
 *   with a fake Cordis context.  The fake context captures the RPC handler and
 *   fetch routes registered through `ctx.connection` (the real integration
 *   points), and falls back to equivalent functions returned by `createApp`.
 *
 * The adapter methods below intentionally normalise a few plausible shapes
 * (`rpcHandler`/`rpc`, `importRequest`/`importFile`, route registration or
 * returned handler) so a small rename on the Host side does not require
 * rewriting every test.  Behaviour itself is always asserted against the
 * contract in docs/phase1-contract.md.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOST_APP_FILE = path.join(PROJECT_ROOT, 'lib/host/app.js');
export const HOST_PLUGIN_FILE = path.join(PROJECT_ROOT, 'lib/host/plugin.js');

export const RPC_PATH = '/api/pkh/rpc';
export const IMPORT_PATH = '/api/pkh/import';
export const FILE_PATH = '/api/pkh/file';

export const OWNER_PEER = Object.freeze({
  id: 'peer-owner',
  principal: Object.freeze({ kind: 'owner', id: 'owner', name: 'owner' }),
});
export const NON_OWNER_PEER = Object.freeze({
  id: 'peer-guest',
  principal: Object.freeze({ kind: 'user', id: 'guest', name: 'guest' }),
});

/* -------------------------------------------------------------------------- */
/* Generic utilities                                                          */
/* -------------------------------------------------------------------------- */

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createTempDir(prefix = 'pkh-test-') {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Best-effort recursive removal; never throws during cleanup. */
export function removeTempDir(dir) {
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  } catch {
    /* best effort: temp dirs are under os.tmpdir() */
  }
}

export function readBytes(file) {
  return readFileSync(file);
}

export function listFilesRecursive(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

export function isValidUtf8RoundTrip(text) {
  return Buffer.from(text, 'utf8').toString('utf8') === text;
}

export function assertFileMode(file, mode, message) {
  const actual = statSync(file).mode & 0o777;
  assert.equal(actual, mode, `${message || file}: expected mode ${mode.toString(8)}, got ${actual.toString(8)}`);
}

/* -------------------------------------------------------------------------- */
/* Fake Cordis context                                                        */
/* -------------------------------------------------------------------------- */

function describeArg(arg) {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

/**
 * Create a minimal Cordis-like context that captures RPC and Fetch route
 * registrations.  Tests call the captured handlers directly; no HTTP server or
 * real Cordis runtime is required.
 */
export function createFakeContext() {
  const state = {
    rpc: new Map(),
    routes: new Map(),
    logs: [],
    registrationErrors: [],
    disposers: [],
  };
  const log = (level) => (...args) => {
    state.logs.push({ level, args: args.map(describeArg) });
  };
  const logger = {
    debug: log('debug'),
    info: log('info'),
    warn: log('warn'),
    error: log('error'),
    child() {
      return logger;
    },
  };

  const ctx = {
    logger,
    effect(execute) {
      if (typeof execute === 'function') {
        const result = execute();
        if (typeof result === 'function') state.disposers.push(result);
        else if (result && typeof result.then === 'function') state.disposers.push(result);
      }
      return () => {};
    },
    on() {
      return () => {};
    },
    once() {
      return () => {};
    },
    emit() {},
    inject() {},
    setInterval: (...args) => setInterval(...args),
    clearInterval: (...args) => clearInterval(...args),
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (...args) => clearTimeout(...args),
    connection: {
      browserPeer: OWNER_PEER,
      allowsRemoteAuthorities: false,
      rpc: {
        handle(channel, handler) {
          state.rpc.set(channel, handler);
          return async () => {
            if (state.rpc.get(channel) === handler) state.rpc.delete(channel);
          };
        },
        intercept() {
          return async () => {};
        },
      },
      fetch: {
        register(route) {
          if (!route || typeof route.path !== 'string') {
            state.registrationErrors.push(new Error('fetch.register called without a string path'));
            return async () => {};
          }
          state.routes.set(route.path, route);
          return async () => {
            if (state.routes.get(route.path) === route) state.routes.delete(route.path);
          };
        },
      },
    },
  };
  return { ctx, state, logger };
}

/* -------------------------------------------------------------------------- */
/* App under test                                                             */
/* -------------------------------------------------------------------------- */

function pickFunction(candidates, names) {
  for (const candidate of candidates) {
    if (typeof candidate === 'function') return candidate;
  }
  throw new Error(`could not find a callable handler (tried: ${names.join(', ')})`);
}

/**
 * Build the app and return a test client.
 *
 * @param {object} [options]
 * @param {string} [options.dataDir] reuse an existing root (restart tests);
 *   otherwise a unique temp root is created and removed by close().
 * @param {object} [options.config] extra config merged over `{ dataDir }`.
 * @param {object} [options.limits] convenience: merged into config.limits.
 */
export async function createTestApp(options = {}) {
  const tempRoot = options.dataDir ? null : createTempDir('pkh-app-');
  const dataDir = options.dataDir || path.join(tempRoot, 'data');
  const fake = createFakeContext();
  const config = { dataDir, ...(options.config || {}) };
  if (options.limits) config.limits = { ...(config.limits || {}), ...options.limits };
  if (options.purgeTicketTtlMs != null) config.purgeTicketTtlMs = options.purgeTicketTtlMs;
  if (options.now != null) config.now = options.now;

  let result;
  let stopFn;
  let closed = false;
  try {
    if (options.mode === 'plugin') {
      // Exercise the real Cordis plugin surface (lib/host/plugin.js + apply)
      // against the fake context; handlers are captured from ctx.connection.
      const plugin = await import(pathToFileURL(HOST_PLUGIN_FILE).href);
      assert.equal(typeof plugin.apply, 'function', 'lib/host/plugin.js must export apply()');
      const applied = await plugin.apply(fake.ctx, config);
      result = {
        __plugin: true,
        dataDir,
        pluginApp: applied,
        whenIdle: typeof applied?.whenIdle === 'function' ? applied.whenIdle : undefined,
        drain: typeof applied?.drain === 'function' ? applied.drain : undefined,
      };
      stopFn = async () => {
        if (typeof applied === 'function') await applied();
        for (const dispose of [...fake.state.disposers].reverse()) await dispose();
      };
    } else {
      const { createApp } = await import(pathToFileURL(HOST_APP_FILE).href);
      assert.equal(typeof createApp, 'function', 'lib/host/app.js must export createApp()');
      result = await createApp({ ctx: fake.ctx, config });
      if (!result || typeof result !== 'object') {
        throw new Error('createApp() must resolve to an object of handlers');
      }
      stopFn = result.stop || result.dispose || result.close || (fake.state.disposers.length
        ? async () => {
          for (const dispose of fake.state.disposers.reverse()) await dispose();
        }
        : async () => {});
    }
    if (fake.state.registrationErrors.length > 0) {
      throw fake.state.registrationErrors[0];
    }
  } catch (err) {
    if (tempRoot) removeTempDir(tempRoot);
    throw err;
  }

  const importRoute = fake.state.routes.get(IMPORT_PATH);
  const fileRoute = fake.state.routes.get(FILE_PATH);
  const rpcRoute = fake.state.routes.get(RPC_PATH);

  // In plugin mode metadata goes through the authenticated POST /api/pkh/rpc
  // route (the deprecated ctx.connection.rpc.handle channel is not used).
  // Non-owner rejection for the real transport is enforced by Connection's
  // /api bridge and is covered by the live-broker test, not by this wrapper.
  let rpcHandler;
  if (options.mode === 'plugin') {
    if (!rpcRoute || typeof rpcRoute.fetch !== 'function') {
      throw new Error(`plugin did not register ${RPC_PATH}`);
    }
    rpcHandler = async (endpoint, payload, signal, peer) => {
      if (peer !== undefined && (!peer?.principal || peer.principal.kind !== 'owner')) {
        throw new Error('plugin-mode callRpc cannot simulate a non-owner at the route level; use createTestApp or the live broker test');
      }
      const request = new Request('http://127.0.0.1/api/pkh/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint, payload: payload ?? {} }),
        signal: signal || undefined,
      });
      const response = await rpcRoute.fetch(request);
      const result = await response.json().catch(() => null);
      if (!result || typeof result !== 'object') {
        throw new Error(`rpc route returned HTTP ${response.status} without an envelope`);
      }
      return result;
    };
  } else {
    rpcHandler = pickFunction(
      [result.rpcHandler, result.rpc, result.handleRpc, rpcRoute?.fetch, fake.state.rpc.get('/pkh')],
      ['result.rpcHandler', 'result.rpc', 'result.handleRpc', `route ${RPC_PATH}`, "ctx.connection.rpc.handle('/pkh')"],
    );
    // A createApp() that only registers the RPC fetch route is usable too.
    if (!result.rpcHandler && !result.rpc && !result.handleRpc && rpcRoute?.fetch) {
      const routeFetch = rpcRoute.fetch;
      const inner = rpcHandler;
      if (inner === routeFetch) {
        rpcHandler = async (endpoint, payload, signal, peer) => {
          const request = new Request('http://127.0.0.1/api/pkh/rpc', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ endpoint, payload: payload ?? {} }),
            signal: signal || undefined,
          });
          const response = await routeFetch(request);
          return response.json();
        };
      }
    }
  }
  const importFetch = pickFunction(
    [importRoute?.fetch, result.importRequest, result.importFile, result.import],
    ['route.fetch', 'result.importRequest', 'result.importFile', 'result.import'],
  );
  const fileFetch = pickFunction(
    [fileRoute?.fetch, result.fileRequest, result.download, result.file],
    ['route.fetch', 'result.fileRequest', 'result.download', 'result.file'],
  );

  const app = {
    dataDir,
    tempRoot,
    fake,
    state: fake.state,
    result,
    routes: fake.state.routes,

    /** POST a JSON envelope to the registered /api/pkh/rpc route (plugin tests). */
    async rpcHttp(body, { headers = {}, method = 'POST' } = {}) {
      const route = fake.state.routes.get(RPC_PATH);
      if (!route || typeof route.fetch !== 'function') throw new Error(`no route registered for ${RPC_PATH}`);
      const request = new Request('http://127.0.0.1/api/pkh/rpc', {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      const response = await route.fetch(request);
      const text = await response.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      return { status: response.status, headers: response.headers, body: parsed, text, response };
    },

    /** Raw RPC call: returns the handler's `{ok, value|error}` envelope. */
    async callRpc(endpoint, payload = {}, opts = {}) {
      // An explicitly supplied `peer: undefined` must reach the handler as
      // missing (owner-check tests); only an absent key defaults to owner.
      const peer = Object.prototype.hasOwnProperty.call(opts, 'peer') ? opts.peer : OWNER_PEER;
      const controller = opts.signal || new AbortController().signal;
      return rpcHandler(endpoint, payload, controller, peer);
    },

    /** RPC call that asserts success and returns `value`. */
    async rpcOk(endpoint, payload = {}, opts = {}) {
      const res = await app.callRpc(endpoint, payload, opts);
      assert.ok(
        res && res.ok === true,
        `${endpoint} should succeed, got: ${JSON.stringify(res)}`,
      );
      return res.value;
    },

    /** RPC call that asserts an error envelope; returns the error object. */
    async rpcError(endpoint, payload = {}, expectedCode, opts = {}) {
      const res = await app.callRpc(endpoint, payload, opts);
      assert.ok(res && res.ok === false, `${endpoint} should fail with ${expectedCode}, got: ${JSON.stringify(res)}`);
      assert.equal(res.error?.code, expectedCode, `${endpoint} error code (message: ${res.error?.message})`);
      assert.equal(typeof res.error?.message, 'string', 'error.message must be a string');
      assert.ok(res.error.message.length > 0, 'error.message must not be empty');
      return res.error;
    },

    /**
     * Build a POST /api/pkh/import Request.
     * @param {object} [opts]
     * @param {string} [opts.folderId]
     * @param {number} [opts.lastModified]
     * @param {ReadableStream} [opts.bodyStream] stream the body instead of buffering
     * @param {object} [opts.headers]
     * @param {string} [opts.query] raw query override (for validation tests)
     */
    buildImportRequest(name, data, opts = {}) {
      return makeImportRequest(name, data, opts);
    },

    /** Call the import fetch handler with a Request; returns the raw Response. */
    async importResponse(request) {
      return importFetch(request, OWNER_PEER);
    },

    /**
     * Upload bytes/text and return `{status, headers, body}`.
     * Never throws for HTTP error statuses; JSON parse failures yield body=null.
     */
    async importRaw(name, data, opts = {}) {
      const request = opts.request || makeImportRequest(name, data, opts);
      const response = await importFetch(request, OWNER_PEER);
      let body = null;
      const text = await response.text().catch(() => '');
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      }
      return { status: response.status, headers: response.headers, body, response, text };
    },

    /** Upload and require 200 + `{status:'imported'|'duplicate', document}`; returns body. */
    async importBuffer(name, data, opts = {}) {
      const res = await app.importRaw(name, data, opts);
      assert.equal(
        res.status,
        200,
        `import of ${JSON.stringify(name)} should return 200, got ${res.status}: ${res.text}`,
      );
      assert.ok(
        res.body && (res.body.status === 'imported' || res.body.status === 'duplicate'),
        `import response body shape: ${JSON.stringify(res.body)}`,
      );
      assert.equal(typeof res.body.document?.id, 'string', 'import response must include document.id');
      return res.body;
    },

    /** Upload text; returns the response body `{status, document}`. */
    async importText(name, text, opts = {}) {
      return app.importBuffer(name, Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8'), opts);
    },

    /** Upload and assert an error response, returning the parsed body. */
    async importExpectError(name, data, { status, code } = {}, opts = {}) {
      const res = await app.importRaw(name, data, opts);
      if (status != null) {
        assert.equal(res.status, status, `import ${JSON.stringify(name)} status (body: ${res.text})`);
      }
      assert.ok(res.status >= 400 && res.status < 500, `expected 4xx for ${JSON.stringify(name)}, got ${res.status}`);
      assert.equal(typeof res.body, 'object', `expected JSON error body, got ${res.text}`);
      assert.equal(typeof res.body?.error?.code, 'string', `error.code missing: ${res.text}`);
      assert.equal(typeof res.body?.error?.message, 'string', `error.message missing: ${res.text}`);
      if (code != null) assert.equal(res.body.error.code, code, `error code for ${JSON.stringify(name)}: ${res.text}`);
      return res.body;
    },

    /** GET /api/pkh/file?id=...; returns the Response. */
    async download(id) {
      return fileFetch(makeFileRequest(id), OWNER_PEER);
    },

    async downloadResponse(request) {
      return fileFetch(request, OWNER_PEER);
    },

    /** documents.get → DocumentDetail. */
    async getDetail(id) {
      return app.rpcOk('documents.get', { id });
    },

    /** documents.get → DocSummary. */
    async getDoc(id) {
      return (await app.getDetail(id)).document;
    },

    /** documents.list → result page. */
    async list(payload = {}) {
      return app.rpcOk('documents.list', payload);
    },

    /** documents.update with automatic expectedRevision; returns DocumentDetail. */
    async updateDoc(id, patch, expectedRevision) {
      let revision = expectedRevision;
      if (revision == null) revision = (await app.getDetail(id)).document.revision;
      return app.rpcOk('documents.update', { id, expectedRevision: revision, patch });
    },

    /** documents.trash with automatic expectedRevision; returns DocumentDetail. */
    async trash(id, expectedRevision) {
      let revision = expectedRevision;
      if (revision == null) revision = (await app.getDetail(id)).document.revision;
      return app.rpcOk('documents.trash', { id, expectedRevision: revision });
    },

    /** documents.restore with automatic expectedRevision; returns DocumentDetail. */
    async restore(id, expectedRevision) {
      let revision = expectedRevision;
      if (revision == null) revision = (await app.getDetail(id)).document.revision;
      return app.rpcOk('documents.restore', { id, expectedRevision: revision });
    },

    /**
     * Poll documents.get until contentStatus reaches one of `wanted`.
     * Returns the latest DocumentDetail.  This is the portable way to observe
     * the async extraction queue without relying on a Host-specific flush API.
     */
    async waitForContent(id, wanted, { timeout = 5000, interval = 15 } = {}) {
      const wantedList = Array.isArray(wanted) ? wanted : [wanted];
      const deadline = Date.now() + timeout;
      let lastDetail;
      let lastStatus;
      for (;;) {
        lastDetail = await app.getDetail(id);
        lastStatus = lastDetail.document.contentStatus;
        if (wantedList.includes(lastStatus)) return lastDetail;
        if (Date.now() >= deadline) break;
        await delay(interval);
      }
      throw new Error(
        `timed out after ${timeout}ms waiting for doc ${id} contentStatus in [${wantedList.join(', ')}]; last=${lastStatus}`,
      );
    },

    /** Wait for the extraction FIFO to become idle (no-op for plugin mode). */
    async whenIdle() {
      if (typeof result.whenIdle === 'function') return result.whenIdle();
      if (typeof result.drain === 'function') return result.drain();
      return undefined;
    },

    async drain() {
      if (typeof result.drain === 'function') return result.drain();
      if (typeof result.whenIdle === 'function') return result.whenIdle();
      return undefined;
    },

    /** Wait for text extraction to finish (ready / empty / failed / deferred). */
    async waitForExtraction(id, opts = {}) {
      await app.whenIdle();
      return app.waitForContent(id, ['ready', 'empty', 'failed', 'deferred'], opts);
    },

    /** Stop the app (closes DB / timers) and remove its temp root. */
    async close() {
      if (closed) return;
      closed = true;
      try {
        await stopFn?.();
      } finally {
        if (tempRoot) removeTempDir(tempRoot);
      }
    },

    /** Stop the app but keep the dataDir (for reopen tests). */
    async stop() {
      await stopFn?.();
      closed = true;
    },
  };
  return app;
}

/** Build the app through the real Cordis plugin entry (`apply`) instead of `createApp`. */
export async function createPluginTestApp(options = {}) {
  return createTestApp({ ...options, mode: 'plugin' });
}

/** Create an app for one test and register cleanup with node:test. */
export async function useTestApp(t, options = {}) {
  const app = await createTestApp(options);
  t.after(async () => {
    await app.close();
  });
  return app;
}

/** Absolute path of the SQLite database file. */
export function dbFile(app) {
  return path.join(app.dataDir, 'db', 'knowledge.sqlite');
}

/**
 * Open the SQLite database directly.  Tests use this only to inspect tables
 * that have no RPC surface (imports/audit) or to simulate crash leftovers.
 * Default is read-only; pass `{ write: true }` for fixture manipulation and
 * prefer doing that while the app is stopped.
 */
export function withRawDb(app, fn, { write = false } = {}) {
  const db = new DatabaseSync(dbFile(app), write ? {} : { readOnly: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** Read rows from the DB (read-only helper). */
export function dbRows(app, sql, ...params) {
  return withRawDb(app, (db) => db.prepare(sql).all(...params));
}

/** Execute a write statement against the DB; use only when the app is stopped or for setup. */
export function dbRun(app, sql, ...params) {
  return withRawDb(app, (db) => db.prepare(sql).run(...params), { write: true });
}

/** Local calendar day (YYYY-MM-DD) in the server's timezone. */
export function localDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Read the timezone the tests/Host run in (for local-day assertions). */
export function localTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Build an absolute file URL under dataDir. */
export function dataPath(app, ...parts) {
  return path.join(app.dataDir, ...parts);
}

/** Read the stored raw object bytes for a document/document summary. */
export function readObject(app, doc) {
  const sha = typeof doc === 'string' ? doc : doc.sha256;
  const file = path.join(app.dataDir, 'objects', sha.slice(0, 2), sha);
  return readFileSync(file);
}

export function objectFile(app, doc) {
  const sha = typeof doc === 'string' ? doc : doc.sha256;
  return path.join(app.dataDir, 'objects', sha.slice(0, 2), sha);
}

export function readDerivedText(app, docId) {
  return readFileSync(path.join(app.dataDir, 'derived', docId, 'text.txt'), 'utf8');
}

/* -------------------------------------------------------------------------- */
/* HTTP request builders                                                      */
/* -------------------------------------------------------------------------- */

export function makeImportUrl(name, { folderId, lastModified, query } = {}) {
  if (query != null) return `http://127.0.0.1/api/pkh/import?${query}`;
  const params = new URLSearchParams();
  params.set('name', String(name));
  if (folderId != null) params.set('folderId', String(folderId));
  if (lastModified != null) params.set('lastModified', String(lastModified));
  return `http://127.0.0.1/api/pkh/import?${params.toString()}`;
}

/**
 * Build the raw-body POST Request used by the browser import path.
 *
 * `bodyStream` may be a web ReadableStream to observe how many bytes the Host
 * actually consumes.  With `data` supplied, Content-Length is set as a real
 * browser would; pass `contentLength: false` to exercise chunked uploads.
 */
export function makeImportRequest(name, data, opts = {}) {
  const url = makeImportUrl(name, opts);
  const headers = { 'content-type': 'application/octet-stream', ...(opts.headers || {}) };
  const init = { method: 'POST', headers };
  if (opts.bodyStream) {
    init.body = opts.bodyStream;
    init.duplex = 'half';
    if (opts.contentLength !== false && data != null && headers['content-length'] == null) {
      headers['content-length'] = String(data.length);
    }
  } else if (data != null) {
    init.body = data;
    if (headers['content-length'] == null) headers['content-length'] = String(data.length);
  }
  return new Request(url, init);
}

export function makeFileRequest(id, { query } = {}) {
  const qs = query != null ? query : `id=${encodeURIComponent(String(id))}`;
  return new Request(`http://127.0.0.1/api/pkh/file?${qs}`, { method: 'GET' });
}

/**
 * A web ReadableStream that yields `chunks` and records how many bytes were
 * actually pulled and whether the consumer cancelled or reached the end.
 */
export function makeObservedStream(chunks, { chunkDelayMs = 0 } = {}) {
  const buffers = chunks.map((c) => (Buffer.isBuffer(c) ? c : Buffer.from(c)));
  const total = buffers.reduce((sum, b) => sum + b.length, 0);
  const state = { pulled: 0, delivered: 0, done: false, cancelled: false };
  let index = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      if (chunkDelayMs) await delay(chunkDelayMs);
      if (index >= buffers.length) {
        state.done = true;
        controller.close();
        return;
      }
      const chunk = buffers[index++];
      state.pulled += chunk.length;
      state.delivered += chunk.length;
      controller.enqueue(new Uint8Array(chunk));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state, total };
}

/* -------------------------------------------------------------------------- */
/* Nine-type fixtures                                                         */
/* -------------------------------------------------------------------------- */

const BASE64 = {
  // 1x1 transparent PNG (real minimal bytes).
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  // 1x1 JPEG (real minimal bytes).
  jpg: '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
};

/** Small, real (stored) ZIP archive builder for Office fixtures. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  // Fixed DOS timestamp for reproducible fixtures.
  const dosTime = (0 << 11) | (0 << 5) | 0;
  const dosDate = ((2025 - 1980) << 9) | (1 << 5) | 1;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + data.length;
  }
  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function makePdf() {
  return Buffer.from(
    '%PDF-1.4\n'
    + '%\xE2\xE3\xCF\xD3\n'
    + '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'
    + '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'
    + '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n'
    + 'trailer\n<< /Root 1 0 R /Size 4 >>\n%%EOF\n',
    'latin1',
  );
}

function makeDocx() {
  return makeZip([
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        + '</Types>',
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        + '</Relationships>',
    },
    {
      name: 'word/document.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + '<w:p><w:r><w:t>知识中心 DOCX 测试</w:t></w:r></w:p>'
        + '</w:body></w:document>',
    },
  ]);
}

function makeXlsx() {
  return makeZip([
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        + '</Types>',
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        + '</Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></sheets>'
        + '</workbook>',
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>知识中心 XLSX 测试</t></is></c></row></sheetData>'
        + '</worksheet>',
    },
  ]);
}

function makePptx() {
  return makeZip([
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
        + '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        + '</Types>',
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>'
        + '</Relationships>',
    },
    {
      name: 'ppt/presentation.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        + '<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>'
        + '</p:presentation>',
    },
    {
      name: 'ppt/slides/slide1.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        + '<p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>知识中心 PPTX 测试</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>'
        + '</p:sld>',
    },
  ]);
}

export const TEXT_FIXTURES = Object.freeze({
  txt: {
    name: '读书笔记.txt',
    ext: 'txt',
    mime: 'text/plain',
    text: '读书笔记\n第一行：价值投资与安全边际\n第二行：ETF 指数基金定投\n第三行：归因分析 100% 确定性_测试\n',
  },
  md: {
    name: '学习计划.md',
    ext: 'md',
    mime: 'text/markdown',
    text: [
      '# 学习计划',
      '',
      '## 本周目标',
      '- 复习 概率论 与 线性代数',
      '- 阅读《贫穷的本质》第三章',
      '- 整理 项目复盘 模板',
      '',
    ].join('\n'),
  },
  csv: {
    name: '投资记录.csv',
    ext: 'csv',
    mime: 'text/csv',
    text: '日期,项目,金额,备注\n2025-01-02,沪深300ETF,10000,定投\n2025-01-09,纳斯达克ETF,5000,定投\n2025-01-16,债券基金,20000,再平衡\n',
  },
});

/**
 * Payload bytes for the nine supported types.  Office fixtures are valid
 * minimal ZIP packages; PDF carries a real `%PDF-` header; PNG/JPG are real
 * minimal images; text types are real UTF-8 text.
 */
export const FIXTURE_BUILDERS = Object.freeze({
  pdf: { name: '测试文档.pdf', ext: 'pdf', mime: 'application/pdf', build: makePdf },
  docx: { name: '测试文档.docx', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', build: makeDocx },
  xlsx: { name: '测试表格.xlsx', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', build: makeXlsx },
  pptx: { name: '测试演示.pptx', ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', build: makePptx },
  png: { name: '测试图片.png', ext: 'png', mime: 'image/png', build: () => Buffer.from(BASE64.png, 'base64') },
  jpg: { name: '测试照片.jpg', ext: 'jpg', mime: 'image/jpeg', build: () => Buffer.from(BASE64.jpg, 'base64') },
  txt: { name: TEXT_FIXTURES.txt.name, ext: 'txt', mime: 'text/plain', build: () => Buffer.from(TEXT_FIXTURES.txt.text, 'utf8') },
  md: { name: TEXT_FIXTURES.md.name, ext: 'md', mime: 'text/markdown', build: () => Buffer.from(TEXT_FIXTURES.md.text, 'utf8') },
  csv: { name: TEXT_FIXTURES.csv.name, ext: 'csv', mime: 'text/csv', build: () => Buffer.from(TEXT_FIXTURES.csv.text, 'utf8') },
});

export const NINE_TYPES = Object.freeze(['pdf', 'docx', 'xlsx', 'pptx', 'txt', 'md', 'csv', 'png', 'jpg']);

/** Returns `{name, ext, mime, data}` for a fixture type. */
export function fixture(type, overrides = {}) {
  const def = FIXTURE_BUILDERS[type];
  assert.ok(def, `unknown fixture type: ${type}`);
  return {
    name: overrides.name ?? def.name,
    ext: def.ext,
    mime: def.mime,
    data: Buffer.isBuffer(overrides.data) ? overrides.data : def.build(),
  };
}

/** Import one fixture of the given type; returns `{status, document}`. */
export async function importFixture(app, type, overrides = {}) {
  const f = fixture(type, overrides);
  return app.importBuffer(overrides.name ?? f.name, f.data, overrides);
}

/**
 * Import a text file, wait for the extraction queue to finish, and return the
 * latest DocSummary (contentStatus ready or empty).
 */
export async function importReadyText(app, name, text, opts = {}) {
  const res = await app.importText(name, text, opts);
  const id = res.document.id;
  const detail = await app.waitForExtraction(id);
  return detail.document;
}

/** Deterministic pseudo-random bytes that contain no NUL (for large text). */
export function makeTextBytes(lines, { charsPerLine = 60 } = {}) {
  const parts = [];
  for (const line of lines) {
    let s = String(line);
    while (s.length < charsPerLine) s += ' 补充内容 测试数据';
    parts.push(s);
  }
  return Buffer.from(parts.join('\n') + '\n', 'utf8');
}

/** Deterministic bytes of a given length (binary-safe). */
export function makeBytes(length, { fill = 0x61 } = {}) {
  const buf = Buffer.alloc(length, fill);
  return buf;
}

/* -------------------------------------------------------------------------- */
/* Fixture self-checks (regression guard for the test harness itself)         */
/* -------------------------------------------------------------------------- */

export function fixtureSignatures() {
  return {
    pdf: fixture('pdf').data.subarray(0, 5).toString('latin1') === '%PDF-',
    png: fixture('png').data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    jpg: fixture('jpg').data.subarray(0, 3).toString('hex') === 'ffd8ff',
    docx: fixture('docx').data.subarray(0, 4).toString('hex') === '504b0304',
    xlsx: fixture('xlsx').data.subarray(0, 4).toString('hex') === '504b0304',
    pptx: fixture('pptx').data.subarray(0, 4).toString('hex') === '504b0304',
  };
}

/** Write an arbitrary file, creating parent directories. */
export function writeTestFile(file, data, mode) {
  writeFileSync(file, data, mode == null ? undefined : { mode });
  return file;
}

/** Read a JSON file; used by tests for package/locale checks. */
export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}
