# Personal Knowledge Hub — Phase 1 implementation contract

This is the internal build contract for phase 1. It is intentionally concrete so
the Host and Client halves can be developed in parallel. The approved product
plan remains the source of truth for scope; this document fixes wire shapes.

## 0. Scope reminder

Phase 1: local-only plugin shell, import/archive of PDF/DOCX/XLSX/PPTX/TXT/MD/
PNG/JPG/CSV, virtual folders, multi-level categories, multi-tags, keywords,
metadata/provenance, raw-file immutability, revision/audit basics, trash with
explicit confirmation, basic full-text search (only TXT/MD/CSV bodies),
three-column Web UI with the user's eight in-page nav items. No AI, no network,
no parser dependencies, no PDF/Office/image text extraction.

Target: Harness Web UI (Cordis bundle), profile `web`, DSH `0.2.2-rc.1`.

## 1. Package and runtime

- Package name: `@local/personal-knowledge-hub`; package directory is the
  project root.
- Host entry: `index.js` (already present), delegating to `lib/host/plugin.js`.
- Client entry: generated `client.js` (browser module-loader factory). Source in
  `client-src/`; built by `scripts/build-client.mjs` using only Node built-ins.
  `client.js` must be regenerated and committed.
- Host must run on Node 24 with only built-ins + Cordis `ctx` services. Do not
  import `@deepseek-ai/*`, `zod`, `schemastery`, or any npm package at runtime.
  The workspace plugin cannot resolve those packages.
- Client may only `require('react')` (and `react/jsx-runtime` if desired) from
  the baseline; no host-client UI packages, no npm imports, no separate build
  tool. Prefer `React.createElement` through a local `h` helper.
- Zero network calls in phase 1.

## 2. Data root and storage

Default root: `path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'knowledge-hub')`.
Allow `config.dataDir` override (absolute path only; empty/undefined = default).
Create root and subdirs with mode 0700; files 0600. Use `node:fs` — the
profile's `ctx.fs` is a sandbox and cannot write `$DSH_HOME`.

```
<dataDir>/
  db/knowledge.sqlite      metadata + revision/audit + rebuildable FTS index
  objects/<sha[0:2]>/<sha> immutable raw originals (content-addressed)
  derived/<docId>/text.txt extracted plain text for TXT/MD/CSV
  tmp/                     upload staging; emptied at startup
  backups/                 reserved for phase 4
```

`objects/` and `derived/` must never be written from client input paths. Raw
objects are never modified or deleted except by the explicit purge flow.

SQLite: `node:sqlite` `DatabaseSync`; WAL; foreign_keys ON; busy_timeout 5000.
One shared connection. Only the Host writes. Use transactions for multi-row
mutations. `search_chunks` is an FTS5 table with a chunked body index:

```sql
CREATE VIRTUAL TABLE search_chunks USING fts5(
  doc_id UNINDEXED,
  chunk_no UNINDEXED,
  line_start UNINDEXED,
  line_end UNINDEXED,
  text,
  tokenize='trigram'
);
```

Chunking: target ~1800 characters per chunk, never split mid-line when avoidable,
hard split long lines. Store 1-based line start/end. A document's text is also
written to `derived/<docId>/text.txt`. FTS is rebuildable from derived text.
Phase 1 uses chunk-level FTS. For a term shorter than 3 Unicode code points,
body matching uses `instr(lower(text), lower(?)) > 0` because trigram needs 3+.

Required tables (names/fields may be extended; these semantics are required):

- `documents`: id, title, original_name, ext, mime, size_bytes, sha256 (UNIQUE),
  folder_id, source_kind, source_label, source_note, file_created_at,
  imported_at, updated_at, trashed_at, revision, content_status,
  content_error, current_file_id.
- `files`: id, document_id, version_no, blob_path, size_bytes, sha256,
  created_at, note.
- `folders`: id, name, parent_id, sort, created_at, updated_at.
- `categories`: id, name, parent_id, sort, preset, created_at, updated_at.
- `doc_categories`: document_id, category_id, origin, confirmed, created_at.
- `tags`: id, name, name_norm UNIQUE, created_at, updated_at.
- `doc_tags`: document_id, tag_id, origin, confirmed, created_at.
- `document_keywords`: document_id, keyword, keyword_norm, origin, confirmed,
  created_at.
- `document_revisions`: id, document_id, revision, action, changed_fields_json,
  snapshot_json, actor, created_at.
- `audit_log`: id, at, actor, action, entity_type, entity_id, detail_json.
- `imports`: import-attempt history (id, document_id nullable, original_name,
  size_bytes, sha256, source_kind, source_label, source_note, folder_id,
  file_created_at, result, error_code, created_at).
- `settings`: key, value_json, updated_at.
- `search_chunks` (FTS5 above) plus ordinary tables for migrations/schema.

Seed the five preset category trees with these stable IDs (only on a fresh
database; a `categories_seeded` flag in `settings` prevents re-seeding after a
user deletes categories). Initial root order: investment, work, tech, learning,
life.

```
cat:investment 投资与金融
  cat:investment:stocks 股票投资
  cat:investment:etf ETF
  cat:investment:financial-analysis 财务分析
  cat:investment:macro 宏观经济
  cat:investment:asset-allocation 资产配置
cat:work 工作与职业
  cat:work:workflow 工作流程
  cat:work:project-management 项目管理
  cat:work:skills 专业技能
  cat:work:materials 工作资料
cat:tech 技术与 AI
  cat:tech:ai 人工智能
  cat:tech:software-engineering 软件工程
  cat:tech:ai-agent AI Agent
  cat:tech:automation 自动化工具
cat:learning 学习与教育
  cat:learning:notes 学习笔记
  cat:learning:courses 专业课程
  cat:learning:reading 读书笔记
cat:life 生活与个人成长
  cat:life:plans 个人计划
  cat:life:lessons 经验总结
  cat:life:knowledge 实用知识
```

Initial seed uses `preset=1`. User-renamed/deleted/moved presets are never
restored by upgrades. `doc_categories`, `doc_tags`, `document_keywords` default
to `origin='user', confirmed=1`; phase 1 only writes user rows. Future AI must
use a separate suggestion path and never mutate confirmed rows.

Content status: `pending | processing | ready | failed | deferred | empty`.
`deferred` = PDF/DOCX/XLSX/PPTX/PNG/JPG (phase 2 parsing); `empty` = text with
no content; `failed` = extraction error (raw and derived partials safe).
Extraction is a background FIFO (concurrency 1) and must not block import
responses. On startup reset `processing` to `pending`, sweep `tmp/`, enqueue
pending text docs. On restore, enqueue pending text docs. Content extraction
must not invalidate `revision`.

Allowed types and signatures:
- `pdf` `%PDF-`; `png` 89 50 4E 47 0D 0A 1A 0A; `jpg` FF D8 FF;
  `docx`, `xlsx`, `pptx` start with `PK\x03\x04`.
- `txt`, `md`, `csv` are decoded text (UTF-8 BOM, UTF-16 BOM, fallback GB18030;
  reject likely-binary content with NUL/control-heavy sample).
- Reject SVG, HTML, executables and unknown extensions. Never execute content or
  shell out.

Limits (configurable): default per-file 100 MiB (images 30 MiB), client batch
50 files / 500 MiB. Server enforces per-file limits and (if feasible) receives
no batch context; client enforces batch limits before upload.

## 3. Import / download HTTP routes

Authenticated exact routes registered through `ctx.connection.fetch.register`
(never bare webServer routes):

- `POST /api/pkh/import?name=<urlencoded>&folderId=<id>&lastModified=<ms>`
  Raw request body is the file (not multipart). `requestBody: 'streaming'`.
  Validate query and target folder before/while draining; **always drain the
  full request body before responding** (the bridge closes the connection
  otherwise). On error or duplicate, delete the temporary file. Return JSON.
  - 200 `{status: 'imported', document: DocSummary}`
  - 200 `{status: 'duplicate', document: DocSummary}` where document is the
    existing record (may be trashed; `trashedAt` tells the client).
  - 4xx `{error: {code, message}}`; 413 for too large; 415 for unsupported
    type/signature mismatch.
  - Success must commit raw object + DB rows before responding; text extraction
    may continue asynchronously (contentStatus pending).
- `GET /api/pkh/file?id=<docId>`
  Stream the raw object with `Content-Disposition: attachment; filename*=UTF-8''...`,
  `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`. Verify that the
  resolved object path is inside `<dataDir>/objects` and belongs to the doc.
  Only active/trashed docs; 404 when missing. Non-owner is already rejected by
  the `/api` bridge.

Duplicate policy: same sha256 → only one document. Duplicate import is recorded
in `imports` (result `duplicate`) and audit, but does not change the existing
document's revision/updatedAt.

## 4. Metadata RPC channel

Metadata calls use one authenticated exact Fetch route:

- `POST /api/pkh/rpc` with JSON body `{endpoint, payload}`. The route uses
  `requestBody: 'buffered'` and returns the usual envelope
  `{ok:true,value}` or `{ok:false,error:{code,message,details?}}`.
- The `/api` bridge authenticates the browser/API peer and restricts exact
  routes to owner peers before this handler runs. The handler additionally
  checks `peer?.principal?.kind === 'owner'` at its unit-test dispatch entry
  (`app.rpcHandler`) so direct calls with a non-owner are refused with
  `forbidden`.
- Unknown errors are logged via `ctx.logger` (no document content/secrets) and
  returned as a generic `internal_error`. `ok:false` is a normal result; HTTP
  transport failures (including 401/403 from the bridge) are thrown by the
  client.
- The generic `ctx.connection.rpc.handle()` channel is intentionally not used:
  its registration relies on the caller's shadow context injecting `webServer`,
  which is brittle for a local linked plugin. One authenticated `/api` route
  gives the same owner-only protection with less coupling.
- Client helper: `fetch('api/pkh/rpc', {method:'POST', ...})` and parse the
  envelope; relative path, same-origin credentials, `cache: 'no-store'`.
- The upload and download routes below use the same `/api` bridge and owner
  restriction.

Client only sends business IDs/values. Validate every payload field in the Host
(string limits, integer ranges, enum membership, array bounds, IDs exist).
Error codes: `bad_request`, `not_found`, `forbidden`, `unknown_endpoint`,
`revision_conflict`, `document_trashed`, `document_not_trashed`,
`ticket_invalid`, `ticket_expired`, `folder_not_empty`, `category_not_empty`,
`invalid_parent`, `cycle`, `max_depth`, `duplicate_name`, `nothing_to_update`,
`name_required`, `name_too_long`, `unsupported_action`. Messages are Chinese
and safe to show to the user. On `revision_conflict` include
`details.currentRevision`.

### Shared shapes

`DocSummary` (exact fields; client can rely on all of them):

```ts
{
  id: string, title: string, originalName: string, ext: string, mime: string,
  sizeBytes: number, sha256: string,
  folderId: string | null, folderName: string | null,
  sourceKind: string, sourceLabel: string, sourceNote: string,
  fileCreatedAt: string | null, importedAt: string, updatedAt: string,
  trashedAt: string | null, revision: number,
  contentStatus: 'pending'|'processing'|'ready'|'failed'|'deferred'|'empty',
  contentError: string | null,
  categories: {id: string, name: string}[],
  tags: string[], keywords: string[]
}
```

`DocListEntry = DocSummary & { snippet?: string | null; lineStart?: number | null;
lineEnd?: number | null; matchedFields?: string[] }`.
`snippet` may contain `[[` and `]]` markers around matches. `matchedFields`
contains any of `title`, `filename`, `tags`, `categories`, `keywords`, `body`.

`DocumentDetail`:

```ts
{
  document: DocSummary,
  excerpt: string,            // first ~1500 chars of derived text, or ''
  downloadUrl: string,        // "api/pkh/file?id=<id>"
  versions: {id, versionNo, sizeBytes, sha256, createdAt, note}[],
  revisions: {revision, actor, action, createdAt, changedFields: string[]}[],
  audit: {at, actor, action, detail: object | null}[]
}
```

Revision `changedFields` codes: `import`, `title`, `folderId`, `categories`,
`tags`, `keywords`, `sourceNote`, `trash`, `restore`; `action` codes:
`import`, `update`, `trash`, `restore`. Audit `action` codes:
`document.import`, `document.duplicate_import`, `document.update`,
`document.trash`, `document.restore`, `document.purge`, `document.retry_extract`,
`folder.create|update|delete`, `category.create|update|delete`,
`tag.create|rename|delete`, `import.rejected`, `content.indexed`,
`content.failed`, `index.rebuilt`. `detail` must not contain document body or
secrets.

`Folder`: `{id, name, parentId, sort, count}` where `count` = active docs
directly in that folder.
`Category`: `{id, name, parentId, sort, preset, count, totalCount}` where
`count` = active docs directly assigned, `totalCount` = active docs assigned to
it or any descendant.
`Tag`: `{id, name, count}` active docs.
Dates are ISO-8601 UTC strings. `fileCreatedAt` comes from the browser
`lastModified` when valid, else null.

### Endpoints

1. `overview.get` → `{stats, recentImports, recentUpdates, categoryStats,
   pendingDocs, learningRecent}`.
   - `stats`: `{active, trashed, totalBytes, unclassified, processing, failed,
     deferred, categories, tags, folders, importedThisWeek}`.
   - `recentImports` newest 6 active importedAt desc; `recentUpdates` newest 6
     active updatedAt desc.
   - `categoryStats`: top-level categories `{id, name, count}` where count
     includes descendants (active docs).
   - `pendingDocs`: up to 6 active docs with no categories, updatedAt desc.
   - `learningRecent`: `[]` in phase 1.
2. `documents.list` payload `{q?, view?: 'active'|'trash', folderId?,
   categoryId?, tagId?, ext?, unclassified?: boolean, dateFrom?, dateTo?,
   page?, pageSize?, sort?: 'relevance'|'imported'|'updated'|'title'}`.
   Defaults active, page 1, pageSize 30, sort `relevance` if q else `imported`.
   Returns `{items: DocListEntry[], total, page, pageSize, hasMore}`.
   - `q`: trim; split on whitespace; max 8 terms, max 80 code points/term; ALL
     terms must match somewhere in (title, originalName, keywords, tag names,
     category names, body). Metadata matching uses LIKE with `%`, `_`, `\`
     escaped. Body: terms >= 3 code points use FTS5 trigram phrase queries
     (quote and escape `"`), shorter terms use instr(lower(...)). Search
     excludes trashed in active view, includes only trashed in trash view.
     Multiple terms are ANDed. Empty q → normal filtered listing.
   - `dateFrom`/`dateTo` are `YYYY-MM-DD`, inclusive local calendar days applied
     to importedAt. `categoryId` includes descendants. `unclassified` = active
     with no categories. Sort must be stable; when q is absent, `relevance`
     falls back to `imported`.
   - Body hits return the best chunk's snippet (with `[[`/`]]`) and 1-based
     lineStart/lineEnd. Metadata-only hits may have snippet null.
   - `pageSize` 1..100; clamp page to >=1; total is after filters and q.
3. `documents.get` `{id}` → `DocumentDetail`.
4. `documents.update` `{id, expectedRevision, patch: {title?, folderId?,
   categoryIds?, tagNames?, keywords?, sourceNote?}}` → `DocumentDetail`.
   - `expectedRevision` required integer and must equal current revision; else
     `revision_conflict` with currentRevision. Only provided patch keys change.
     `folderId` may be null; categoryIds/tagNames/keywords replace the full set.
     title 1..300 trimmed; folder/category IDs must exist; tag names max 40,
     max 32 tags, created if missing and deduped case-insensitively; keywords
     max 80, max 50, deduped case-insensitively; sourceNote max 500. Reject an
     empty patch with `nothing_to_update`. Increment revision, append revision
     snapshot with changed fields and audit. Categories/tags/keywords rows are
     written with origin 'user', confirmed 1.
5. `documents.trash` `{id, expectedRevision}` → `DocumentDetail`. Active only;
   sets trashedAt, revision++, snapshot/audit. Content status/FTS untouched.
6. `documents.restore` `{id, expectedRevision}` → `DocumentDetail`. Trashed only;
   clears trashedAt, revision++, snapshot/audit; re-enqueue pending text docs.
7. `documents.purge.request` `{id, expectedRevision}` → `{ticket, expiresAt}`.
   Only trashed docs; revision must match. One-time in-memory ticket valid 10 min.
8. `documents.purge.confirm` `{id, ticket}` → `{purged: true, id}`. Validates
   ticket/id/revision and that doc is still trashed. Permanently removes the
   document, its files/associations/revisions, derived dir and FTS rows; keeps
   audit tombstone and imports history; removes object only if no remaining
   file references the same sha. Must never expose this through AI tools.
9. `documents.retryExtract` `{id}` → `DocumentDetail`. Only text formats;
   permitted when status is failed or pending; sets pending and enqueues.
10. `folders.list` → `{folders: Folder[]}` flat, sorted by parent/path.
11. `folders.create` `{name, parentId?}` → `{folder: Folder}`. name 1..80,
    trimmed, unique among siblings (case-insensitive), parent must exist;
    reject cycles. Depth limit 8.
12. `folders.update` `{id, name?, parentId?: string|null}` → `{folder}`;
    same constraints; parentId null moves to root; guard cycles/depth.
13. `folders.delete` `{id}` → `{deleted:true}`; only when no child folders and
    no documents (active or trashed) reference it; else `folder_not_empty`.
14. `categories.list` → `{categories: Category[]}` flat.
15. `categories.create` `{name, parentId?}` → `{category}`; name 1..80, trimmed,
    sibling unique, parent exists, depth limit 5.
16. `categories.update` `{id, name?, parentId?: string|null}` → `{category}`;
    same guards; moving preserves descendants; seed presets never restored.
17. `categories.delete` `{id}` → `{deleted:true}`; only when no child categories
    and no documents (active or trashed) are assigned; else
    `category_not_empty`.
18. `tags.list` → `{tags: Tag[]}` sorted by name.
19. `tags.create` `{name}` → `{tag}`; name 1..40, unique case-insensitively.
20. `tags.rename` `{id, name}` → `{tag}`; same constraints.
21. `tags.delete` `{id}` → `{deleted:true}`; removes associations from all docs
    (active and trashed) and records audit.
22. `settings.get` → `{version, phase: 1, dataDir, limits: {maxFileBytes,
    maxImageBytes, maxBatchFiles, maxBatchBytes}, search: {ok, engine:
    'fts5-trigram', fallback: 'like-short-terms'}, features: {ai:false,
    graph:false, review:false, backup:false}}`.
23. `maintenance.rebuildIndex` → `{indexed, failed}`. Rebuild the chunk/FTS
    index from derived text for all docs whose contentStatus is ready/empty;
    docs with missing derived text count as failed (raw untouched). Useful for
    recovery and tests.

Owner check applies to all RPC endpoints; a non-owner gets `forbidden`.

## 5. Client requirements

Register via `ctx.slots` after `exports.inject = ['slots','locale','connection']`
(and `dsh.client.inject` contains `@deepseek-ai/dsh-client-connection`).

- `ctx.locale.register(NS, {zh, en})` with Chinese primary and English fallback
  for all visible chrome; bind and use `t`. (UI chrome should route through the
  locale service; document content is never translated.)
- `ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({name:
  'sidebar.panellist', id: PANEL_ID, order: 20, label: () => label, locale: NS},
  Icon))` where `PANEL_ID = 'personal-knowledge-hub'` and `label` is
  `知识中心` / `Knowledge Hub`. `main` uses the same key:
  `ctx.slots.inject('main', () => ctx.slots.register({name:'main', key:
  PANEL_ID, locale: NS, inject: () => ({})}, Page))`.
- Icon props: `{size, active}`; draw an original inline SVG, theme-friendly.
- In-page navigation (left) must be exactly: 知识库首页, 全部资料, 知识分类,
  标签管理, 知识图谱, AI 知识助手, 学习与复习, 系统设置. Graph/Assistant/Review
  are disabled/coming-soon pages clearly labelled 阶段三/四; do not fake data.
  Search is not a nav item: it lives in 全部资料 and as a quick search on 首页.
  Settings is one of the eight items.
- Three-column layout: in-page left nav, center content, right detail panel.
  On 768–1279 px, collapse in-page nav (rail or drawer) and show details as an
  overlay drawer; desktop >= 1280 px shows all three. Do not replace the app
  root, no iframes, no host client package imports, no direct DOM outside React.
- Use host tokens, not literal theme colors: `--dsw-alias-bg-base`,
  `--dsw-alias-bg-layer-1/2/3`, `--dsw-alias-border-l1..l4`,
  `--dsw-alias-label-primary/secondary/tertiary/caption`,
  `--dsw-alias-interactive-bg-hover/active`,
  `--dsw-alias-button-primary-fill/hover`,
  `--dsw-alias-state-error-primary`, `--dsw-alias-state-success-primary`,
  `--dsw-alias-state-warn-primary`, `--dsw-alias-brand-primary`,
  `--dsw-alias-label-primary-foreground`, and sensible fallbacks for missing
  tokens. A single injected `<style>` with `.pkh-` prefixed classes is fine.
- Pages:
  - 首页: stats cards (资料总数, 本周新增, 未分类/待整理, 存储占用), recent
    imports, recent updates, top-level category bars, quick search, import
    button, learning placeholder.
  - 全部资料: search field, filters (type, category, tag, date range,
    unclassified, trash toggle, sort), result count, list with type, title,
    original name/folder, categories, tags, status chips, updated/import time;
    pagination; empty/error/loading states. In left nav when on this page show a
    folder tree with counts plus 新建文件夹; folder selection filters; folder
    rename/delete via detail panel/context actions. Selecting a row opens the
    right detail panel.
  - 知识分类: category tree with counts, create root/child, select for edit in
    right panel, rename/move/prevent cycle, delete guarded. Show that
    user-confirmed classifications are protected (phase 1 all manual). 
  - 标签管理: tag list with counts, create, select for rename/delete; deletion
    requires confirm.
  - 系统设置: data root, version/phase, import limits, search engine status,
    feature toggles disabled with phase labels, rebuild-index button, note that
    AI/external calls are off. No fake backup UI.
  - 占位 pages: explain feature and phase; no fake controls.
- Right detail panel:
  - Document: title, original name, type/size, source label/note, SHA-256,
    folder, imported/file-created/updated times, content status + retry for
    failed text, categories/tags/keywords editors, excerpt, download link,
    revision/audit history, trash/restore, purge (only in trash) with explicit
    two-step confirmation. Edits use document.update with expectedRevision.
    Revision conflict → explain and reload.
  - Folder / category / tag: edit forms and destructive action.
  - No selection: compact help/empty state.
- Import: hidden multi-file input + button; accept `.pdf,.docx,.xlsx,.pptx,
  .txt,.md,.png,.jpg,.jpeg,.csv`; drag/drop optional. Enforce batch 50 files /
  500 MiB and per-file 100 MiB (images 30 MiB) before upload; show per-file
  progress/status, duplicate message (mention trash if applicable), and refresh
  lists. Use `fetch('api/pkh/import?...', {method:'POST', body:file, headers:
  {'content-type':'application/octet-stream'}})`; no multipart. After import,
  refresh; extraction is async so show pending/processing and poll/refresh
  quietly while visible pending text docs exist.
- Trash: All docs "回收站" toggle; confirm before trashing; restore; permanent
  purge requires a second explicit confirmation (ideally typing the document
  title or a clear destructive checkbox) and uses purge.request then
  purge.confirm. Never call purge directly from a single click.
- Accessibility: buttons/inputs labelled, focus management for dialogs, Escape
  closes dialogs, aria-live for toasts/errors; avoid hover-only actions.
- Keep all UI copy Chinese-first. No external icon/CDN/font requests. Inline SVG
  icons only. Avoid literal content HTML injection: render text as React text;
  the server-provided snippet markers `[[`/`]]` may be rendered as `<mark>` by
  splitting text, never via dangerouslySetInnerHTML.
- Data display must handle API errors gracefully (banner/toast) and preserve
  unsaved form state when a save fails. Refresh revision conflict.
- Build: `scripts/build-client.mjs` concatenates `client-src/*.js` into a
  `window.__ModuleLoader__.load({ id: '@local/personal-knowledge-hub',
  factory(require) { ... } })` wrapper. The factory returns
  `{inject:['slots','locale','connection'], apply}`. No ESM imports in source.
  `client.js` must pass `node --check`.
- `dsh.client.inject` already includes client connection; the client factory
  `inject` must include `slots`, `locale`, `connection`.

## 6. Testing contract

Lead will build `test/` and `scripts/check.mjs`. Host modules must expose pure
functions/factories that can be constructed with a temp `dataDir` and fake
`ctx`/`logger`, e.g. `createApp({ ctx, config })` returning `{ rpc, importFile,
download, stop, ... }`. Do not require a real Cordis context for unit tests.
The plugin entry `lib/host/plugin.js` wires services and lifecycle.

Required behavior to test: migration idempotence/reopen; seed once; import all
nine types; signature mismatch; oversized; duplicate; raw hash preserved;
failed extraction leaves raw; path traversal names; owner rejection; upload
body drained; list/filter/search (1/2/3-char Chinese, multi-term, escaped
FTS/LIKE, dates, category descendants, trash); category/tag/folder guards;
revision conflict; trash/restore/purge ticket; rebuild index; API shapes.
