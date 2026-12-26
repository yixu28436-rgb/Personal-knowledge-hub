/**
 * Live-broker checks, opt-in only.
 *
 * Set PKH_LIVE_URL to a running Harness Web base URL (e.g. http://127.0.0.1:3080)
 * to verify that the real Connection `/api` bridge rejects requests to the
 * `/api/pkh/*` routes before they reach the plugin.  No credentials are ever
 * read, guessed from disk, or embedded: this test only sends absent/forged
 * credentials and a bad Origin, and asserts 401/403 with no RPC envelope.
 *
 * Without PKH_LIVE_URL the test is skipped so the default suite is offline.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const LIVE_URL = (process.env.PKH_LIVE_URL || '').trim().replace(/\/+$/, '');
const skip = LIVE_URL ? false : 'set PKH_LIVE_URL to run live /api broker checks';
const TIMEOUT_MS = 8000;

function liveFetch(url, init = {}) {
  return fetch(url, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

test('live /api/pkh/* routes reject unauthenticated, forged-credential and bad-Origin requests', { skip, timeout: 60_000 }, async () => {
  const cases = [
    {
      label: 'rpc without credentials',
      url: `${LIVE_URL}/api/pkh/rpc`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: 'settings.get', payload: {} }),
      },
    },
    {
      label: 'rpc with forged bearer + cookie',
      url: `${LIVE_URL}/api/pkh/rpc`,
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer forged-owner-token',
          cookie: 'dsh_session=forged; dsh_auth=forged',
        },
        body: JSON.stringify({ endpoint: 'settings.get', payload: {} }),
      },
    },
    {
      label: 'rpc with forged cookie only',
      url: `${LIVE_URL}/api/pkh/rpc`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: 'dsh_session=forged' },
        body: JSON.stringify({ endpoint: 'overview.get', payload: {} }),
      },
    },
    {
      label: 'rpc with a foreign Origin',
      url: `${LIVE_URL}/api/pkh/rpc`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
        body: JSON.stringify({ endpoint: 'settings.get', payload: {} }),
      },
    },
    {
      label: 'file download without credentials',
      url: `${LIVE_URL}/api/pkh/file?id=any`,
      init: { method: 'GET' },
    },
    {
      label: 'file download with forged bearer',
      url: `${LIVE_URL}/api/pkh/file?id=any`,
      init: { method: 'GET', headers: { authorization: 'Bearer forged-owner-token' } },
    },
    {
      label: 'import without credentials',
      url: `${LIVE_URL}/api/pkh/import?name=probe.txt`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: Buffer.from('probe body\n'),
      },
    },
    {
      label: 'import with forged cookie',
      url: `${LIVE_URL}/api/pkh/import?name=probe.txt`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', cookie: 'dsh_session=forged' },
        body: Buffer.from('probe body\n'),
      },
    },
  ];

  for (const { label, url, init } of cases) {
    let res;
    try {
      res = await liveFetch(url, init);
    } catch (error) {
      assert.fail(`${label}: could not reach live Harness at ${LIVE_URL}: ${error.message}`);
    }
    const text = await res.text();
    assert.ok([401, 403].includes(res.status), `${label}: expected 401/403 from the /api bridge, got HTTP ${res.status}: ${text.slice(0, 200)}`);
    assert.equal(res.status === 200, false, `${label}: must never reach the plugin route`);
    // No RPC/file/import payload or error envelope may leak past the bridge.
    assert.equal(text.includes('"ok"'), false, `${label}: RPC envelope leaked: ${text.slice(0, 200)}`);
    assert.equal(text.includes('dataDir'), false, `${label}: settings payload leaked: ${text.slice(0, 200)}`);
    assert.equal(text.includes('Personal Knowledge Hub'), false, `${label}: plugin payload leaked`);
    assert.equal(text.includes('document'), false, `${label}: document payload leaked`);
    // The bridge's rejection is a plain text status, not a JSON envelope.
    assert.equal(/application\/json/i.test(res.headers.get('content-type') || ''), false, `${label}: unexpected JSON content-type`);
  }

  // A valid API path under /api that does not exist is also guarded (no route
  // enumeration before authentication).
  const unknown = await liveFetch(`${LIVE_URL}/api/pkh/not-a-route`, { method: 'GET' });
  const unknownText = await unknown.text();
  assert.ok([401, 403, 404].includes(unknown.status), `unknown /api/pkh route: HTTP ${unknown.status}`);
  assert.equal(unknownText.includes('"ok"'), false);
});
