# Personal Knowledge Hub — phase 1 test suite

Default run: **67 tests, 66 pass, 1 skipped** (the opt-in live-broker test),
0 failures, in about 22 s. This directory contains the independent phase-1
verification for the Host
(import, storage, search, metadata RPC, taxonomy, trash/purge, maintenance,
HTTP routes, plugin wiring and the backup helper) plus self-tests for
`scripts/check.mjs`. It uses only Node built-ins and `node:test`; no npm
dependencies, no external files and no network access in the default run.

## Running

```bash
# all module tests (also available as `npm test`; Node 24.22.1 rejects a bare
# directory argument, so package.json uses an explicit glob)
node --test test/*.test.js

# static/security check for the plugin (read-only, no side effects)
node scripts/check.mjs

# opt-in live-broker auth checks against a running Harness Web
PKH_LIVE_URL=http://127.0.0.1:3080 node --test test/live-broker.test.js
# or: PKH_LIVE_URL=http://127.0.0.1:3080 npm test
```

`npm test` runs every `test/*.test.js` file in parallel (about 20–25 s on the
development device). The live-broker test is skipped unless `PKH_LIVE_URL` is
set, so the default suite stays offline.

## Files and coverage

| File | Tests | Focus |
| --- | --- | --- |
| `storage.test.js` | 11 | data-root layout/modes (0700/0600), required tables/columns, FTS5 `trigram`, preset seed (24 stable ids/order), `settings.get`, empty overview, reopen idempotence (migration + seed + data), deleted-preset no-revive, `tmp/` sweep, startup `processing → pending` + re-index, initial preview, dataDir validation |
| `import.test.js` | 12 | nine types archived (real minimal ZIP/PNG/JPG/PDF fixtures), exact `DocSummary`, raw object hash/mode/size, derived text for TXT/MD/CSV, deferred binaries, extension case + `.jpeg`, `lastModified`, signature/extension mismatches, unsafe names/traversal/controls/overlong, per-file & image limits (413, body drained), zero/truncated inputs, duplicate active/trashed + imports history + revision/updatedAt unchanged, same-name-different-content, raw immutability, concurrent same-hash imports |
| `search.test.js` | 7 | UTF-8 BOM/UTF-16LE/GB18030 decoding, CRLF, chunk line ranges, whitespace = `empty`; Chinese 1/2/3+ code point queries, multi-term AND, TXT/MD/CSV body search, metadata fields (`title`/`filename`/`tags`/`categories`/`keywords`) and `matchedFields`, `%`/`_`/`\`/quotes literally, FTS/LIKE metacharacters, 8-term/80-code-point limits, deferred binaries never body-searchable, snippet `[[…]]` markers and line spans, empty-q listing, stable order |
| `list-filters.test.js` | 6 | category descendant filter and direct/total counts, `overview.categoryStats`, tag/folder/ext/unclassified/combined filters, trash view, active-only counts, local-calendar date filters (inclusive; UTC-day implementation would fail), `importedThisWeek`, pagination/clamping, `imported`/`updated`/`title`/`relevance` sorting and tie-breaks, overview recent/pending aggregates, list payload validation |
| `rpc.test.js` | 6 | owner-first `forbidden` for every endpoint + malformed peers, unknown endpoints, payload/id validation, revision conflicts (`details.currentRevision`), state-before-revision ordering, `documents.update` full-set replacement/dedupe/order, `origin='user'`/`confirmed=1` rows, user-input tag/keyword limits, revision snapshots/audit/`updatedAt`, atomic validation failures, `DocumentDetail` shape |
| `taxonomy.test.js` | 5 | folders create/list tree order/count/depth 8/validation; folder rename/move/cycle/depth/duplicates/delete guards (active & trashed docs) + `folderName` propagation; categories seeded tree/counts/depth 5/moves/cycles; category delete guards + preset deletion/rename persistence; tags create/list order/counts/rename/delete across active & trashed docs |
| `trash-purge.test.js` | 5 | trash/restore revision/audit/`updatedAt` and content/FTS/raw preservation; restore re-enqueues a pending text doc (derived/FTS rebuilt without revision bump); purge tickets (revision-bound, wrong id/ticket, expiry at boundary, single use, state changes, in-memory only); purge cascades DB/FTS/derived/object, keeps audit tombstone + imports history (`document_id=NULL`), re-import works; purging one doc keeps another's object |
| `maintenance.test.js` | 2 | failed extraction (derived path blocked) keeps raw/files, clears FTS, marks `failed`, exposes `content.failed`, no revision/updatedAt change; retry while blocked, then after repair `retryExtract → pending → ready` without revision bump; `retryExtract` state/type guards; `maintenance.rebuildIndex` from derived text (not cache), missing derived → `failed` without touching raw, retry recovery, counts/audit |
| `http-plugin.test.js` | 6 | `plugin.apply` registers exactly `/api/pkh/rpc` (POST/buffered), `/api/pkh/import` (POST/streaming), `/api/pkh/file` (GET/buffered) via `connection.fetch`, no legacy `connection.rpc` channel, dispose clears routes; RPC route success/business-error/bad-JSON shapes; plugin-mode helper path; import HTTP JSON errors (400/404/413/415, Chinese messages, headers) and `lastModified`; download headers (`filename*=UTF-8''`, RFC 5987 round-trip, nosniff, no-store, length), trashed access, purged/unknown/malformed-id 404/400s, non-GET refusal; tampered `blob_path` containment and missing object 404; `createApp` return API + owner check |
| `backup.test.js` | 2 | `scripts/backup.mjs` on a live temp hub: `VACUUM INTO` snapshot while open, objects/derived, manifest counts/schema/version, sha256 sidecar, tar listing/extraction, extracted DB integrity/FTS, source untouched, staging cleanup (isolated `TMPDIR`); default output under `dataDir/backups`, backups/tmp excluded from archive, missing DB/unknown arg failures; skipped when system `tar` is unavailable |
| `live-broker.test.js` | 1 (skipped by default) | live `/api` bridge: unauthenticated, forged Bearer/cookie and foreign-Origin requests to `/api/pkh/rpc`, `/api/pkh/file`, `/api/pkh/import` must be rejected (401/403) with no RPC/file/import envelope leaked. No real credentials are read, guessed or sent |
| `tooling.test.js` | 4 | `scripts/check.mjs` passes on the project and is read-only; fails on missing files, broken locale JSON, forbidden host `node:http` import, wrong `/api/pkh/rpc` registration and stale `client.js`; catches injected `eval`/`innerHTML`/`dangerouslySetInnerHTML` in client code even after rebuilding; client API layer uses only the three relative routes |

`helpers.js` (not a test file; `node --test` auto-discovery reports it as an
empty file) provides: unique temp dataDir per app under `os.tmpdir()`,
`createTestApp` + fake Cordis context, `createPluginTestApp` (real
`apply`/`ctx.connection.fetch` capture), owner/non-owner peers, import/download
Request builders, an observed upload stream for body-drain checks, nine-type
fixtures (valid minimal DOCX/XLSX/PPTX ZIPs, real minimal PNG/JPG, `%PDF-`
fixture, UTF-8 text), dynamic `config.now` clock, raw SQLite helpers
(inspection/crash simulation), `whenIdle`/polling, and cleanup.

## Conventions and deliberate expectations

- Error codes come from `docs/phase1-contract.md` and the Host's final
  implementation semantics confirmed by the implementation: state checks precede revision
  checks; purge tickets are revision-bound; `imports` rows exist for
  `imported`/`duplicate` only (rejected uploads are recorded as
  `import.rejected` audit rows); tags/keywords/categories use full-set
  replacement and case-insensitive dedupe preserving first occurrence; chunk
  `lineStart`/`lineEnd` are 1-based chunk ranges and a trailing newline does
  not create an extra line.
- Extraction failure is induced by replacing `dataDir/derived` with a file
  (works even when tests run as root, unlike chmod-based failures).
- Dates, sort order and ticket expiry use the injectable clock (`config.now`)
  instead of sleeping or relying on wall-clock races.
- `tmp/` must be empty after every import response/error/duplicate; upload
  bodies are verified fully consumed on success, duplicate, 400, 404, 413 and
  415 branches.
- Check self-tests copy the project into a temp dir and run
  `scripts/check.mjs --root <copy>`; failure scenarios are grouped into one
  mutated copy to keep the suite fast.

## Not covered here / explicitly unverified

- **Browser UI** (three-column rendering, responsive drawers, i18n, focus,
  dialogs, import progress/recovery): no browser is available to this suite.
  separate jsdom/React smoke tests were run outside the repository (not
  committed); visual/UX acceptance remains with the user. No fake UI tests
  were added to `test/`.
- **Real Cordis activation/mounting** (`dsh.web` sidebar/main slots, actual
  route mounting and plugin unload inside the running Host): verified on the live instance, not by this suite. Unit tests exercise the
  `apply`/`ctx.connection` contract with a fake context.
- **Authenticated non-owner 403**: the real `/api` bridge performs the
  owner-only check; this suite verifies (a) `rpcHandler` returns `forbidden`
  for any non-owner/forged peer directly and (b) live unauthenticated/forged/
  bad-Origin requests are rejected with 401/403. Minting a real non-owner
  credential was intentionally avoided (no token search or embedding).
- **Large 100 MiB / 30 MiB limits**: the same code paths are tested with small
  configured limits; a real 100 MiB upload is not exercised.
- **Phase 2+** extraction (PDF/Office/image/OCR), AI/graph/review/backup
  features, network isolation at OS level, and the manual restore procedure
  (Phase 4) are out of scope. Backup restore is only checked by extracting the
  archive in the smoke test.
- **AI exposure of purge**: there are no AI tools in phase 1 to exercise.
- **Failure residue**: a failed extraction may leave `.text-<uuid>.part`
  files under `derived/<docId>/`; tests assert raw/DB safety, missing
  `text.txt`, empty FTS and successful retry, not directory purity.

## Environment notes

- Tested with Node v24.22.1, `node:sqlite` (FTS5 trigram), system GNU tar
  1.35. Earlier Node-versions' `node --test test/` directory argument fails
  with `ERR_UNSUPPORTED_DIR_IMPORT` here; `package.json`'s test script uses
  `node --test test/*.test.js`.
- Tests run as the current user (on the development device: root). Temp roots
  live under `os.tmpdir()` and are removed via `t.after`; a failed test may
  leave its temp root for inspection.
- Live-broker results on the development instance (2026-12-26):
  `/api/pkh/rpc`, `/api/pkh/file` and `/api/pkh/import` without credentials or
  with forged Bearer/cookie → HTTP 401 `Unauthorized`; `/api/pkh/rpc` with a
  foreign `Origin` → HTTP 403 `Forbidden`; no JSON/RPC envelope leaked.
