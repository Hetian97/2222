'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  parseXinchaoServiceTokenFromEnv,
  normalizeXinchaoHeartbeatBody,
  sanitizeXinchaoNowPayload,
  requestXinchaoJson
} = require('./xinchao-client');

(async () => {
  const token = 'a'.repeat(64);
  assert.equal(parseXinchaoServiceTokenFromEnv(`SERVICE_TOKEN=${token}\n`), token);
  assert.equal(parseXinchaoServiceTokenFromEnv(`SERVICE_TOKEN="${token}"\n`), token);
  assert.equal(parseXinchaoServiceTokenFromEnv(`SERVICE_TOKEN='${token}'\n`), token);
  assert.throws(() => parseXinchaoServiceTokenFromEnv('PORT=18110\n'), /SERVICE_TOKEN/);

  assert.deepEqual(
    normalizeXinchaoHeartbeatBody({
      session_id: ' ephone-chat-1 ',
      event_id: ' ephone-evt-1 ',
      prompt: 'must not be forwarded',
      content: 'must not be forwarded'
    }),
    {
      ok: true,
      value: {
        session_id: 'ephone-chat-1',
        event_id: 'ephone-evt-1'
      }
    }
  );
  assert.equal(normalizeXinchaoHeartbeatBody(null).ok, false);
  assert.equal(normalizeXinchaoHeartbeatBody({ session_id: 's' }).ok, false);
  assert.equal(normalizeXinchaoHeartbeatBody({ session_id: 's', event_id: 'x'.repeat(121) }).ok, false);
  assert.equal(normalizeXinchaoHeartbeatBody({ session_id: 's\u0001x', event_id: 'e' }).ok, false);

  const now = sanitizeXinchaoNowPayload({
    ok: true,
    text: '【心潮·此刻】\n情绪：平静',
    digest: 'digest-1',
    revision: 7,
    generatedAt: '2027-01-02T08:00:00.000Z',
    memoryCause: 'should not escape',
    pendingAwareness: { secret: 'should not escape' }
  });
  assert.deepEqual(now, {
    ok: true,
    text: '【心潮·此刻】\n情绪：平静',
    digest: 'digest-1',
    revision: 7,
    generatedAt: '2027-01-02T08:00:00.000Z'
  });
  assert.deepEqual(sanitizeXinchaoNowPayload({ ok: false, text: 'bad', reason: 'stale' }), {
    ok: false,
    text: '',
    digest: '',
    revision: 0,
    generatedAt: ''
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xinchao-proxy-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, `SERVICE_TOKEN=${token}\n`, { mode: 0o600 });
  let seen = null;
  const fakeFetch = async (url, options) => {
    seen = { url, options };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, text: '【心潮·此刻】', revision: 1 })
    };
  };
  const result = await requestXinchaoJson(
    '/v1/now',
    {
      envFile,
      baseUrl: 'http://127.0.0.1:18110/'
    },
    fakeFetch
  );
  assert.equal(seen.url, 'http://127.0.0.1:18110/v1/now');
  assert.equal(seen.options.headers.Authorization, `Bearer ${token}`);
  assert.equal(seen.options.signal instanceof AbortSignal, true);
  assert.equal(result.ok, true);
  assert.equal(result.data.ok, true);
  fs.rmSync(dir, { recursive: true, force: true });

  console.log('test-xinchao-proxy passed');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
