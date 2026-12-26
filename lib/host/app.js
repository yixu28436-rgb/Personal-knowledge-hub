/**
 * Public host factory for Personal Knowledge Hub.
 *
 * `createApp({ ctx, config })` is synchronous: it creates the data root, opens
 * and migrates SQLite, seeds presets on a fresh database, recovers interrupted
 * extraction and starts the background FIFO (which begins on a later macrotask,
 * so import responses are never blocked). It does not require a real Cordis
 * context; `ctx` is only used for logging. Tests drive the returned handlers
 * directly.
 */
import { createCore } from './core.js'
import { createRpcHandler } from './rpc.js'
import { createHttpHandlers } from './http.js'

export function createApp({ ctx, config } = {}) {
  let core
  try {
    core = createCore({ ctx, config })
  } catch (error) {
    const message = error && typeof error.message === 'string' ? error.message : String(error)
    throw new Error(`Personal Knowledge Hub 启动失败：${message}`, { cause: error })
  }
  const rpcHandler = createRpcHandler(core)
  const { importRequest, fileRequest } = createHttpHandlers(core)

  return {
    // canonical API
    rpcHandler,
    importRequest,
    fileRequest,
    stop: core.stop,
    whenIdle: core.whenIdle,
    dataDir: core.dataDir,
    // aliases used by the contract/tests
    rpc: rpcHandler,
    importFile: importRequest,
    download: fileRequest,
    drain: core.whenIdle,
    // introspection for tests / maintenance
    db: core.db,
    limits: core.limits,
    core,
  }
}
