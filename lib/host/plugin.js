/**
 * Cordis host plugin surface for Personal Knowledge Hub.
 *
 * All data transport uses Connection's exact Fetch routes under `/api`:
 *   POST /api/pkh/rpc     JSON RPC envelope (metadata)
 *   POST /api/pkh/import  streaming raw upload
 *   GET  /api/pkh/file    authenticated raw download
 *
 * Connection's `/api` bridge performs browser/API authentication and the
 * owner-only check before a route runs. The generic `connection.rpc.handle()`
 * channel is deliberately not used: its route registration requires the
 * caller's shadow context to inject `webServer`, which is brittle for a local
 * linked plugin and unnecessary when a dedicated authenticated route exists.
 */
import { createApp } from './app.js'

export const inject = ['connection']

const RPC_PATH = '/api/pkh/rpc'
const IMPORT_PATH = '/api/pkh/import'
const FILE_PATH = '/api/pkh/file'
const OWNER_PEER = Object.freeze({ principal: Object.freeze({ kind: 'owner' }) })
const NO_STORE = Object.freeze({ 'cache-control': 'no-store' })
const JSON_TYPE = 'application/json; charset=utf-8'

function badEnvelope(code, message) {
  return { ok: false, error: { code, message } }
}

function createRpcRequestHandler(app) {
  return async function rpcRequest(request) {
    let body
    try {
      body = await request.json()
    } catch {
      return new Response(JSON.stringify(badEnvelope('bad_request', '请求格式无效')), {
        status: 400,
        headers: { ...NO_STORE, 'content-type': JSON_TYPE },
      })
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return new Response(JSON.stringify(badEnvelope('bad_request', '请求格式无效')), {
        status: 400,
        headers: { ...NO_STORE, 'content-type': JSON_TYPE },
      })
    }
    // The `/api` bridge has already authenticated this request and restricted
    // exact routes to owner peers. The handler still applies its own owner
    // guard so direct unit tests can prove a non-owner is refused.
    const result = await app.rpcHandler(body.endpoint, body.payload, request.signal, OWNER_PEER)
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { ...NO_STORE, 'content-type': JSON_TYPE },
    })
  }
}

export function apply(ctx, config) {
  let app
  try {
    app = createApp({ ctx, config })
  } catch (error) {
    const message = error && typeof error.message === 'string' ? error.message : String(error)
    // createApp already adds the startup prefix; do not repeat it.
    throw message.startsWith('Personal Knowledge Hub 启动失败：') ? error : new Error(`Personal Knowledge Hub 启动失败：${message}`, { cause: error })
  }

  const disposers = []
  const remember = (value) => {
    if (typeof value === 'function') disposers.push(value)
    else if (value && typeof value.then === 'function') disposers.push(() => value)
    return value
  }
  const cleanup = () => {
    for (const dispose of disposers.reverse()) {
      try {
        const result = dispose()
        if (result && typeof result.then === 'function') result.catch(() => {})
      } catch {
        /* best-effort cleanup of partial registration */
      }
    }
    try {
      const stopping = app.stop()
      if (stopping && typeof stopping.then === 'function') stopping.catch(() => {})
    } catch {
      /* best-effort shutdown */
    }
  }

  try {
    // Each registration owns an effect on this plugin's fiber and is removed
    // automatically on unload. Unavailable services fail activation loudly.
    remember(
      ctx.connection.fetch.register({
        path: RPC_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: createRpcRequestHandler(app),
      }),
    )
    remember(
      ctx.connection.fetch.register({
        path: IMPORT_PATH,
        methods: ['POST'],
        requestBody: 'streaming',
        fetch: (request) => app.importRequest(request),
      }),
    )
    remember(
      ctx.connection.fetch.register({
        path: FILE_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: (request) => app.fileRequest(request),
      }),
    )
    if (ctx && typeof ctx.effect === 'function') {
      ctx.effect(() => cleanup, 'personal-knowledge-hub: lifecycle')
    } else {
      disposers.push(cleanup)
    }
  } catch (error) {
    cleanup()
    const message = error && typeof error.message === 'string' ? error.message : String(error)
    throw message.startsWith('Personal Knowledge Hub 启动失败：') ? error : new Error(`Personal Knowledge Hub 启动失败：${message}`, { cause: error })
  }

  return app
}
