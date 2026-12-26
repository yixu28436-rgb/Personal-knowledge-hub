/**
 * Shared helpers for the Personal Knowledge Hub host.
 *
 * Zero npm dependencies: only Node built-ins. Everything here is synchronous
 * and free of Cordis types so the backend can be unit-tested directly.
 */
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'

/** Stable error codes from the phase 1 contract. */
export class PkhError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = 'PkhError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

export function fail(code, message, details) {
  throw new PkhError(code, message, details)
}

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0
}

/** Number of Unicode code points (not UTF-16 units). */
export function cpLength(value) {
  let n = 0
  for (const _ of value) n++
  return n
}

export function truncateCp(value, max) {
  if (value.length <= max) return value
  let n = 0
  let end = 0
  for (const ch of value) {
    if (n >= max) break
    end += ch.length
    n++
  }
  return value.slice(0, end)
}

/** Cut at a code-unit boundary that never splits a surrogate pair. */
export function safeSliceEnd(value, max) {
  if (value.length <= max) return value.length
  let end = max
  const code = value.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return end
}

export function toWellFormed(value) {
  return typeof value.toWellFormed === 'function' ? value.toWellFormed() : String(value)
}

/** ISO-8601 UTC timestamp with milliseconds. */
export function isoAt(ms) {
  return new Date(ms).toISOString()
}

/** Deterministic clock wrapper; config.now may be a function or a number/Date. */
export function makeClock(now) {
  if (now === undefined || now === null) return () => Date.now()
  if (typeof now === 'function') {
    return () => {
      const value = now()
      const ms = value instanceof Date ? value.getTime() : Number(value)
      if (!Number.isFinite(ms)) throw new Error('config.now must return a finite timestamp')
      return ms
    }
  }
  const fixed = now instanceof Date ? now.getTime() : Number(now)
  if (!Number.isFinite(fixed)) throw new Error('config.now must be a finite timestamp')
  return () => fixed
}

export const ALLOWED_EXTS = ['pdf', 'docx', 'xlsx', 'pptx', 'txt', 'md', 'png', 'jpg', 'csv']
export const ALLOWED_EXT_SET = new Set(ALLOWED_EXTS)
export const TEXT_EXTS = new Set(['txt', 'md', 'csv'])
export const IMAGE_EXTS = new Set(['png', 'jpg'])
export const DEFERRED_EXTS = new Set(['pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg'])

export const EXT_MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  png: 'image/png',
  jpg: 'image/jpeg',
}

/** Normalize an extension to the stored form (`jpeg` → `jpg`). */
export function normalizeExt(raw) {
  if (typeof raw !== 'string') return null
  let ext = raw.trim().toLowerCase()
  if (ext.startsWith('.')) ext = ext.slice(1)
  if (ext === 'jpeg') ext = 'jpg'
  return ALLOWED_EXT_SET.has(ext) ? ext : null
}

/** Extension from a file name, or null when unsupported/absent. */
export function extFromName(name) {
  if (typeof name !== 'string') return null
  const lastDot = name.lastIndexOf('.')
  if (lastDot <= 0 || lastDot === name.length - 1) return null
  return normalizeExt(name.slice(lastDot + 1))
}

/** Default document title: file name without its extension. */
export function titleFromName(name) {
  const lastDot = name.lastIndexOf('.')
  if (lastDot <= 0) return name
  return name.slice(0, lastDot).trim() || name
}

/**
 * Validate an upload file name. File names are metadata only and are never
 * used as paths; path separators, control characters and traversal names are
 * rejected outright.
 */
export function validateUploadName(raw) {
  if (typeof raw !== 'string') fail('bad_request', '缺少文件名')
  const name = toWellFormed(raw).trim()
  if (name.length === 0) fail('bad_request', '文件名不能为空')
  if (name.length > 255) fail('bad_request', '文件名过长')
  // eslint-disable-next-line no-control-regex
  if (/[\/\\\u0000-\u001f\u007f]/.test(name)) fail('bad_request', '文件名包含非法字符')
  if (name === '.' || name === '..') fail('bad_request', '文件名不合法')
  const ext = extFromName(name)
  if (!ext) fail('unsupported_type', '不支持的文件类型')
  return { name, ext }
}

export const MAX_NAME_LENGTH = 80
export const MAX_TAG_LENGTH = 40

/** Validate a folder/category/tag-style display name. */
export function validateName(raw, { label = '名称', max = MAX_NAME_LENGTH } = {}) {
  if (raw === undefined || raw === null) fail('name_required', `${label}不能为空`)
  if (typeof raw !== 'string') fail('bad_request', `${label}必须是字符串`)
  const name = toWellFormed(raw).trim()
  if (name.length === 0) fail('name_required', `${label}不能为空`)
  if (cpLength(name) > max) fail('name_too_long', `${label}不能超过 ${max} 个字符`)
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) fail('bad_request', `${label}包含非法字符`)
  return name
}

export function nameNorm(name) {
  return name.trim().toLowerCase()
}

/** Validate an opaque id (document/folder/category/tag). */
export function requireId(value, label = 'ID') {
  if (typeof value !== 'string') fail('bad_request', `${label} 无效`)
  const id = value.trim()
  if (id.length === 0 || id.length > 200) fail('bad_request', `${label} 无效`)
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(id)) fail('bad_request', `${label} 无效`)
  return id
}

export function requireRevision(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    fail('bad_request', 'expectedRevision 必须为正整数')
  }
  return value
}

/** Validate an integer in [min, max]; undefined/null returns fallback. */
export function optionalInt(value, label, { min, max, fallback } = {}) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value)) fail('bad_request', `${label} 必须为整数`)
  if (min !== undefined && value < min) fail('bad_request', `${label} 不能小于 ${min}`)
  if (max !== undefined && value > max) fail('bad_request', `${label} 不能大于 ${max}`)
  return value
}

export function optionalBoolean(value, label, fallback) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'boolean') fail('bad_request', `${label} 必须为布尔值`)
  return value
}

/** Trim a string payload field; null/undefined are treated as absent. */
export function optionalString(value, label, { max = 1000 } = {}) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') fail('bad_request', `${label} 必须是字符串`)
  const text = value.trim()
  if (cpLength(text) > max) fail('bad_request', `${label} 不能超过 ${max} 个字符`)
  return text
}

/** Ensure every element of an array is a string. */
export function requireStringArray(value, label) {
  if (!Array.isArray(value)) fail('bad_request', `${label} 必须是数组`)
  for (const item of value) {
    if (typeof item !== 'string') fail('bad_request', `${label} 只能包含字符串`)
  }
  return value
}

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function randomId() {
  // Re-exported by core; kept here to avoid importing node:crypto elsewhere.
  return globalThis.crypto.randomUUID()
}

/** RFC 5987 encoding for Content-Disposition filename*. */
export function encodeRfc5987(value) {
  return encodeURIComponent(toWellFormed(value)).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** Local calendar day → [startMs, endExclusiveMs). Throws PkhError on bad input. */
export function parseLocalDay(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail('bad_request', `${label} 必须是 YYYY-MM-DD 格式`)
  }
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(y, m - 1, d, 0, 0, 0, 0)
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    fail('bad_request', `${label} 不是有效日期`)
  }
  const next = new Date(y, m - 1, d + 1, 0, 0, 0, 0)
  return { startMs: date.getTime(), endMs: next.getTime() }
}

/** Local Monday 00:00 for the week containing `ms`. */
export function startOfLocalWeek(ms) {
  const d = new Date(ms)
  const day = d.getDay() // 0 = Sunday
  const offset = (day + 6) % 7 // Monday = 0
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - offset, 0, 0, 0, 0).getTime()
}

export function defaultDataDir(env = process.env) {
  const home = env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.resolve(path.join(home, 'knowledge-hub'))
}

/**
 * Resolve the configured data root. `config.dataDir` must be an absolute path;
 * empty/undefined falls back to `$DSH_HOME/knowledge-hub`.
 */
export function resolveDataDir(config = {}) {
  const raw = config?.dataDir
  if (raw === undefined || raw === null || raw === '') return defaultDataDir()
  if (typeof raw !== 'string') throw new Error('config.dataDir 必须是字符串路径')
  if (!path.isAbsolute(raw)) throw new Error('config.dataDir 必须是绝对路径')
  return path.resolve(raw)
}

/** Resolve limits from config.limits (plus top-level convenience overrides). */
export function resolveLimits(config = {}) {
  const src = { ...(config?.limits && typeof config.limits === 'object' ? config.limits : {}) }
  for (const key of ['maxFileBytes', 'maxImageBytes', 'maxBatchFiles', 'maxBatchBytes']) {
    if (config?.[key] !== undefined && src[key] === undefined) src[key] = config[key]
  }
  const defaults = {
    maxFileBytes: 100 * 1024 * 1024,
    maxImageBytes: 30 * 1024 * 1024,
    maxBatchFiles: 50,
    maxBatchBytes: 500 * 1024 * 1024,
  }
  const out = {}
  for (const key of Object.keys(defaults)) {
    const value = src[key] === undefined ? defaults[key] : src[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      throw new Error(`config.limits.${key} 必须为正整数`)
    }
    out[key] = value
  }
  return out
}

export function resolvePurgeTicketTtl(config = {}) {
  const raw = config?.purgeTicketTtlMs
  if (raw === undefined || raw === null) return 10 * 60 * 1000
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    throw new Error('config.purgeTicketTtlMs 必须为正整数')
  }
  return raw
}

/** Containment check: is `child` equal to or inside `parent`? */
export function isInside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** Safe JSON parse that returns fallback on malformed text. */
export function parseJson(value, fallback = null) {
  try {
    return value === null || value === undefined ? fallback : JSON.parse(value)
  } catch {
    return fallback
  }
}

/** Minimal logger wrapper: prefer ctx.logger, fall back to console. */
export function createLogger(ctx, prefix = 'personal-knowledge-hub') {
  const raw = ctx?.logger
  const call = (level, fallback) => {
    if (raw && typeof raw[level] === 'function') {
      return (...args) => {
        try {
          return raw[level](...args)
        } catch {
          /* logging must never break the service */
        }
      }
    }
    return fallback
  }
  return {
    error: call('error', (...args) => console.error(`[${prefix}]`, ...args)),
    warn: call('warn', (...args) => console.warn(`[${prefix}]`, ...args)),
    info: call('info', () => {}),
    debug: call('debug', () => {}),
  }
}
