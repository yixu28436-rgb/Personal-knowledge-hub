/**
 * HTTP handlers for the two exact Fetch routes registered by the plugin:
 *
 * - `POST /api/pkh/import` (streaming raw body, query: name/folderId/lastModified)
 * - `GET  /api/pkh/file`   (stream the immutable raw object)
 *
 * The `/api` bridge already authenticates and restricts these routes to the
 * owner, so these handlers do no auth of their own. Uploads are always drained
 * to the end before any response is returned, including error and duplicate
 * branches, because the bridge closes the connection when a streaming body is
 * left unread.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import {
  PkhError,
  fail,
  validateUploadName,
  requireId,
  isInside,
  encodeRfc5987,
  TEXT_EXTS,
  IMAGE_EXTS,
} from './util.js'
import { SAMPLE_BYTES, assertTextContent } from './text.js'

const STATUS_BY_CODE = {
  bad_request: 400,
  forbidden: 403,
  not_found: 404,
  too_large: 413,
  unsupported_type: 415,
  internal_error: 500,
}

const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
})

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS })
}

function errorResponse(status, code, message, details) {
  const error = { code, message }
  if (details !== undefined) error.details = details
  return jsonResponse(status, { error })
}

function pkhErrorResponse(error) {
  const status = STATUS_BY_CODE[error.code] ?? 400
  return errorResponse(status, error.code, error.message, error.details)
}

function readHead(filePath, max) {
  const fd = fs.openSync(filePath, 'r')
  try {
    const buf = Buffer.allocUnsafe(max)
    const n = fs.readSync(fd, buf, 0, max, 0)
    return buf.subarray(0, n)
  } finally {
    fs.closeSync(fd)
  }
}

function signatureMatches(ext, head) {
  if (ext === 'pdf') return head.length >= 5 && head.subarray(0, 5).toString('latin1') === '%PDF-'
  if (ext === 'png') {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    return head.length >= sig.length && sig.every((byte, index) => head[index] === byte)
  }
  if (ext === 'jpg') return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
  if (ext === 'docx' || ext === 'xlsx' || ext === 'pptx') {
    return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04
  }
  return false
}

/** `lastModified` is best-effort metadata: invalid values become null. */
function parseLastModified(raw) {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw !== 'string' || !/^\d{1,16}$/.test(raw)) return null
  const ms = Number(raw)
  if (!Number.isSafeInteger(ms) || ms <= 0) return null
  if (ms > Date.UTC(2100, 0, 1)) return null
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

export function createHttpHandlers(core) {
  const logger = core.logger

  function removeTemp(tmpPath) {
    if (typeof tmpPath !== 'string' || tmpPath.length === 0) return
    try {
      if (isInside(core.dirs.tmp, tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      /* already gone */
    }
  }

  async function importRequest(request) {
    // ---- 1. Validate query metadata before/while draining -------------------
    let meta = null
    let metaError = null
    let rawName = null
    let method = ''
    try {
      method = request && typeof request.method === 'string' ? request.method : ''
      const url = new URL(request.url)
      rawName = url.searchParams.get('name')
      const folderIdRaw = url.searchParams.get('folderId')
      const fileCreatedAt = parseLastModified(url.searchParams.get('lastModified'))
      const { name, ext } = validateUploadName(rawName)
      let folderId = null
      if (folderIdRaw !== null && folderIdRaw !== '') {
        folderId = requireId(folderIdRaw, '目标文件夹')
        if (!core.getFolderRow(folderId)) fail('not_found', '目标文件夹不存在')
      }
      meta = {
        name,
        ext,
        folderId,
        fileCreatedAt,
        limit: IMAGE_EXTS.has(ext) ? core.limits.maxImageBytes : core.limits.maxFileBytes,
      }
    } catch (error) {
      metaError = error instanceof PkhError ? error : new PkhError('bad_request', '导入参数无效')
    }
    if (method !== 'POST' && metaError === null) {
      metaError = new PkhError('bad_request', '仅支持 POST 导入')
    }

    // ---- 2. Stream the body into tmp while hashing, always to the end -------
    let tmpPath = null
    let fd = null
    let received = 0
    let tooLarge = false
    let bodyReadError = null
    let writeError = null
    const hash = createHash('sha256')
    const writeAllowed = metaError === null && meta !== null
    if (writeAllowed) {
      try {
        tmpPath = path.join(core.dirs.tmp, `import-${randomUUID()}.part`)
        fd = fs.openSync(tmpPath, 'wx', 0o600)
      } catch (error) {
        writeError = error
        removeTemp(tmpPath)
        tmpPath = null
        fd = null
      }
    }

    const consume = (rawChunk) => {
      const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)
      received += buf.length
      if (fd === null || tooLarge || writeError !== null || meta === null) return
      if (received > meta.limit) {
        tooLarge = true
        try {
          fs.closeSync(fd)
        } catch {
          /* ignore */
        }
        fd = null
        removeTemp(tmpPath)
        tmpPath = null
        return
      }
      try {
        fs.writeSync(fd, buf)
        hash.update(buf)
      } catch (error) {
        writeError = error
        try {
          fs.closeSync(fd)
        } catch {
          /* ignore */
        }
        fd = null
        removeTemp(tmpPath)
        tmpPath = null
      }
    }

    try {
      const body = request ? request.body : null
      if (body && typeof body[Symbol.asyncIterator] === 'function') {
        for await (const chunk of body) consume(chunk)
      } else if (body && typeof body.getReader === 'function') {
        const reader = body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          consume(value)
        }
      }
    } catch (error) {
      bodyReadError = error
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd)
        } catch {
          /* ignore */
        }
        fd = null
      }
    }

    // ---- 3. Error branches (body is fully consumed by now) ------------------
    const auditName = rawName !== null ? rawName : meta ? meta.name : ''
    if (tooLarge) {
      core.recordRejectedImport({ name: auditName, code: 'too_large', sizeBytes: received })
      return errorResponse(413, 'too_large', '文件大小超过限制')
    }
    if (writeError !== null) {
      logger.error('写入上传临时文件失败', writeError?.code ?? 'error')
      core.recordRejectedImport({ name: auditName, code: 'internal_error', sizeBytes: received })
      return errorResponse(500, 'internal_error', '服务器内部错误，请稍后重试')
    }
    if (bodyReadError !== null) {
      core.recordRejectedImport({ name: auditName, code: 'bad_request', sizeBytes: received })
      return errorResponse(400, 'bad_request', '读取上传内容失败')
    }
    if (metaError !== null || meta === null || tmpPath === null) {
      const error = metaError ?? new PkhError('bad_request', '导入参数无效')
      core.recordRejectedImport({ name: auditName, code: error.code, sizeBytes: received })
      return pkhErrorResponse(error)
    }

    // ---- 4. Validate the file content against its extension -----------------
    try {
      if (TEXT_EXTS.has(meta.ext)) {
        assertTextContent(readHead(tmpPath, SAMPLE_BYTES))
      } else {
        const head = readHead(tmpPath, 8)
        if (!signatureMatches(meta.ext, head)) fail('unsupported_type', '文件内容与扩展名不匹配')
      }
    } catch (error) {
      removeTemp(tmpPath)
      if (error instanceof PkhError) {
        core.recordRejectedImport({ name: meta.name, code: error.code, sizeBytes: received })
        return pkhErrorResponse(error)
      }
      logger.error('校验上传内容失败', error?.code ?? 'error')
      core.recordRejectedImport({ name: meta.name, code: 'internal_error', sizeBytes: received })
      return errorResponse(500, 'internal_error', '服务器内部错误，请稍后重试')
    }

    // ---- 5. Commit (object + DB transaction) then respond -------------------
    const sha256 = hash.digest('hex')
    try {
      const result = core.commitImport({
        tmpPath,
        sha256,
        sizeBytes: received,
        name: meta.name,
        ext: meta.ext,
        folderId: meta.folderId,
        fileCreatedAt: meta.fileCreatedAt,
      })
      return jsonResponse(200, result)
    } catch (error) {
      removeTemp(tmpPath)
      logger.error('提交导入失败', error?.code ?? error?.message ?? 'error')
      core.recordRejectedImport({ name: meta.name, code: 'internal_error', sizeBytes: received })
      return errorResponse(500, 'internal_error', '服务器内部错误，请稍后重试')
    }
  }

  async function fileRequest(request) {
    try {
      if (!request || request.method !== 'GET') {
        return errorResponse(405, 'bad_request', '仅支持 GET 下载')
      }
      const url = new URL(request.url)
      const rawId = url.searchParams.get('id')
      if (rawId === null || rawId === '') return errorResponse(400, 'bad_request', '缺少文档 ID')
      const id = requireId(rawId, '文档 ID')
      const info = core.resolveDownload(id)
      if (!info) return errorResponse(404, 'not_found', '文档不存在或原件不可用')
      const headers = new Headers()
      headers.set('content-type', info.doc.mime)
      headers.set('content-length', String(info.sizeBytes))
      headers.set('content-disposition', `attachment; filename*=UTF-8''${encodeRfc5987(info.doc.original_name)}`)
      headers.set('x-content-type-options', 'nosniff')
      headers.set('cache-control', 'no-store')
      const stream = Readable.toWeb(fs.createReadStream(info.objectPath))
      return new Response(stream, { status: 200, headers })
    } catch (error) {
      if (error instanceof PkhError) return pkhErrorResponse(error)
      logger.error('下载文档失败', error?.code ?? error?.message ?? 'error')
      return errorResponse(500, 'internal_error', '服务器内部错误，请稍后重试')
    }
  }

  return { importRequest, fileRequest }
}
