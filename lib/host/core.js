/**
 * Personal Knowledge Hub host core: storage, SQLite state, import commit,
 * extraction queue, metadata operations and search.
 *
 * `createApp` in app.js wraps this with the RPC and HTTP handlers. The core is
 * intentionally independent of Cordis: only `node:` built-ins are imported.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { openDatabase } from './db.js'
import {
  PkhError,
  fail,
  isPlainObject,
  cpLength,
  nameNorm,
  validateName,
  requireId,
  requireRevision,
  optionalBoolean,
  normalizeExt,
  parseLocalDay,
  startOfLocalWeek,
  isInside,
  parseJson,
  titleFromName,
  truncateCp,
  toWellFormed,
  isoAt,
  makeClock,
  resolveDataDir,
  resolveLimits,
  resolvePurgeTicketTtl,
  createLogger,
  TEXT_EXTS,
  EXT_MIME,
} from './util.js'
import { chunkText, extractText, excerptOf, buildSnippet, findTermMatches } from './text.js'

const MAX_FOLDER_DEPTH = 8
const MAX_CATEGORY_DEPTH = 5
const MAX_CATEGORY_ASSIGN = 100
const MAX_TAGS = 32
const MAX_KEYWORDS = 50
const MAX_KEYWORD_LENGTH = 80
const MAX_SOURCE_NOTE = 500

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key)

function chunkArray(items, size) {
  const out = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function placeholders(count) {
  return Array.from({ length: count }, () => '?').join(',')
}

function cmpText(a, b) {
  const left = String(a).toLowerCase()
  const right = String(b).toLowerCase()
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

export function createCore({ ctx, config = {} } = {}) {
  const cfg = config && typeof config === 'object' ? config : {}
  const logger = createLogger(ctx)
  const limits = resolveLimits(cfg)
  const dataDir = resolveDataDir(cfg)
  const purgeTicketTtlMs = resolvePurgeTicketTtl(cfg)
  const clock = makeClock(cfg.now)
  const now = () => clock()
  const nowIso = () => isoAt(now())

  let version = '0.1.0'
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    if (typeof pkg.version === 'string' && pkg.version.length > 0) version = pkg.version
  } catch {
    /* fall back to the hard-coded version */
  }

  const dirs = {
    root: dataDir,
    db: path.join(dataDir, 'db'),
    objects: path.join(dataDir, 'objects'),
    derived: path.join(dataDir, 'derived'),
    tmp: path.join(dataDir, 'tmp'),
    backups: path.join(dataDir, 'backups'),
  }
  const dbPath = path.join(dirs.db, 'knowledge.sqlite')

  // --- filesystem bootstrap (0700 directories, sweep tmp) -----------------
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const dir of Object.values(dirs)) {
    try {
      fs.chmodSync(dir, 0o700)
    } catch {
      /* best effort on filesystems without chmod */
    }
  }
  for (const entry of fs.readdirSync(dirs.tmp, { withFileTypes: true })) {
    try {
      fs.rmSync(path.join(dirs.tmp, entry.name), { recursive: true, force: true })
    } catch (error) {
      logger.warn('清理临时目录失败', error?.code ?? 'error')
    }
  }

  // --- database ------------------------------------------------------------
  let db
  try {
    db = openDatabase(dbPath, { nowMs: now })
  } catch (error) {
    throw new Error(`无法打开知识库数据库：${error?.message ?? error}`, { cause: error })
  }
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    try {
      if (fs.existsSync(file)) fs.chmodSync(file, 0o600)
    } catch {
      /* best effort */
    }
  }

  function rows(sql, ...params) {
    return db.prepare(sql).all(...params).map((row) => ({ ...row }))
  }
  function getRow(sql, ...params) {
    const found = db.prepare(sql).get(...params)
    return found === undefined ? undefined : { ...found }
  }
  function run(sql, ...params) {
    return db.prepare(sql).run(...params)
  }
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* ignore rollback errors */
      }
      throw error
    }
  }

  // --- queue / ticket state -------------------------------------------------
  let queue = []
  let queued = new Set()
  let running = false
  let loopPromise = null
  let idleWaiters = []
  let stopped = false
  let stopPromise = null
  const tickets = new Map()

  // --- audit / revision helpers --------------------------------------------
  function audit(action, { actor = 'owner', entityType = 'document', entityId = null, detail = null, at = nowIso() } = {}) {
    run(
      'INSERT INTO audit_log (at, actor, action, entity_type, entity_id, detail_json) VALUES (?, ?, ?, ?, ?, ?)',
      at,
      actor,
      action,
      entityType,
      entityId,
      detail === null || detail === undefined ? null : JSON.stringify(detail),
    )
  }
  function addRevision(documentId, revision, action, changedFields, snapshot, at = nowIso(), actor = 'owner') {
    run(
      `INSERT INTO document_revisions (id, document_id, revision, action, changed_fields_json, snapshot_json, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      randomUUID(),
      documentId,
      revision,
      action,
      JSON.stringify(changedFields),
      JSON.stringify(snapshot),
      actor,
      at,
    )
  }

  // --- document rows / summaries -------------------------------------------
  const getDocRow = (id) => getRow('SELECT * FROM documents WHERE id = ?', id)
  const getDocRowBySha = (sha256) => getRow('SELECT * FROM documents WHERE sha256 = ?', sha256)
  const getFolderRow = (id) => getRow('SELECT * FROM folders WHERE id = ?', id)
  const getCategoryRow = (id) => getRow('SELECT * FROM categories WHERE id = ?', id)
  const getTagRow = (id) => getRow('SELECT * FROM tags WHERE id = ?', id)
  const getFileRow = (id) => getRow('SELECT * FROM files WHERE id = ?', id)

  function emptyAssoc() {
    return { categories: [], tags: [], keywords: [] }
  }

  function loadAssociations(ids) {
    const unique = [...new Set(ids)]
    const map = new Map()
    for (const id of unique) map.set(id, emptyAssoc())
    for (const part of chunkArray(unique, 300)) {
      const ph = placeholders(part.length)
      for (const r of rows(
        `SELECT dc.document_id, c.id, c.name FROM doc_categories dc
         JOIN categories c ON c.id = dc.category_id
         WHERE dc.document_id IN (${ph}) ORDER BY dc.document_id ASC, dc.ord ASC, c.name ASC, c.id ASC`,
        ...part,
      )) {
        map.get(r.document_id)?.categories.push({ id: r.id, name: r.name })
      }
      for (const r of rows(
        `SELECT dt.document_id, t.name FROM doc_tags dt
         JOIN tags t ON t.id = dt.tag_id
         WHERE dt.document_id IN (${ph}) ORDER BY dt.document_id ASC, dt.ord ASC, t.name ASC, t.id ASC`,
        ...part,
      )) {
        map.get(r.document_id)?.tags.push(r.name)
      }
      for (const r of rows(
        `SELECT document_id, keyword FROM document_keywords
         WHERE document_id IN (${ph}) ORDER BY document_id ASC, rowid ASC`,
        ...part,
      )) {
        map.get(r.document_id)?.keywords.push(r.keyword)
      }
    }
    return map
  }

  function loadFolderNames() {
    return new Map(rows('SELECT id, name FROM folders').map((r) => [r.id, r.name]))
  }

  function summaryFor(row, assoc, folderNames) {
    const a = assoc ?? emptyAssoc()
    const folderId = row.folder_id ?? null
    return {
      id: row.id,
      title: row.title,
      originalName: row.original_name,
      ext: row.ext,
      mime: row.mime,
      sizeBytes: Number(row.size_bytes),
      sha256: row.sha256,
      folderId,
      folderName: folderId !== null ? (folderNames?.get(folderId) ?? null) : null,
      sourceKind: row.source_kind,
      sourceLabel: row.source_label,
      sourceNote: row.source_note,
      fileCreatedAt: row.file_created_at ?? null,
      importedAt: row.imported_at,
      updatedAt: row.updated_at,
      trashedAt: row.trashed_at ?? null,
      revision: Number(row.revision),
      contentStatus: row.content_status,
      contentError: row.content_error ?? null,
      categories: a.categories.map((c) => ({ id: c.id, name: c.name })),
      tags: [...a.tags],
      keywords: [...a.keywords],
    }
  }

  function getSummaryById(id) {
    const row = getDocRow(id)
    if (!row) return undefined
    const assoc = loadAssociations([id]).get(id)
    return summaryFor(row, assoc, loadFolderNames())
  }

  function summariesForRows(list) {
    if (list.length === 0) return []
    const assocMap = loadAssociations(list.map((r) => r.id))
    const folderNames = loadFolderNames()
    return list.map((r) => summaryFor(r, assocMap.get(r.id), folderNames))
  }

  // --- derived text helpers --------------------------------------------------
  function derivedTextPath(docId) {
    if (typeof docId !== 'string' || docId.length === 0) return null
    const p = path.join(dirs.derived, docId, 'text.txt')
    return isInside(dirs.derived, p) ? p : null
  }

  function readDerivedText(docId, maxBytes = 0) {
    const p = derivedTextPath(docId)
    if (p === null) return null
    try {
      if (maxBytes > 0) {
        const fd = fs.openSync(p, 'r')
        try {
          const buf = Buffer.allocUnsafe(maxBytes)
          const n = fs.readSync(fd, buf, 0, maxBytes, 0)
          return new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, n))
        } finally {
          fs.closeSync(fd)
        }
      }
      return fs.readFileSync(p, 'utf8')
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null
      throw error
    }
  }

  function getDetail(id) {
    const row = getDocRow(id)
    if (!row) fail('not_found', '文档不存在')
    const document = summaryFor(row, loadAssociations([id]).get(id), loadFolderNames())
    let excerpt = ''
    if (row.content_status !== 'empty') {
      try {
        const head = readDerivedText(id, 8192)
        if (head !== null) excerpt = excerptOf(head, 1500)
      } catch {
        excerpt = ''
      }
    }
    const versions = rows(
      'SELECT id, version_no, size_bytes, sha256, created_at, note FROM files WHERE document_id = ? ORDER BY version_no ASC, created_at ASC, id ASC',
      id,
    ).map((r) => ({
      id: r.id,
      versionNo: Number(r.version_no),
      sizeBytes: Number(r.size_bytes),
      sha256: r.sha256,
      createdAt: r.created_at,
      note: r.note,
    }))
    const revisions = rows(
      'SELECT revision, actor, action, created_at, changed_fields_json FROM document_revisions WHERE document_id = ? ORDER BY revision DESC',
      id,
    ).map((r) => ({
      revision: Number(r.revision),
      actor: r.actor,
      action: r.action,
      createdAt: r.created_at,
      changedFields: parseJson(r.changed_fields_json, []),
    }))
    const auditRows = rows(
      "SELECT at, actor, action, detail_json FROM audit_log WHERE entity_type = 'document' AND entity_id = ? ORDER BY at DESC, id DESC",
      id,
    ).map((r) => ({
      at: r.at,
      actor: r.actor,
      action: r.action,
      detail: parseJson(r.detail_json, null),
    }))
    return {
      document,
      excerpt,
      downloadUrl: `api/pkh/file?id=${encodeURIComponent(id)}`,
      versions,
      revisions,
      audit: auditRows,
    }
  }

  // --- tree helpers ---------------------------------------------------------
  function bySortThenName(a, b) {
    const sortDiff = Number(a.sort ?? 0) - Number(b.sort ?? 0)
    if (sortDiff !== 0) return sortDiff
    const nameDiff = cmpText(a.name, b.name)
    if (nameDiff !== 0) return nameDiff
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  }

  function treeOrder(items) {
    const children = new Map()
    for (const item of items) {
      const key = item.parent_id ?? null
      if (!children.has(key)) children.set(key, [])
      children.get(key).push(item)
    }
    for (const list of children.values()) list.sort(bySortThenName)
    const out = []
    const seen = new Set()
    const walk = (parentId) => {
      for (const item of children.get(parentId) ?? []) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        out.push(item)
        walk(item.id)
      }
    }
    walk(null)
    for (const item of items) {
      if (!seen.has(item.id)) {
        seen.add(item.id)
        out.push(item)
      }
    }
    return out
  }

  function subtreeIds(items, rootId) {
    const children = new Map()
    for (const item of items) {
      const key = item.parent_id ?? null
      if (!children.has(key)) children.set(key, [])
      children.get(key).push(item)
    }
    const out = []
    const seen = new Set()
    const stack = [rootId]
    while (stack.length > 0) {
      const current = stack.pop()
      if (seen.has(current)) continue
      seen.add(current)
      out.push(current)
      for (const child of children.get(current) ?? []) stack.push(child.id)
    }
    return out
  }

  function depthOf(items, id) {
    const byId = new Map(items.map((item) => [item.id, item]))
    let depth = 0
    let current = id
    const seen = new Set()
    while (typeof current === 'string' && current.length > 0 && !seen.has(current)) {
      seen.add(current)
      const item = byId.get(current)
      if (!item) break
      depth++
      current = item.parent_id ?? null
    }
    return depth
  }

  function heightOf(items, id) {
    const children = new Map()
    for (const item of items) {
      const key = item.parent_id ?? null
      if (!children.has(key)) children.set(key, [])
      children.get(key).push(item.id)
    }
    let max = 0
    const stack = [{ id, level: 1 }]
    const seen = new Set()
    while (stack.length > 0) {
      const { id: current, level } = stack.pop()
      if (seen.has(current)) continue
      seen.add(current)
      if (level > max) max = level
      for (const child of children.get(current) ?? []) stack.push({ id: child, level: level + 1 })
    }
    return max
  }

  function nextSort(items, parentId) {
    let max = -1
    for (const item of items) {
      if ((item.parent_id ?? null) === parentId) max = Math.max(max, Number(item.sort ?? 0))
    }
    return max + 1
  }

  // --- folders ---------------------------------------------------------------
  function folderCounts() {
    const counts = new Map()
    for (const r of rows('SELECT folder_id, COUNT(*) AS c FROM documents WHERE trashed_at IS NULL AND folder_id IS NOT NULL GROUP BY folder_id')) {
      counts.set(r.folder_id, Number(r.c))
    }
    return counts
  }
  function folderShape(row, counts = folderCounts()) {
    return {
      id: row.id,
      name: row.name,
      parentId: row.parent_id ?? null,
      sort: Number(row.sort),
      count: counts.get(row.id) ?? 0,
    }
  }
  function getFolderShape(id) {
    const row = getFolderRow(id)
    if (!row) return undefined
    return folderShape(row)
  }
  function listFolders() {
    const items = rows('SELECT * FROM folders')
    const counts = folderCounts()
    return treeOrder(items).map((row) => folderShape(row, counts))
  }
  function createFolder(payload) {
    const name = validateName(payload.name, { label: '文件夹名称', max: 80 })
    let parentId = null
    if (payload.parentId !== undefined && payload.parentId !== null) {
      parentId = requireId(payload.parentId, '上级文件夹')
      if (!getFolderRow(parentId)) fail('invalid_parent', '上级文件夹不存在')
    }
    const items = rows('SELECT * FROM folders')
    const depth = parentId === null ? 1 : depthOf(items, parentId) + 1
    if (depth > MAX_FOLDER_DEPTH) fail('max_depth', `文件夹层级不能超过 ${MAX_FOLDER_DEPTH} 层`)
    const norm = nameNorm(name)
    if (items.some((item) => (item.parent_id ?? null) === parentId && nameNorm(item.name) === norm)) {
      fail('duplicate_name', '同级目录下已存在同名文件夹')
    }
    const id = randomUUID()
    const at = nowIso()
    const sort = nextSort(items, parentId)
    tx(() => {
      run('INSERT INTO folders (id, name, parent_id, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, name, parentId, sort, at, at)
      audit('folder.create', { entityType: 'folder', entityId: id, detail: { name, parentId }, at })
    })
    return { folder: getFolderShape(id) }
  }
  function updateFolder(payload) {
    const id = requireId(payload.id, '文件夹 ID')
    const existing = getFolderRow(id)
    if (!existing) fail('not_found', '文件夹不存在')
    const nameProvided = payload.name !== undefined
    const parentProvided = payload.parentId !== undefined
    if (!nameProvided && !parentProvided) fail('nothing_to_update', '没有需要修改的内容')
    const name = nameProvided ? validateName(payload.name, { label: '文件夹名称', max: 80 }) : existing.name
    let parentId = existing.parent_id ?? null
    const items = rows('SELECT * FROM folders')
    if (parentProvided) {
      if (payload.parentId === null) parentId = null
      else {
        parentId = requireId(payload.parentId, '上级文件夹')
        if (parentId === id) fail('cycle', '不能将文件夹移动到自身之下')
        if (!getFolderRow(parentId)) fail('invalid_parent', '上级文件夹不存在')
        if (subtreeIds(items, id).includes(parentId)) fail('cycle', '不能将文件夹移动到其子文件夹之下')
        const depth = depthOf(items, parentId) + 1
        const height = heightOf(items, id)
        if (depth + height - 1 > MAX_FOLDER_DEPTH) fail('max_depth', `文件夹层级不能超过 ${MAX_FOLDER_DEPTH} 层`)
      }
    }
    const norm = nameNorm(name)
    if (items.some((item) => item.id !== id && (item.parent_id ?? null) === parentId && nameNorm(item.name) === norm)) {
      fail('duplicate_name', '同级目录下已存在同名文件夹')
    }
    const oldParent = existing.parent_id ?? null
    const moved = parentProvided && parentId !== oldParent
    const sort = moved ? nextSort(items, parentId) : Number(existing.sort)
    const at = nowIso()
    const changedFields = [...(nameProvided ? ['name'] : []), ...(parentProvided ? ['parentId'] : [])]
    tx(() => {
      run('UPDATE folders SET name = ?, parent_id = ?, sort = ?, updated_at = ? WHERE id = ?', name, parentId, sort, at, id)
      audit('folder.update', { entityType: 'folder', entityId: id, detail: { changedFields }, at })
    })
    return { folder: getFolderShape(id) }
  }
  function deleteFolder(payload) {
    const id = requireId(payload.id, '文件夹 ID')
    const existing = getFolderRow(id)
    if (!existing) fail('not_found', '文件夹不存在')
    const childCount = Number(getRow('SELECT COUNT(*) AS c FROM folders WHERE parent_id = ?', id).c)
    const docCount = Number(getRow('SELECT COUNT(*) AS c FROM documents WHERE folder_id = ?', id).c)
    if (childCount > 0 || docCount > 0) fail('folder_not_empty', '文件夹中还有子文件夹或资料，无法删除')
    tx(() => {
      run('DELETE FROM folders WHERE id = ?', id)
      audit('folder.delete', { entityType: 'folder', entityId: id, detail: { name: existing.name, parentId: existing.parent_id ?? null } })
    })
    return { deleted: true }
  }

  // --- categories ------------------------------------------------------------
  function categoryShapes() {
    const items = rows('SELECT * FROM categories')
    const activePairs = rows(
      `SELECT dc.category_id, dc.document_id FROM doc_categories dc
       JOIN documents d ON d.id = dc.document_id WHERE d.trashed_at IS NULL`,
    )
    const docsByCategory = new Map()
    for (const pair of activePairs) {
      if (!docsByCategory.has(pair.category_id)) docsByCategory.set(pair.category_id, new Set())
      docsByCategory.get(pair.category_id).add(pair.document_id)
    }
    return treeOrder(items).map((row) => {
      const descendants = subtreeIds(items, row.id)
      const direct = docsByCategory.get(row.id) ?? new Set()
      const total = new Set()
      for (const categoryId of descendants) {
        for (const docId of docsByCategory.get(categoryId) ?? []) total.add(docId)
      }
      return {
        id: row.id,
        name: row.name,
        parentId: row.parent_id ?? null,
        sort: Number(row.sort),
        preset: Number(row.preset) === 1 ? 1 : 0,
        count: direct.size,
        totalCount: total.size,
      }
    })
  }
  function getCategoryShape(id) {
    return categoryShapes().find((c) => c.id === id)
  }
  function listCategories() {
    return categoryShapes()
  }
  function createCategory(payload) {
    const name = validateName(payload.name, { label: '分类名称', max: 80 })
    let parentId = null
    if (payload.parentId !== undefined && payload.parentId !== null) {
      parentId = requireId(payload.parentId, '上级分类')
      if (!getCategoryRow(parentId)) fail('invalid_parent', '上级分类不存在')
    }
    const items = rows('SELECT * FROM categories')
    const depth = parentId === null ? 1 : depthOf(items, parentId) + 1
    if (depth > MAX_CATEGORY_DEPTH) fail('max_depth', `分类层级不能超过 ${MAX_CATEGORY_DEPTH} 层`)
    const norm = nameNorm(name)
    if (items.some((item) => (item.parent_id ?? null) === parentId && nameNorm(item.name) === norm)) {
      fail('duplicate_name', '同级分类下已存在同名分类')
    }
    const id = randomUUID()
    const at = nowIso()
    const sort = nextSort(items, parentId)
    tx(() => {
      run('INSERT INTO categories (id, name, parent_id, sort, preset, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)', id, name, parentId, sort, at, at)
      audit('category.create', { entityType: 'category', entityId: id, detail: { name, parentId }, at })
    })
    return { category: getCategoryShape(id) }
  }
  function updateCategory(payload) {
    const id = requireId(payload.id, '分类 ID')
    const existing = getCategoryRow(id)
    if (!existing) fail('not_found', '分类不存在')
    const nameProvided = payload.name !== undefined
    const parentProvided = payload.parentId !== undefined
    if (!nameProvided && !parentProvided) fail('nothing_to_update', '没有需要修改的内容')
    const name = nameProvided ? validateName(payload.name, { label: '分类名称', max: 80 }) : existing.name
    let parentId = existing.parent_id ?? null
    const items = rows('SELECT * FROM categories')
    if (parentProvided) {
      if (payload.parentId === null) parentId = null
      else {
        parentId = requireId(payload.parentId, '上级分类')
        if (parentId === id) fail('cycle', '不能将分类移动到自身之下')
        if (!getCategoryRow(parentId)) fail('invalid_parent', '上级分类不存在')
        if (subtreeIds(items, id).includes(parentId)) fail('cycle', '不能将分类移动到其子分类之下')
        const depth = depthOf(items, parentId) + 1
        const height = heightOf(items, id)
        if (depth + height - 1 > MAX_CATEGORY_DEPTH) fail('max_depth', `分类层级不能超过 ${MAX_CATEGORY_DEPTH} 层`)
      }
    }
    const norm = nameNorm(name)
    if (items.some((item) => item.id !== id && (item.parent_id ?? null) === parentId && nameNorm(item.name) === norm)) {
      fail('duplicate_name', '同级分类下已存在同名分类')
    }
    const oldParent = existing.parent_id ?? null
    const moved = parentProvided && parentId !== oldParent
    const sort = moved ? nextSort(items, parentId) : Number(existing.sort)
    const at = nowIso()
    const changedFields = [...(nameProvided ? ['name'] : []), ...(parentProvided ? ['parentId'] : [])]
    tx(() => {
      run('UPDATE categories SET name = ?, parent_id = ?, sort = ?, updated_at = ? WHERE id = ?', name, parentId, sort, at, id)
      audit('category.update', { entityType: 'category', entityId: id, detail: { changedFields }, at })
    })
    return { category: getCategoryShape(id) }
  }
  function deleteCategory(payload) {
    const id = requireId(payload.id, '分类 ID')
    const existing = getCategoryRow(id)
    if (!existing) fail('not_found', '分类不存在')
    const childCount = Number(getRow('SELECT COUNT(*) AS c FROM categories WHERE parent_id = ?', id).c)
    const docCount = Number(getRow('SELECT COUNT(*) AS c FROM doc_categories WHERE category_id = ?', id).c)
    if (childCount > 0 || docCount > 0) fail('category_not_empty', '分类下还有子分类或被资料使用，无法删除')
    tx(() => {
      run('DELETE FROM categories WHERE id = ?', id)
      audit('category.delete', { entityType: 'category', entityId: id, detail: { name: existing.name, preset: Number(existing.preset) === 1 } })
    })
    return { deleted: true }
  }

  // --- tags ------------------------------------------------------------------
  function tagCount(tagId) {
    return Number(getRow('SELECT COUNT(*) AS c FROM doc_tags dt JOIN documents d ON d.id = dt.document_id WHERE dt.tag_id = ? AND d.trashed_at IS NULL', tagId).c)
  }
  function tagShape(row) {
    return { id: row.id, name: row.name, count: tagCount(row.id) }
  }
  function listTags() {
    return rows(
      `SELECT t.id, t.name,
         (SELECT COUNT(*) FROM doc_tags dt JOIN documents d ON d.id = dt.document_id
          WHERE dt.tag_id = t.id AND d.trashed_at IS NULL) AS c
       FROM tags t ORDER BY t.name_norm ASC, t.name ASC, t.id ASC`,
    ).map((r) => ({ id: r.id, name: r.name, count: Number(r.c) }))
  }
  function createTag(payload) {
    const name = validateName(payload.name, { label: '标签名称', max: 40 })
    const norm = nameNorm(name)
    if (getRow('SELECT id FROM tags WHERE name_norm = ?', norm)) fail('duplicate_name', '已存在同名标签')
    const id = randomUUID()
    const at = nowIso()
    tx(() => {
      run('INSERT INTO tags (id, name, name_norm, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, name, norm, at, at)
      audit('tag.create', { entityType: 'tag', entityId: id, detail: { name }, at })
    })
    return { tag: { id, name, count: 0 } }
  }
  function renameTag(payload) {
    const id = requireId(payload.id, '标签 ID')
    const existing = getTagRow(id)
    if (!existing) fail('not_found', '标签不存在')
    const name = validateName(payload.name, { label: '标签名称', max: 40 })
    const norm = nameNorm(name)
    const conflict = getRow('SELECT id FROM tags WHERE name_norm = ? AND id <> ?', norm, id)
    if (conflict) fail('duplicate_name', '已存在同名标签')
    const at = nowIso()
    tx(() => {
      run('UPDATE tags SET name = ?, name_norm = ?, updated_at = ? WHERE id = ?', name, norm, at, id)
      audit('tag.rename', { entityType: 'tag', entityId: id, detail: { from: existing.name, to: name }, at })
    })
    return { tag: tagShape({ id, name }) }
  }
  function deleteTag(payload) {
    const id = requireId(payload.id, '标签 ID')
    const existing = getTagRow(id)
    if (!existing) fail('not_found', '标签不存在')
    tx(() => {
      run('DELETE FROM doc_tags WHERE tag_id = ?', id)
      run('DELETE FROM tags WHERE id = ?', id)
      audit('tag.delete', { entityType: 'tag', entityId: id, detail: { name: existing.name } })
    })
    return { deleted: true }
  }

  // --- import commit / rejection recording -----------------------------------
  function cleanupTmp(tmpPath) {
    if (typeof tmpPath !== 'string') return
    if (!isInside(dirs.tmp, tmpPath)) return
    try {
      fs.unlinkSync(tmpPath)
    } catch {
      /* already gone */
    }
  }

  function recordDuplicateImport(existingRow, meta = {}) {
    const at = nowIso()
    tx(() => {
      run(
        `INSERT INTO imports (id, document_id, original_name, size_bytes, sha256, source_kind, source_label, source_note, folder_id, file_created_at, result, error_code, created_at)
         VALUES (?, ?, ?, ?, ?, 'import', '', '', ?, ?, 'duplicate', NULL, ?)`,
        randomUUID(),
        existingRow.id,
        meta.name ?? existingRow.original_name,
        meta.sizeBytes ?? null,
        meta.sha256 ?? existingRow.sha256,
        meta.folderId ?? null,
        meta.fileCreatedAt ?? null,
        at,
      )
      audit('document.duplicate_import', {
        entityType: 'document',
        entityId: existingRow.id,
        detail: { originalName: meta.name ?? existingRow.original_name, sha256: meta.sha256 ?? existingRow.sha256, trashed: Boolean(existingRow.trashed_at) },
        at,
      })
    })
  }

  function recordRejectedImport(info = {}) {
    // Rejected uploads are recorded as an audit event only; they never become
    // documents or `imports` history rows. The audit detail carries metadata
    // (name/code) and never any request body bytes.
    try {
      const rawName = typeof info.name === 'string' ? toWellFormed(info.name) : ''
      const name = rawName.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255)
      const at = nowIso()
      const code = typeof info.code === 'string' ? info.code : 'internal_error'
      audit('import.rejected', { entityType: 'import', entityId: null, detail: { originalName: name, code }, at })
    } catch (error) {
      logger.error('记录被拒绝的导入失败', error?.code ?? error?.message ?? 'error')
    }
  }

  /**
   * Commit an already-streamed, validated upload. The caller owns tmpPath and
   * the raw object is moved (never overwritten) content-addressed by sha256.
   * @returns {{status: 'imported'|'duplicate', document: object}}
   */
  function commitImport({ tmpPath, sha256, sizeBytes, name, ext, folderId = null, fileCreatedAt = null }) {
    const existing = getDocRowBySha(sha256)
    if (existing) {
      cleanupTmp(tmpPath)
      recordDuplicateImport(existing, { name, sizeBytes, sha256, folderId, fileCreatedAt })
      return { status: 'duplicate', document: getSummaryById(existing.id) }
    }
    const objectDir = path.join(dirs.objects, sha256.slice(0, 2))
    const objectPath = path.join(objectDir, sha256)
    if (!isInside(dirs.objects, objectPath)) throw new Error('object path escapes data root')
    let createdObject = false
    try {
      if (fs.existsSync(objectPath)) {
        cleanupTmp(tmpPath)
      } else {
        fs.mkdirSync(objectDir, { recursive: true, mode: 0o700 })
        try {
          fs.chmodSync(objectDir, 0o700)
        } catch {
          /* best effort */
        }
        fs.renameSync(tmpPath, objectPath)
        try {
          fs.chmodSync(objectPath, 0o600)
        } catch {
          /* best effort */
        }
        createdObject = true
      }
    } catch (error) {
      cleanupTmp(tmpPath)
      throw error
    }
    const id = randomUUID()
    const fileId = randomUUID()
    const at = nowIso()
    const isText = TEXT_EXTS.has(ext)
    const title = truncateCp(titleFromName(name), 300) || name
    const status = isText ? 'pending' : 'deferred'
    try {
      let duplicateRow = null
      let summary = null
      tx(() => {
        const dup = getDocRowBySha(sha256)
        if (dup) {
          duplicateRow = dup
          return
        }
        run(
          `INSERT INTO documents (id, title, original_name, ext, mime, size_bytes, sha256, folder_id, source_kind, source_label, source_note,
             file_created_at, imported_at, updated_at, trashed_at, revision, content_status, content_error, current_file_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'import', '', '', ?, ?, ?, NULL, 1, ?, NULL, ?)`,
          id,
          title,
          name,
          ext,
          EXT_MIME[ext],
          sizeBytes,
          sha256,
          folderId,
          fileCreatedAt,
          at,
          at,
          status,
          fileId,
        )
        run(
          'INSERT INTO files (id, document_id, version_no, blob_path, size_bytes, sha256, created_at, note) VALUES (?, ?, 1, ?, ?, ?, ?, ?)',
          fileId,
          id,
          `objects/${sha256.slice(0, 2)}/${sha256}`,
          sizeBytes,
          sha256,
          at,
          '',
        )
        run(
          `INSERT INTO imports (id, document_id, original_name, size_bytes, sha256, source_kind, source_label, source_note, folder_id, file_created_at, result, error_code, created_at)
           VALUES (?, ?, ?, ?, ?, 'import', '', '', ?, ?, 'imported', NULL, ?)`,
          randomUUID(),
          id,
          name,
          sizeBytes,
          sha256,
          folderId,
          fileCreatedAt,
          at,
        )
        summary = getSummaryById(id)
        addRevision(id, 1, 'import', ['import'], summary, at)
        audit('document.import', {
          entityId: id,
          detail: { originalName: name, ext, sizeBytes, sha256, folderId },
          at,
        })
      })
      if (duplicateRow) {
        recordDuplicateImport(duplicateRow, { name, sizeBytes, sha256, folderId, fileCreatedAt })
        return { status: 'duplicate', document: getSummaryById(duplicateRow.id) }
      }
      // Extraction is queued after the commit so the HTTP response is never
      // blocked by body extraction; the queue runs on a later macrotask.
      if (isText) enqueueExtract(id)
      return { status: 'imported', document: summary }
    } catch (error) {
      cleanupTmp(tmpPath)
      if (createdObject) {
        try {
          const refs = Number(getRow('SELECT COUNT(*) AS c FROM files WHERE sha256 = ?', sha256).c)
          if (refs === 0 && isInside(dirs.objects, objectPath)) fs.rmSync(objectPath, { force: true })
        } catch {
          /* best effort orphan cleanup */
        }
      }
      throw error
    }
  }

  // --- extraction queue ------------------------------------------------------
  function notifyIdle() {
    if (running || queue.length > 0) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const resolve of waiters) resolve()
  }

  function markExtractFailed(docId, error) {
    const code = error && typeof error.code === 'string' && /^[A-Za-z0-9_]+$/.test(error.code) ? error.code : 'extract_failed'
    try {
      const at = nowIso()
      tx(() => {
        run('DELETE FROM search_chunks WHERE doc_id = ?', docId)
        run("UPDATE documents SET content_status = 'failed', content_error = ? WHERE id = ?", '正文提取失败', docId)
        audit('content.failed', { actor: 'system', entityId: docId, detail: { code }, at })
      })
    } catch (inner) {
      logger.error('记录正文提取失败状态时出错', inner?.code ?? inner?.message ?? 'error')
    }
  }

  function extractOne(docId) {
    const doc = getDocRow(docId)
    if (!doc) return
    if (!TEXT_EXTS.has(doc.ext)) return
    // A trashed document keeps its content status and FTS rows untouched. A
    // pending text doc therefore waits in the trash and is enqueued again by
    // documents.restore.
    if (doc.trashed_at) return
    if (doc.content_status !== 'pending') return
    const claimed = run("UPDATE documents SET content_status = 'processing', content_error = NULL WHERE id = ? AND content_status = 'pending'", docId)
    if (Number(claimed.changes) === 0) return
    try {
      const file = doc.current_file_id ? getFileRow(doc.current_file_id) : undefined
      if (!file || file.document_id !== docId) {
        throw Object.assign(new Error('raw file is missing'), { code: 'ENOENT' })
      }
      const rawPath = path.resolve(dataDir, file.blob_path)
      if (!isInside(dirs.objects, rawPath)) throw Object.assign(new Error('raw path escapes objects'), { code: 'EBADPATH' })
      const buffer = fs.readFileSync(rawPath)
      const digest = createHash('sha256').update(buffer).digest('hex')
      if (digest !== doc.sha256) throw Object.assign(new Error('raw object hash mismatch'), { code: 'EHASH' })
      const extracted = extractText(doc.ext, buffer)
      if (!extracted) throw Object.assign(new Error('unsupported text format'), { code: 'EFORMAT' })
      const { text: rawText, encoding } = extracted
      // Text with no content (empty or whitespace-only) is stored as an empty
      // derived text so its status/excerpt stay clean; raw bytes are untouched.
      const empty = rawText.trim().length === 0
      const text = empty ? '' : rawText
      const chunks = chunkText(text)
      const status = empty ? 'empty' : 'ready'
      const derivedDir = path.join(dirs.derived, docId)
      if (!isInside(dirs.derived, derivedDir)) throw Object.assign(new Error('derived path escapes'), { code: 'EBADPATH' })
      fs.mkdirSync(derivedDir, { recursive: true, mode: 0o700 })
      try {
        fs.chmodSync(derivedDir, 0o700)
      } catch {
        /* best effort */
      }
      const finalPath = path.join(derivedDir, 'text.txt')
      const tempPath = path.join(derivedDir, `.text-${randomUUID()}.part`)
      fs.writeFileSync(tempPath, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      try {
        fs.chmodSync(tempPath, 0o600)
      } catch {
        /* best effort */
      }
      fs.renameSync(tempPath, finalPath)
      const at = nowIso()
      tx(() => {
        run('DELETE FROM search_chunks WHERE doc_id = ?', docId)
        const insert = db.prepare('INSERT INTO search_chunks (doc_id, chunk_no, line_start, line_end, text) VALUES (?, ?, ?, ?, ?)')
        for (const chunk of chunks) insert.run(docId, chunk.chunkNo, chunk.lineStart, chunk.lineEnd, chunk.text)
        run('UPDATE documents SET content_status = ?, content_error = NULL WHERE id = ?', status, docId)
        audit('content.indexed', {
          actor: 'system',
          entityId: docId,
          detail: { encoding, chunks: chunks.length, chars: text.length, status },
          at,
        })
      })
    } catch (error) {
      logger.warn('正文提取失败', docId, error?.code ?? error?.message ?? 'error')
      markExtractFailed(docId, error)
    }
  }

  async function runQueue() {
    try {
      while (!stopped && queue.length > 0) {
        const docId = queue.shift()
        queued.delete(docId)
        try {
          extractOne(docId)
        } catch (error) {
          logger.error('正文提取任务异常', error?.code ?? error?.message ?? 'error')
          markExtractFailed(docId, error)
        }
        await new Promise((resolve) => setImmediate(resolve))
      }
    } finally {
      running = false
      if (!stopped && queue.length > 0) scheduleQueue()
      else notifyIdle()
    }
  }

  function scheduleQueue() {
    if (running || stopped || queue.length === 0) return
    running = true
    setImmediate(() => {
      runQueue().catch((error) => {
        logger.error('提取队列异常', error?.code ?? error?.message ?? 'error')
        running = false
        notifyIdle()
      })
    })
  }

  function enqueueExtract(docId) {
    if (stopped || typeof docId !== 'string') return
    if (queued.has(docId)) return
    queued.add(docId)
    queue.push(docId)
    scheduleQueue()
  }

  function whenIdle() {
    if (stopped || (!running && queue.length === 0)) return Promise.resolve()
    return new Promise((resolve) => idleWaiters.push(resolve))
  }

  // --- import / download support ---------------------------------------------
  function resolveDownload(id) {
    const doc = getDocRow(id)
    if (!doc) return null
    if (!doc.current_file_id) return null
    const file = getFileRow(doc.current_file_id)
    if (!file) return null
    if (file.document_id !== doc.id) return null
    if (file.sha256 !== doc.sha256) return null
    if (Number(file.size_bytes) !== Number(doc.size_bytes)) return null
    const resolved = path.resolve(dataDir, file.blob_path)
    if (!isInside(dirs.objects, resolved)) return null
    const relative = path.relative(dirs.objects, resolved)
    const parts = relative.split(path.sep)
    if (parts.length !== 2 || parts[0] !== doc.sha256.slice(0, 2) || parts[1] !== doc.sha256) return null
    let stat
    try {
      stat = fs.statSync(resolved)
    } catch {
      return null
    }
    if (!stat.isFile()) return null
    if (stat.size !== Number(file.size_bytes)) return null
    return { doc, file, objectPath: resolved, sizeBytes: Number(file.size_bytes) }
  }

  // --- document updates --------------------------------------------------------
  function updateDocument(payload) {
    const id = requireId(payload.id, '文档 ID')
    const row = getDocRow(id)
    if (!row) fail('not_found', '文档不存在')
    if (row.trashed_at) fail('document_trashed', '文档在回收站中，无法修改')
    const expectedRevision = requireRevision(payload.expectedRevision)
    if (expectedRevision !== Number(row.revision)) {
      fail('revision_conflict', '文档已被修改，请刷新后重试', { currentRevision: Number(row.revision) })
    }
    if (!isPlainObject(payload.patch)) fail('bad_request', 'patch 必须是对象')
    const patch = payload.patch
    const provided = {
      title: hasOwn(patch, 'title') && patch.title !== undefined,
      folderId: hasOwn(patch, 'folderId') && patch.folderId !== undefined,
      categoryIds: hasOwn(patch, 'categoryIds') && patch.categoryIds !== undefined,
      tagNames: hasOwn(patch, 'tagNames') && patch.tagNames !== undefined,
      keywords: hasOwn(patch, 'keywords') && patch.keywords !== undefined,
      sourceNote: hasOwn(patch, 'sourceNote') && patch.sourceNote !== undefined,
    }
    if (!Object.values(provided).some(Boolean)) fail('nothing_to_update', '没有需要修改的内容')

    let title = row.title
    if (provided.title) title = validateName(patch.title, { label: '标题', max: 300 })
    let folderId = row.folder_id ?? null
    if (provided.folderId) {
      if (patch.folderId === null) folderId = null
      else {
        folderId = requireId(patch.folderId, '文件夹')
        if (!getFolderRow(folderId)) fail('not_found', '文件夹不存在')
      }
    }
    let categoryIds = null
    if (provided.categoryIds) {
      if (!Array.isArray(patch.categoryIds)) fail('bad_request', 'categoryIds 必须是数组')
      if (patch.categoryIds.length > MAX_CATEGORY_ASSIGN) fail('bad_request', `分类数量不能超过 ${MAX_CATEGORY_ASSIGN} 个`)
      const seen = new Set()
      categoryIds = []
      for (const value of patch.categoryIds) {
        if (typeof value !== 'string') fail('bad_request', 'categoryIds 只能包含字符串')
        const categoryId = requireId(value, '分类 ID')
        if (seen.has(categoryId)) continue
        seen.add(categoryId)
        if (!getCategoryRow(categoryId)) fail('not_found', '分类不存在')
        categoryIds.push(categoryId)
      }
    }
    let tagNames = null
    if (provided.tagNames) {
      if (!Array.isArray(patch.tagNames)) fail('bad_request', 'tagNames 必须是数组')
      if (patch.tagNames.length > MAX_TAGS) fail('bad_request', `标签数量不能超过 ${MAX_TAGS} 个`)
      const seen = new Set()
      tagNames = []
      for (const value of patch.tagNames) {
        const name = validateName(value, { label: '标签名称', max: 40 })
        const norm = nameNorm(name)
        if (seen.has(norm)) continue
        seen.add(norm)
        tagNames.push({ name, norm })
      }
    }
    let keywords = null
    if (provided.keywords) {
      if (!Array.isArray(patch.keywords)) fail('bad_request', 'keywords 必须是数组')
      if (patch.keywords.length > MAX_KEYWORDS) fail('bad_request', `关键词数量不能超过 ${MAX_KEYWORDS} 个`)
      const seen = new Set()
      keywords = []
      for (const value of patch.keywords) {
        if (typeof value !== 'string') fail('bad_request', 'keywords 只能包含字符串')
        const keyword = toWellFormed(value).trim()
        if (keyword.length === 0) fail('bad_request', '关键词不能为空')
        if (cpLength(keyword) > MAX_KEYWORD_LENGTH) fail('bad_request', `关键词不能超过 ${MAX_KEYWORD_LENGTH} 个字符`)
        const norm = keyword.toLowerCase()
        if (seen.has(norm)) continue
        seen.add(norm)
        keywords.push({ keyword, norm })
      }
    }
    let sourceNote = row.source_note
    if (provided.sourceNote) {
      if (typeof patch.sourceNote !== 'string') fail('bad_request', 'sourceNote 必须是字符串')
      sourceNote = toWellFormed(patch.sourceNote).trim()
      if (cpLength(sourceNote) > MAX_SOURCE_NOTE) fail('bad_request', `来源备注不能超过 ${MAX_SOURCE_NOTE} 个字符`)
    }

    const changedFields = []
    if (provided.title) changedFields.push('title')
    if (provided.folderId) changedFields.push('folderId')
    if (provided.categoryIds) changedFields.push('categories')
    if (provided.tagNames) changedFields.push('tags')
    if (provided.keywords) changedFields.push('keywords')
    if (provided.sourceNote) changedFields.push('sourceNote')

    const at = nowIso()
    const nextRevision = Number(row.revision) + 1
    tx(() => {
      const result = run(
        'UPDATE documents SET title = ?, folder_id = ?, source_note = ?, updated_at = ?, revision = ? WHERE id = ? AND revision = ?',
        title,
        folderId,
        sourceNote,
        at,
        nextRevision,
        id,
        Number(row.revision),
      )
      if (Number(result.changes) === 0) fail('revision_conflict', '文档已被修改，请刷新后重试', { currentRevision: Number(getDocRow(id)?.revision ?? row.revision) })
      if (provided.categoryIds) {
        run('DELETE FROM doc_categories WHERE document_id = ?', id)
        const insert = db.prepare(
          "INSERT INTO doc_categories (document_id, category_id, origin, confirmed, created_at, ord) VALUES (?, ?, 'user', 1, ?, ?)",
        )
        categoryIds.forEach((categoryId, index) => insert.run(id, categoryId, at, index))
      }
      if (provided.tagNames) {
        const insertTag = db.prepare('INSERT INTO tags (id, name, name_norm, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        const insertAssoc = db.prepare(
          "INSERT INTO doc_tags (document_id, tag_id, origin, confirmed, created_at, ord) VALUES (?, ?, 'user', 1, ?, ?)",
        )
        run('DELETE FROM doc_tags WHERE document_id = ?', id)
        tagNames.forEach(({ name, norm }, index) => {
          let tag = getRow('SELECT id, name FROM tags WHERE name_norm = ?', norm)
          if (!tag) {
            const tagId = randomUUID()
            insertTag.run(tagId, name, norm, at, at)
            audit('tag.create', { entityType: 'tag', entityId: tagId, detail: { name }, at })
            tag = { id: tagId, name }
          }
          insertAssoc.run(id, tag.id, at, index)
        })
      }
      if (provided.keywords) {
        run('DELETE FROM document_keywords WHERE document_id = ?', id)
        const insert = db.prepare(
          "INSERT INTO document_keywords (document_id, keyword, keyword_norm, origin, confirmed, created_at) VALUES (?, ?, ?, 'user', 1, ?)",
        )
        for (const { keyword, norm } of keywords) insert.run(id, keyword, norm, at)
      }
      const snapshot = getSummaryById(id)
      addRevision(id, nextRevision, 'update', changedFields, snapshot, at)
      audit('document.update', { entityId: id, detail: { changedFields }, at })
    })
    return getDetail(id)
  }

  function trashDocument(payload) {
    const id = requireId(payload.id, '文档 ID')
    const row = getDocRow(id)
    if (!row) fail('not_found', '文档不存在')
    if (row.trashed_at) fail('document_trashed', '文档已在回收站中')
    const expectedRevision = requireRevision(payload.expectedRevision)
    if (expectedRevision !== Number(row.revision)) {
      fail('revision_conflict', '文档已被修改，请刷新后重试', { currentRevision: Number(row.revision) })
    }
    const at = nowIso()
    const nextRevision = Number(row.revision) + 1
    tx(() => {
      run('UPDATE documents SET trashed_at = ?, updated_at = ?, revision = ? WHERE id = ?', at, at, nextRevision, id)
      const snapshot = getSummaryById(id)
      addRevision(id, nextRevision, 'trash', ['trash'], snapshot, at)
      audit('document.trash', { entityId: id, detail: {}, at })
    })
    return getDetail(id)
  }

  function restoreDocument(payload) {
    const id = requireId(payload.id, '文档 ID')
    const row = getDocRow(id)
    if (!row) fail('not_found', '文档不存在')
    if (!row.trashed_at) fail('document_not_trashed', '文档不在回收站中')
    const expectedRevision = requireRevision(payload.expectedRevision)
    if (expectedRevision !== Number(row.revision)) {
      fail('revision_conflict', '文档已被修改，请刷新后重试', { currentRevision: Number(row.revision) })
    }
    const at = nowIso()
    const nextRevision = Number(row.revision) + 1
    tx(() => {
      run('UPDATE documents SET trashed_at = NULL, updated_at = ?, revision = ? WHERE id = ?', at, nextRevision, id)
      const snapshot = getSummaryById(id)
      addRevision(id, nextRevision, 'restore', ['restore'], snapshot, at)
      audit('document.restore', { entityId: id, detail: {}, at })
    })
    if (TEXT_EXTS.has(row.ext) && row.content_status === 'pending') enqueueExtract(id)
    return getDetail(id)
  }

  function requestPurge(payload) {
    const id = requireId(payload.id, '文档 ID')
    const row = getDocRow(id)
    if (!row) fail('not_found', '文档不存在')
    if (!row.trashed_at) fail('document_not_trashed', '只有回收站中的文档才能永久清空')
    const expectedRevision = requireRevision(payload.expectedRevision)
    if (expectedRevision !== Number(row.revision)) {
      fail('revision_conflict', '文档已被修改，请刷新后重试', { currentRevision: Number(row.revision) })
    }
    const current = now()
    for (const [key, value] of tickets) {
      if (value.expiresAtMs <= current) tickets.delete(key)
    }
    const ticket = randomUUID()
    const expiresAtMs = current + purgeTicketTtlMs
    tickets.set(ticket, { docId: id, revision: Number(row.revision), expiresAtMs })
    return { ticket, expiresAt: isoAt(expiresAtMs) }
  }

  function confirmPurge(payload) {
    const id = requireId(payload.id, '文档 ID')
    const ticket = payload.ticket
    if (typeof ticket !== 'string' || ticket.length === 0 || ticket.length > 200) {
      fail('ticket_invalid', '清空凭证无效，请重新发起永久清空')
    }
    const record = tickets.get(ticket)
    if (!record || record.docId !== id) fail('ticket_invalid', '清空凭证无效，请重新发起永久清空')
    if (record.expiresAtMs <= now()) {
      tickets.delete(ticket)
      fail('ticket_expired', '清空凭证已过期，请重新发起永久清空')
    }
    const row = getDocRow(id)
    if (!row) {
      tickets.delete(ticket)
      fail('not_found', '文档不存在')
    }
    if (!row.trashed_at) {
      tickets.delete(ticket)
      fail('document_not_trashed', '只有回收站中的文档才能永久清空')
    }
    if (Number(row.revision) !== record.revision) {
      tickets.delete(ticket)
      fail('ticket_invalid', '文档已发生变化，请重新发起永久清空')
    }
    const sha256 = row.sha256
    const detail = { title: row.title, originalName: row.original_name, sizeBytes: Number(row.size_bytes), sha256 }
    const at = nowIso()
    tx(() => {
      run('DELETE FROM search_chunks WHERE doc_id = ?', id)
      run('DELETE FROM documents WHERE id = ?', id)
      audit('document.purge', { entityId: id, detail, at })
    })
    tickets.delete(ticket)
    // Any other outstanding tickets for this document are invalidated too: the
    // document no longer exists, so a purge can never be confirmed twice.
    for (const [key, value] of tickets) {
      if (value.docId === id) tickets.delete(key)
    }
    // Derived text and the content-addressed object are removed only after the
    // metadata transaction commits.
    try {
      const derivedDir = path.join(dirs.derived, id)
      if (isInside(dirs.derived, derivedDir) && derivedDir !== dirs.derived) fs.rmSync(derivedDir, { recursive: true, force: true })
    } catch (error) {
      logger.warn('删除派生文本目录失败', error?.code ?? 'error')
    }
    try {
      const refs = Number(getRow('SELECT COUNT(*) AS c FROM files WHERE sha256 = ?', sha256).c)
      if (refs === 0) {
        const objectPath = path.join(dirs.objects, sha256.slice(0, 2), sha256)
        if (isInside(dirs.objects, objectPath)) fs.rmSync(objectPath, { force: true })
      }
    } catch (error) {
      logger.warn('删除原件对象失败', error?.code ?? 'error')
    }
    return { purged: true, id }
  }

  function retryExtract(payload) {
    const id = requireId(payload.id, '文档 ID')
    const row = getDocRow(id)
    if (!row) fail('not_found', '文档不存在')
    if (row.trashed_at) fail('document_trashed', '回收站中的文档无法重新提取正文')
    if (!TEXT_EXTS.has(row.ext)) fail('unsupported_action', '该文件类型暂不支持正文提取')
    if (row.content_status !== 'failed' && row.content_status !== 'pending') {
      fail('unsupported_action', '当前正文状态不需要重新提取')
    }
    const at = nowIso()
    tx(() => {
      run("UPDATE documents SET content_status = 'pending', content_error = NULL WHERE id = ?", id)
      audit('document.retry_extract', { entityId: id, detail: { ext: row.ext }, at })
    })
    enqueueExtract(id)
    return getDetail(id)
  }

  // --- search ------------------------------------------------------------------
  function parseListPayload(payload) {
    const view = payload.view === undefined || payload.view === null ? 'active' : payload.view
    if (view !== 'active' && view !== 'trash') fail('bad_request', 'view 必须是 active 或 trash')

    let terms = []
    if (payload.q !== undefined && payload.q !== null) {
      if (typeof payload.q !== 'string') fail('bad_request', 'q 必须是字符串')
      const trimmed = payload.q.trim()
      if (trimmed.length > 0) {
        const parts = trimmed.split(/\s+/u).filter((part) => part.length > 0)
        if (parts.length > 8) fail('bad_request', '搜索词不能超过 8 个')
        const seen = new Set()
        for (const part of parts) {
          if (cpLength(part) > 80) fail('bad_request', '单个搜索词不能超过 80 个字符')
          const key = part.toLowerCase()
          if (seen.has(key)) continue
          seen.add(key)
          terms.push(part)
        }
      }
    }

    let folderId = null
    if (payload.folderId !== undefined && payload.folderId !== null && payload.folderId !== '') {
      folderId = requireId(payload.folderId, '文件夹筛选')
      if (!getFolderRow(folderId)) fail('not_found', '文件夹不存在')
    }
    let categoryId = null
    if (payload.categoryId !== undefined && payload.categoryId !== null && payload.categoryId !== '') {
      categoryId = requireId(payload.categoryId, '分类筛选')
      if (!getCategoryRow(categoryId)) fail('not_found', '分类不存在')
    }
    let tagId = null
    if (payload.tagId !== undefined && payload.tagId !== null && payload.tagId !== '') {
      tagId = requireId(payload.tagId, '标签筛选')
      if (!getTagRow(tagId)) fail('not_found', '标签不存在')
    }
    let ext = null
    if (payload.ext !== undefined && payload.ext !== null && payload.ext !== '') {
      if (typeof payload.ext !== 'string') fail('bad_request', 'ext 必须是字符串')
      ext = normalizeExt(payload.ext)
      if (ext === null) fail('bad_request', '不支持的文件类型筛选')
    }
    const unclassified = optionalBoolean(payload.unclassified, 'unclassified', false)

    let dateFrom = null
    let dateTo = null
    if (payload.dateFrom !== undefined && payload.dateFrom !== null && payload.dateFrom !== '') {
      dateFrom = parseLocalDay(payload.dateFrom, 'dateFrom')
    }
    if (payload.dateTo !== undefined && payload.dateTo !== null && payload.dateTo !== '') {
      dateTo = parseLocalDay(payload.dateTo, 'dateTo')
    }

    let page = 1
    if (payload.page !== undefined && payload.page !== null) {
      if (typeof payload.page !== 'number' || !Number.isInteger(payload.page)) fail('bad_request', 'page 必须是整数')
      page = Math.max(1, payload.page)
    }
    let pageSize = 30
    if (payload.pageSize !== undefined && payload.pageSize !== null) {
      if (typeof payload.pageSize !== 'number' || !Number.isInteger(payload.pageSize) || payload.pageSize < 1 || payload.pageSize > 100) {
        fail('bad_request', 'pageSize 必须在 1 到 100 之间')
      }
      pageSize = payload.pageSize
    }
    let sort = payload.sort
    if (sort === undefined || sort === null) sort = terms.length > 0 ? 'relevance' : 'imported'
    if (!['relevance', 'imported', 'updated', 'title'].includes(sort)) {
      fail('bad_request', 'sort 必须是 relevance/imported/updated/title 之一')
    }
    if (terms.length === 0 && sort === 'relevance') sort = 'imported'
    return { view, terms, folderId, categoryId, tagId, ext, unclassified, dateFrom, dateTo, page, pageSize, sort }
  }

  function compareTitle(a, b) {
    const diff = cmpText(a.title, b.title)
    if (diff !== 0) return diff
    return b.imported_at.localeCompare(a.imported_at) || Number(b._rowid) - Number(a._rowid)
  }
  function compareImported(a, b) {
    return b.imported_at.localeCompare(a.imported_at) || Number(b._rowid) - Number(a._rowid)
  }
  function compareUpdated(a, b) {
    return b.updated_at.localeCompare(a.updated_at) || Number(b._rowid) - Number(a._rowid)
  }

  function queryBaseRows(filters) {
    const where = []
    const params = []
    if (filters.view === 'trash') where.push('d.trashed_at IS NOT NULL')
    else where.push('d.trashed_at IS NULL')
    if (filters.folderId !== null) {
      where.push('d.folder_id = ?')
      params.push(filters.folderId)
    }
    if (filters.categoryId !== null) {
      const descendants = subtreeIds(rows('SELECT id, parent_id FROM categories'), filters.categoryId)
      where.push(`d.id IN (SELECT dc.document_id FROM doc_categories dc WHERE dc.category_id IN (${placeholders(descendants.length)}))`)
      params.push(...descendants)
    }
    if (filters.tagId !== null) {
      where.push('EXISTS (SELECT 1 FROM doc_tags dt WHERE dt.document_id = d.id AND dt.tag_id = ?)')
      params.push(filters.tagId)
    }
    if (filters.unclassified) where.push('NOT EXISTS (SELECT 1 FROM doc_categories dc WHERE dc.document_id = d.id)')
    if (filters.ext !== null) {
      where.push('d.ext = ?')
      params.push(filters.ext)
    }
    if (filters.dateFrom !== null) {
      where.push('d.imported_at >= ?')
      params.push(isoAt(filters.dateFrom.startMs))
    }
    if (filters.dateTo !== null) {
      where.push('d.imported_at < ?')
      params.push(isoAt(filters.dateTo.endMs))
    }
    return rows(`SELECT d.rowid AS _rowid, d.* FROM documents d WHERE ${where.join(' AND ')} ORDER BY d.rowid ASC`, ...params)
  }

  function bodyHitsForTerm(term) {
    // Long terms (>=3 code points) use the FTS5 trigram index; short terms use
    // the contract's instr(lower(...)) fallback.
    const map = new Map()
    let result = []
    if (cpLength(term) >= 3) {
      const phrase = `"${term.replace(/"/g, '""')}"`
      try {
        result = rows(
          'SELECT doc_id, chunk_no, line_start, line_end, text FROM search_chunks WHERE search_chunks MATCH ?',
          phrase,
        )
      } catch {
        result = []
        try {
          result = rows(
            'SELECT doc_id, chunk_no, line_start, line_end, text FROM search_chunks WHERE instr(lower(text), lower(?)) > 0',
            term,
          )
        } catch {
          result = []
        }
      }
    } else {
      result = rows(
        'SELECT doc_id, chunk_no, line_start, line_end, text FROM search_chunks WHERE instr(lower(text), lower(?)) > 0',
        term,
      )
    }
    for (const r of result) {
      if (!map.has(r.doc_id)) map.set(r.doc_id, new Map())
      map.get(r.doc_id).set(Number(r.chunk_no), {
        chunkNo: Number(r.chunk_no),
        lineStart: Number(r.line_start),
        lineEnd: Number(r.line_end),
        text: r.text,
      })
    }
    return map
  }

  function listDocuments(payload) {
    const filters = parseListPayload(payload)
    const baseRows = queryBaseRows(filters)
    const { terms, page, pageSize, sort } = filters

    if (terms.length === 0) {
      let sorted
      if (sort === 'updated') sorted = [...baseRows].sort(compareUpdated)
      else if (sort === 'title') sorted = [...baseRows].sort(compareTitle)
      else sorted = [...baseRows].sort(compareImported)
      const total = sorted.length
      const start = (page - 1) * pageSize
      const pageRows = sorted.slice(start, start + pageSize)
      const summaries = summariesForRows(pageRows)
      const items = summaries.map((document) => ({
        ...document,
        snippet: null,
        lineStart: null,
        lineEnd: null,
        matchedFields: [],
      }))
      return { items, total, page, pageSize, hasMore: page * pageSize < total }
    }

    // Full-text / metadata search. Terms are ANDed; each term may be satisfied
    // by metadata (title, filename, tag names, category names, keywords) or by
    // body text (chunk-level FTS/instr). The best chunk supplies the snippet.
    const perTermHits = terms.map((term) => bodyHitsForTerm(term))
    const baseIds = baseRows.map((r) => r.id)
    const assocMap = loadAssociations(baseIds)
    const folderNames = loadFolderNames()
    const matched = []
    for (const row of baseRows) {
      const assoc = assocMap.get(row.id) ?? emptyAssoc()
      const fieldHits = {
        title: terms.map((term) => findTermMatches(row.title, term).length > 0),
        filename: terms.map((term) => findTermMatches(row.original_name, term).length > 0),
        tags: terms.map((term) => assoc.tags.some((name) => findTermMatches(name, term).length > 0)),
        categories: terms.map((term) => assoc.categories.some((c) => findTermMatches(c.name, term).length > 0)),
        keywords: terms.map((term) => assoc.keywords.some((name) => findTermMatches(name, term).length > 0)),
      }
      let ok = true
      for (let i = 0; i < terms.length; i++) {
        const metaHit = fieldHits.title[i] || fieldHits.filename[i] || fieldHits.tags[i] || fieldHits.categories[i] || fieldHits.keywords[i]
        const bodyHit = perTermHits[i].has(row.id)
        if (!metaHit && !bodyHit) {
          ok = false
          break
        }
      }
      if (!ok) continue

      // Union of all chunks matching any term, scored by how many terms occur.
      const chunkMap = new Map()
      const bodyTermHit = terms.map(() => false)
      for (let i = 0; i < terms.length; i++) {
        const hits = perTermHits[i].get(row.id)
        if (!hits) continue
        bodyTermHit[i] = true
        for (const [chunkNo, chunk] of hits) {
          if (!chunkMap.has(chunkNo)) chunkMap.set(chunkNo, { chunk, terms: new Set() })
          chunkMap.get(chunkNo).terms.add(i)
        }
      }
      let best = null
      for (const candidate of chunkMap.values()) {
        if (best === null || candidate.terms.size > best.terms.size || (candidate.terms.size === best.terms.size && candidate.chunk.chunkNo < best.chunk.chunkNo)) {
          best = candidate
        }
      }
      const snippet = best ? buildSnippet(best.chunk.text, terms) : null
      const matchedFields = []
      if (fieldHits.title.some(Boolean)) matchedFields.push('title')
      if (fieldHits.filename.some(Boolean)) matchedFields.push('filename')
      if (fieldHits.tags.some(Boolean)) matchedFields.push('tags')
      if (fieldHits.categories.some(Boolean)) matchedFields.push('categories')
      if (fieldHits.keywords.some(Boolean)) matchedFields.push('keywords')
      if (chunkMap.size > 0) matchedFields.push('body')
      let score = 0
      for (let i = 0; i < terms.length; i++) {
        if (fieldHits.title[i]) score += 8
        if (fieldHits.filename[i]) score += 5
        if (fieldHits.tags[i]) score += 3
        if (fieldHits.categories[i]) score += 3
        if (fieldHits.keywords[i]) score += 2
        if (bodyTermHit[i]) score += 1
      }
      matched.push({
        row,
        assoc,
        score,
        snippet,
        lineStart: best ? best.chunk.lineStart : null,
        lineEnd: best ? best.chunk.lineEnd : null,
        matchedFields,
      })
    }

    if (sort === 'relevance') {
      matched.sort((a, b) => b.score - a.score || compareImported(a.row, b.row))
    } else if (sort === 'updated') {
      matched.sort((a, b) => compareUpdated(a.row, b.row))
    } else if (sort === 'title') {
      matched.sort((a, b) => compareTitle(a.row, b.row))
    } else {
      matched.sort((a, b) => compareImported(a.row, b.row))
    }
    const total = matched.length
    const start = (page - 1) * pageSize
    const pageItems = matched.slice(start, start + pageSize)
    const items = pageItems.map((entry) => ({
      ...summaryFor(entry.row, entry.assoc, folderNames),
      snippet: entry.snippet,
      lineStart: entry.lineStart,
      lineEnd: entry.lineEnd,
      matchedFields: entry.matchedFields,
    }))
    return { items, total, page, pageSize, hasMore: page * pageSize < total }
  }

  // --- overview ----------------------------------------------------------------
  function overview() {
    const currentMs = now()
    const active = Number(getRow('SELECT COUNT(*) AS c FROM documents WHERE trashed_at IS NULL').c)
    const trashed = Number(getRow('SELECT COUNT(*) AS c FROM documents WHERE trashed_at IS NOT NULL').c)
    const totalBytes = Number(getRow('SELECT COALESCE(SUM(size_bytes), 0) AS c FROM documents').c)
    const unclassified = Number(
      getRow(
        `SELECT COUNT(*) AS c FROM documents d WHERE d.trashed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM doc_categories dc WHERE dc.document_id = d.id)`,
      ).c,
    )
    const processing = Number(
      getRow("SELECT COUNT(*) AS c FROM documents WHERE trashed_at IS NULL AND content_status IN ('pending', 'processing')").c,
    )
    const failed = Number(getRow("SELECT COUNT(*) AS c FROM documents WHERE trashed_at IS NULL AND content_status = 'failed'").c)
    const deferred = Number(getRow("SELECT COUNT(*) AS c FROM documents WHERE trashed_at IS NULL AND content_status = 'deferred'").c)
    const categories = Number(getRow('SELECT COUNT(*) AS c FROM categories').c)
    const tags = Number(getRow('SELECT COUNT(*) AS c FROM tags').c)
    const folders = Number(getRow('SELECT COUNT(*) AS c FROM folders').c)
    const weekStartIso = isoAt(startOfLocalWeek(currentMs))
    const importedThisWeek = Number(
      getRow('SELECT COUNT(*) AS c FROM documents WHERE trashed_at IS NULL AND imported_at >= ?', weekStartIso).c,
    )

    const recentImports = summariesForRows(
      rows('SELECT d.rowid AS _rowid, d.* FROM documents d WHERE d.trashed_at IS NULL ORDER BY d.imported_at DESC, d.rowid DESC LIMIT 6'),
    )
    const recentUpdates = summariesForRows(
      rows('SELECT d.rowid AS _rowid, d.* FROM documents d WHERE d.trashed_at IS NULL ORDER BY d.updated_at DESC, d.rowid DESC LIMIT 6'),
    )
    const pendingDocs = summariesForRows(
      rows(
        `SELECT d.rowid AS _rowid, d.* FROM documents d WHERE d.trashed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM doc_categories dc WHERE dc.document_id = d.id)
         ORDER BY d.updated_at DESC, d.rowid DESC LIMIT 6`,
      ),
    )
    const allCategories = categoryShapes()
    const categoryStats = allCategories.filter((c) => c.parentId === null).map((c) => ({ id: c.id, name: c.name, count: c.totalCount }))
    return {
      stats: { active, trashed, totalBytes, unclassified, processing, failed, deferred, categories, tags, folders, importedThisWeek },
      recentImports,
      recentUpdates,
      categoryStats,
      pendingDocs,
      learningRecent: [],
    }
  }

  // --- settings / maintenance ---------------------------------------------------
  function settingsGet() {
    let searchOk = true
    try {
      getRow('SELECT COUNT(*) AS c FROM search_chunks')
    } catch {
      searchOk = false
    }
    return {
      version,
      phase: 1,
      dataDir,
      limits: { ...limits },
      search: { ok: searchOk, engine: 'fts5-trigram', fallback: 'like-short-terms' },
      features: { ai: false, graph: false, review: false, backup: false },
    }
  }

  function rebuildIndex() {
    let indexed = 0
    let failed = 0
    tx(() => {
      run('DELETE FROM search_chunks')
      const docs = rows("SELECT id, content_status FROM documents WHERE content_status IN ('ready', 'empty') ORDER BY rowid ASC")
      const insert = db.prepare('INSERT INTO search_chunks (doc_id, chunk_no, line_start, line_end, text) VALUES (?, ?, ?, ?, ?)')
      for (const doc of docs) {
        let text = null
        try {
          text = readDerivedText(doc.id)
        } catch {
          text = null
        }
        if (text === null) {
          run("UPDATE documents SET content_status = 'failed', content_error = ? WHERE id = ?", '派生文本缺失，请重试提取', doc.id)
          audit('content.failed', { actor: 'system', entityId: doc.id, detail: { reason: 'missing_derived' } })
          failed++
          continue
        }
        const chunks = chunkText(text)
        const status = text.trim().length === 0 ? 'empty' : 'ready'
        for (const chunk of chunks) insert.run(doc.id, chunk.chunkNo, chunk.lineStart, chunk.lineEnd, chunk.text)
        run('UPDATE documents SET content_status = ?, content_error = NULL WHERE id = ?', status, doc.id)
        indexed++
      }
      audit('index.rebuilt', { entityType: 'system', entityId: 'search_chunks', detail: { indexed, failed } })
    })
    return { indexed, failed }
  }

  // --- lifecycle ----------------------------------------------------------------
  async function stop() {
    if (stopPromise) return stopPromise
    stopPromise = (async () => {
      stopped = true
      queue = []
      queued.clear()
      tickets.clear()
      notifyIdle()
      try {
        if (loopPromise) await loopPromise
      } catch {
        /* already logged */
      }
      try {
        db.close()
      } catch {
        /* closing twice is fine */
      }
    })()
    return stopPromise
  }

  // Startup recovery: reset interrupted extractions, then enqueue pending text
  // documents in FIFO (insertion) order. The queue itself starts on a later
  // macrotask so createApp stays synchronous and fast.
  run("UPDATE documents SET content_status = 'pending' WHERE content_status = 'processing'")
  for (const pending of rows("SELECT id FROM documents WHERE content_status = 'pending' AND ext IN ('txt', 'md', 'csv') ORDER BY rowid ASC")) {
    enqueueExtract(pending.id)
  }

  return {
    // state
    dataDir,
    dirs,
    db,
    limits,
    version,
    logger,
    nowIso,
    // low-level helpers (used by app/http and tests)
    getDocRow,
    getFolderRow,
    getSummaryById,
    resolveDownload,
    commitImport,
    recordRejectedImport,
    enqueueExtract,
    whenIdle,
    // documents
    listDocuments,
    getDetail,
    updateDocument,
    trashDocument,
    restoreDocument,
    requestPurge,
    confirmPurge,
    retryExtract,
    overview,
    rebuildIndex,
    settingsGet,
    // taxonomy
    listFolders,
    createFolder,
    updateFolder,
    deleteFolder,
    listCategories,
    createCategory,
    updateCategory,
    deleteCategory,
    listTags,
    createTag,
    renameTag,
    deleteTag,
    // lifecycle
    stop,
  }
}
