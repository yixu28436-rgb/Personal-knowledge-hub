/**
 * Text decoding, validation, chunking and search snippets.
 *
 * Only TXT/MD/CSV bodies are indexed in phase 1. Everything here is pure
 * (buffer/string in, data out) so it can be unit-tested without a data dir.
 */
import { fail, safeSliceEnd } from './util.js'

const SAMPLE_BYTES = 64 * 1024
const CHUNK_TARGET = 1800

function hasUtf16Bom(buffer) {
  if (buffer.length < 2) return null
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return 'utf-16le'
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return 'utf-16be'
  return null
}

function hasUtf8Bom(buffer) {
  return buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
}

/**
 * Decode a text buffer: UTF-8 BOM, UTF-16 BOM, otherwise strict UTF-8 with a
 * GB18030 fallback (per the phase 1 contract).
 * @returns {{text: string, encoding: string}}
 */
export function decodeText(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  const utf16 = hasUtf16Bom(buf)
  if (utf16) {
    const encoding = utf16 === 'utf-16le' ? 'utf-16le' : 'utf-16be'
    const body = buf.subarray(2)
    const text = new TextDecoder(encoding, { fatal: false }).decode(body)
    return { text: stripBom(text), encoding }
  }
  if (hasUtf8Bom(buf)) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(3))
    return { text: stripBom(text), encoding: 'utf-8' }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    return { text: stripBom(text), encoding: 'utf-8' }
  } catch {
    try {
      const text = new TextDecoder('gb18030', { fatal: false }).decode(buf)
      return { text: stripBom(text), encoding: 'gb18030' }
    } catch {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(buf)
      return { text: stripBom(text), encoding: 'utf-8' }
    }
  }
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function controlRatio(text) {
  if (text.length === 0) return 0
  let controls = 0
  let total = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)
    total++
    if (code === 0) return 1
    // Allow tab, LF, CR and form feed; count other C0 controls and DEL.
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d && code !== 0x0c) || code === 0x7f) {
      controls++
    }
  }
  return total === 0 ? 0 : controls / total
}

/**
 * Heuristic binary check for an upload declared as txt/md/csv. UTF-16 BOMs are
 * honoured first (UTF-16 text legitimately contains NUL bytes).
 */
export function looksBinary(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  if (buf.length === 0) return false
  const sample = buf.subarray(0, SAMPLE_BYTES)
  const utf16 = hasUtf16Bom(sample)
  if (utf16) {
    const even = sample.length - (sample.length % 2)
    const text = new TextDecoder(utf16, { fatal: false }).decode(sample.subarray(2, even))
    return controlRatio(text) > 0.1
  }
  const body = hasUtf8Bom(sample) ? sample.subarray(3) : sample
  for (const byte of body) {
    if (byte === 0) return true
  }
  const { text } = decodeText(body)
  return controlRatio(text) > 0.1
}

/** Throw 415 when a text upload looks binary. */
export function assertTextContent(buffer) {
  if (looksBinary(buffer)) fail('unsupported_type', '文件内容不是可识别的文本')
}

function normalizeExtractedText(text) {
  return stripBom(text)
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
}

/**
 * Extract plain text for a text format. Binary formats return null (they are
 * deferred to phase 2). Decoding never executes or shells out.
 * @returns {{text: string, encoding: string} | null}
 */
export function extractText(ext, buffer) {
  if (ext !== 'txt' && ext !== 'md' && ext !== 'csv') return null
  const { text, encoding } = decodeText(buffer)
  return { text: normalizeExtractedText(text), encoding }
}

/**
 * Split text into ~target-character chunks. Lines are kept together when
 * avoidable; over-long lines are hard-split. Line numbers are 1-based and
 * inclusive for each chunk.
 * @returns {{chunkNo: number, lineStart: number, lineEnd: number, text: string}[]}
 */
export function chunkText(text, target = CHUNK_TARGET) {
  if (typeof text !== 'string' || text.trim().length === 0) return []
  const limit = Math.max(64, Math.floor(target))
  // A single trailing newline terminates the last line; it does not start a
  // new one. Interior blank lines are kept, so line numbers are 1-based and
  // match what an editor shows.
  const lines = text.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  const chunks = []
  let cur = []
  let curStart = 1
  let curEnd = 1
  let curLen = 0

  const flush = () => {
    if (cur.length === 0) return
    chunks.push({ chunkNo: chunks.length, lineStart: curStart, lineEnd: curEnd, text: cur.join('\n') })
    cur = []
    curLen = 0
  }
  const pushPiece = (piece, lineNo) => {
    chunks.push({ chunkNo: chunks.length, lineStart: lineNo, lineEnd: lineNo, text: piece })
  }
  const startLine = (line, lineNo) => {
    curStart = lineNo
    curEnd = lineNo
    cur = [line]
    curLen = line.length
  }

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1
    let line = lines[i]
    while (line.length > limit) {
      flush()
      const end = safeSliceEnd(line, limit)
      const piece = line.slice(0, end)
      pushPiece(piece, lineNo)
      line = line.slice(end)
    }
    if (cur.length === 0) {
      startLine(line, lineNo)
    } else if (curLen + 1 + line.length > limit) {
      flush()
      startLine(line, lineNo)
    } else {
      cur.push(line)
      curLen += 1 + line.length
      curEnd = lineNo
    }
  }
  flush()
  return chunks
}

/** First ~1500 UTF-16 units of derived text (never throws). */
export function excerptOf(text, max = 1500) {
  if (typeof text !== 'string' || text.length === 0) return ''
  return safeSliceEnd(text, max) === text.length ? text : text.slice(0, safeSliceEnd(text, max))
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Return non-overlapping matches of a term (Unicode-aware, case-insensitive). */
export function findTermMatches(text, term) {
  if (!term || !text) return []
  let re
  try {
    re = new RegExp(escapeRegExp(term), 'giu')
  } catch {
    return []
  }
  const matches = []
  let m
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++
      continue
    }
    matches.push({ start: m.index, end: m.index + m[0].length })
    if (matches.length > 5000) break
  }
  return matches
}

/** Best chunk for a set of query terms: most distinct terms, then earliest. */
export function pickBestChunk(chunks, terms) {
  let best = null
  for (const chunk of chunks) {
    let hits = 0
    for (const term of terms) {
      if (findTermMatches(chunk.text, term).length > 0) hits++
    }
    if (hits === 0) continue
    if (best === null || hits > best.hits || (hits === best.hits && chunk.chunkNo < best.chunk.chunkNo)) {
      best = { chunk, hits }
    }
  }
  return best
}

/**
 * Build a snippet around the best match with `[[`/`]]` markers around every
 * query term occurrence inside the window. Never returns HTML.
 */
export function buildSnippet(text, terms, { before = 60, after = 140 } = {}) {
  if (!text || !terms || terms.length === 0) return null
  const perTerm = terms.map((term) => ({ term, matches: findTermMatches(text, term) }))
  let anchor = null
  for (const { matches } of perTerm) {
    if (matches.length > 0) {
      anchor = matches[0]
      break
    }
  }
  if (anchor === null) return null
  let start = Math.max(0, anchor.start - before)
  let end = Math.min(text.length, anchor.end + after)
  // Do not slice a surrogate pair in half.
  if (start > 0) {
    const code = text.charCodeAt(start)
    if (code >= 0xdc00 && code <= 0xdfff) start--
  }
  if (end < text.length) {
    const code = text.charCodeAt(end - 1)
    if (code >= 0xd800 && code <= 0xdbff) end++
  }
  const intervals = []
  for (const { matches } of perTerm) {
    for (const match of matches) {
      if (match.end <= start || match.start >= end) continue
      intervals.push({ start: Math.max(start, match.start), end: Math.min(end, match.end) })
    }
  }
  intervals.sort((a, b) => a.start - b.start || b.end - a.end)
  const merged = []
  for (const interval of intervals) {
    const last = merged[merged.length - 1]
    if (last && interval.start <= last.end) {
      if (interval.end > last.end) last.end = interval.end
    } else {
      merged.push({ ...interval })
    }
  }
  let out = start > 0 ? '…' : ''
  let pos = start
  for (const interval of merged) {
    if (interval.start > pos) out += text.slice(pos, interval.start)
    out += `[[${text.slice(interval.start, interval.end)}]]`
    pos = interval.end
  }
  out += text.slice(pos, end)
  if (end < text.length) out += '…'
  return out
}

export { SAMPLE_BYTES, CHUNK_TARGET }
