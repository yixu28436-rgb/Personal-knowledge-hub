// Client data layer: generic RPC calls and the raw-body file upload.
// Only same-origin relative routes are used; no external network access.

const UPLOAD_ROUTE = 'api/pkh/import';
const FILE_ROUTE = 'api/pkh/file';
const RPC_ROUTE = 'api/pkh/rpc';

function createApi(ctx) {
  // Metadata calls use one authenticated same-origin JSON endpoint, so the
  // browser does not need a custom RPC channel or a private connection handle.
  async function call(endpoint, payload, signal) {
    let response;
    try {
      response = await fetch(RPC_ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint, payload: payload || {} }),
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
      });
    } catch (error) {
      if (isAbortFailure(error, signal)) throw error;
      const failure = new Error('TRANSPORT');
      failure.code = 'transport';
      failure.cause = error;
      throw failure;
    }
    let result = null;
    try {
      result = await response.json();
    } catch (error) {
      result = null;
    }
    if (!response.ok) {
      const message = response.status === 401
        ? '登录状态已失效，请刷新 Harness 页面后重试'
        : response.status === 403
          ? '当前会话无权访问知识中心'
          : '';
      const failure = new Error(message || '知识中心接口暂不可用');
      failure.code = response.status === 401 ? 'unauthorized' : response.status === 403 ? 'forbidden' : 'transport';
      throw failure;
    }
    if (result && result.ok === true) return result.value;
    const info = result && result.error && typeof result.error === 'object' ? result.error : {};
    const failure = new Error(typeof info.message === 'string' && info.message ? info.message : '');
    failure.code = typeof info.code === 'string' && info.code ? info.code : 'unknown';
    failure.details = info.details === undefined ? null : info.details;
    throw failure;
  }

  return { call };
}

function uploadUrlFor(file, folderId) {
  const query = [`name=${encodeURIComponent(file.name)}`];
  if (folderId) query.push(`folderId=${encodeURIComponent(folderId)}`);
  const lastModified = Number(file.lastModified);
  if (Number.isFinite(lastModified) && lastModified > 0) {
    query.push(`lastModified=${Math.trunc(lastModified)}`);
  }
  return `${UPLOAD_ROUTE}?${query.join('&')}`;
}

async function uploadFile(file, folderId, signal) {
  const lastModified = Number(file.lastModified);
  const hasLastModified = Number.isFinite(lastModified) && lastModified > 0;
  // Relative same-origin route only; raw binary body, never multipart.
  const response = await fetch(
    'api/pkh/import?name=' + encodeURIComponent(file.name) +
      (folderId ? '&folderId=' + encodeURIComponent(folderId) : '') +
      (hasLastModified ? '&lastModified=' + Math.trunc(lastModified) : ''),
    {
      method: 'POST',
      body: file,
      headers: { 'content-type': 'application/octet-stream' },
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    },
  );
  let body = null;
  try {
    body = await response.json();
  } catch (error) {
    body = null;
  }
  return { ok: response.ok, status: response.status, body };
}

function downloadUrlFor(detail, id) {
  if (detail && typeof detail.downloadUrl === 'string' && detail.downloadUrl.indexOf(`${FILE_ROUTE}?`) === 0) {
    return detail.downloadUrl;
  }
  return `${FILE_ROUTE}?id=${encodeURIComponent(String(id))}`;
}

function errMessage(t, error) {
  if (!error) return t('error.unknown');
  if (error.code === 'rpc_unavailable') return t('error.rpcUnavailable');
  if (error.code === 'transport') {
    const cause = error.cause && error.cause.message ? String(error.cause.message) : '';
    if (cause) return t('error.transport', { message: cause });
    if (typeof error.message === 'string' && error.message && error.message !== 'TRANSPORT') {
      return error.message;
    }
    return t('error.transport', { message: t('error.unknown') });
  }
  if (typeof error.message === 'string' && error.message.trim()) return error.message;
  return t('error.unknown');
}
