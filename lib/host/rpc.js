/**
 * JSON-RPC endpoint dispatch for the `/pkh` channel.
 *
 * The generic channel authenticates the transport but does NOT enforce owner
 * access, so the owner check is the very first thing this handler does. Every
 * path returns the envelope `{ok:true,value}` or `{ok:false,error}`; handler
 * exceptions are converted to a generic `internal_error` and logged without
 * payload or document content.
 */
import { PkhError, fail, isPlainObject, requireId } from './util.js'

export const ENDPOINT_NAMES = Object.freeze([
  'overview.get',
  'documents.list',
  'documents.get',
  'documents.update',
  'documents.trash',
  'documents.restore',
  'documents.purge.request',
  'documents.purge.confirm',
  'documents.retryExtract',
  'folders.list',
  'folders.create',
  'folders.update',
  'folders.delete',
  'categories.list',
  'categories.create',
  'categories.update',
  'categories.delete',
  'tags.list',
  'tags.create',
  'tags.rename',
  'tags.delete',
  'settings.get',
  'maintenance.rebuildIndex',
])

const ROUTES = {
  'overview.get': (core) => core.overview(),
  'documents.list': (core, payload) => core.listDocuments(payload),
  'documents.get': (core, payload) => core.getDetail(requireId(payload.id, '文档 ID')),
  'documents.update': (core, payload) => core.updateDocument(payload),
  'documents.trash': (core, payload) => core.trashDocument(payload),
  'documents.restore': (core, payload) => core.restoreDocument(payload),
  'documents.purge.request': (core, payload) => core.requestPurge(payload),
  'documents.purge.confirm': (core, payload) => core.confirmPurge(payload),
  'documents.retryExtract': (core, payload) => core.retryExtract(payload),
  'folders.list': (core) => ({ folders: core.listFolders() }),
  'folders.create': (core, payload) => core.createFolder(payload),
  'folders.update': (core, payload) => core.updateFolder(payload),
  'folders.delete': (core, payload) => core.deleteFolder(payload),
  'categories.list': (core) => ({ categories: core.listCategories() }),
  'categories.create': (core, payload) => core.createCategory(payload),
  'categories.update': (core, payload) => core.updateCategory(payload),
  'categories.delete': (core, payload) => core.deleteCategory(payload),
  'tags.list': (core) => ({ tags: core.listTags() }),
  'tags.create': (core, payload) => core.createTag(payload),
  'tags.rename': (core, payload) => core.renameTag(payload),
  'tags.delete': (core, payload) => core.deleteTag(payload),
  'settings.get': (core) => core.settingsGet(),
  'maintenance.rebuildIndex': (core) => core.rebuildIndex(),
}

function errorEnvelope(code, message, details) {
  const error = { code, message }
  if (details !== undefined) error.details = details
  return { ok: false, error }
}

export function createRpcHandler(core) {
  /**
   * @param {string} endpoint e.g. `documents.list`
   * @param {object} payload JSON payload
   * @param {AbortSignal} signal transport signal (unused; DB work is sync)
   * @param {{principal?: {kind?: string}}} peer authenticated peer
   */
  return async function rpcHandler(endpoint, payload, signal, peer) {
    // Accept a peer passed in the signal position only for direct unit-test
    // ergonomics; the transport always uses the fourth argument.
    if (peer === undefined && signal && typeof signal === 'object' && signal.principal !== undefined) {
      peer = signal
    }
    if (!peer || !peer.principal || peer.principal.kind !== 'owner') {
      return errorEnvelope('forbidden', '仅限本机所有者访问知识中心')
    }
    try {
      if (typeof endpoint !== 'string' || endpoint.length === 0) fail('unknown_endpoint', '未知的接口')
      const route = Object.prototype.hasOwnProperty.call(ROUTES, endpoint) ? ROUTES[endpoint] : undefined
      if (!route) fail('unknown_endpoint', '未知的接口')
      let body = payload
      if (body === undefined || body === null) body = {}
      if (!isPlainObject(body)) fail('bad_request', '请求参数必须是对象')
      const value = await route(core, body)
      return { ok: true, value }
    } catch (error) {
      if (error instanceof PkhError) {
        return errorEnvelope(error.code, error.message, error.details)
      }
      try {
        const label = typeof endpoint === 'string' ? endpoint.slice(0, 80) : 'invalid-endpoint'
        const message = error && typeof error.message === 'string' ? error.message.slice(0, 300) : 'unknown error'
        core.logger.error('知识中心 RPC 处理失败', label, error?.code ?? error?.name ?? 'Error', message)
      } catch {
        /* logging must never mask the generic error */
      }
      return errorEnvelope('internal_error', '服务器内部错误，请稍后重试')
    }
  }
}
