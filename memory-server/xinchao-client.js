'use strict';

const fs = require('node:fs');

const DEFAULT_XINCHAO_URL = 'http://127.0.0.1:18110';
const DEFAULT_XINCHAO_ENV_FILE = '/root/xinchao/.env';
const DEFAULT_TIMEOUT_MS = 2500;
const MAX_ID_LENGTH = 120;

function getXinchaoBaseUrl(env = process.env) {
  const raw = String(env.XINCHAO_URL || DEFAULT_XINCHAO_URL).trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('XINCHAO_URL is not a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('XINCHAO_URL must use http or https');
  }
  return raw;
}

function parseXinchaoServiceTokenFromEnv(envText) {
  if (typeof envText !== 'string') {
    throw new Error('Xinchao env file is not readable');
  }
  const match = envText.match(/^\s*SERVICE_TOKEN\s*=\s*(.*?)\s*$/m);
  let token = match ? match[1].trim() : '';
  if (
    token.length >= 2 &&
    ((token.startsWith('"') && token.endsWith('"')) ||
      (token.startsWith("'") && token.endsWith("'")))
  ) {
    token = token.slice(1, -1);
  }
  if (!token) {
    throw new Error('Xinchao SERVICE_TOKEN is missing');
  }
  if (/[\r\n\u0000]/.test(token)) {
    throw new Error('Xinchao SERVICE_TOKEN has an invalid format');
  }
  return token;
}

function getXinchaoServiceToken(envFile = process.env.XINCHAO_ENV_FILE || DEFAULT_XINCHAO_ENV_FILE) {
  return parseXinchaoServiceTokenFromEnv(fs.readFileSync(envFile, 'utf8'));
}

function normalizeXinchaoHeartbeatBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'heartbeat body must be a JSON object' };
  }

  const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
  const eventId = typeof body.event_id === 'string' ? body.event_id.trim() : '';

  if (!sessionId) {
    return { ok: false, error: 'session_id is required' };
  }
  if (sessionId.length > MAX_ID_LENGTH) {
    return { ok: false, error: 'session_id is too long' };
  }
  if (!eventId) {
    return { ok: false, error: 'event_id is required' };
  }
  if (eventId.length > MAX_ID_LENGTH) {
    return { ok: false, error: 'event_id is too long' };
  }
  if (/[\u0000-\u001f\u007f]/.test(sessionId + eventId)) {
    return { ok: false, error: 'heartbeat identifiers contain control characters' };
  }

  // 只转发这两个不透明标识。即使调用方多传了 prompt/message/content，
  // 也不会越过 memory-server 到达心潮。
  return {
    ok: true,
    value: {
      session_id: sessionId,
      event_id: eventId
    }
  };
}

function sanitizeXinchaoNowPayload(payload) {
  const source = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const ok = source.ok === true;
  const revision = Number(source.revision);
  return {
    ok,
    text: ok && typeof source.text === 'string' ? source.text : '',
    digest: ok && typeof source.digest === 'string' ? source.digest : '',
    revision: Number.isFinite(revision) ? revision : 0,
    generatedAt: ok && typeof source.generatedAt === 'string' ? source.generatedAt : ''
  };
}

async function requestXinchaoJson(upstreamPath, options = {}, fetchImpl = globalThis.fetch) {
  const {
    method = 'GET',
    body = null,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    envFile = process.env.XINCHAO_ENV_FILE || DEFAULT_XINCHAO_ENV_FILE,
    baseUrl = getXinchaoBaseUrl()
  } = options;

  const url = new URL(upstreamPath, baseUrl.replace(/\/+$/, '') + '/').toString();
  const token = getXinchaoServiceToken(envFile);
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetchImpl(url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs)
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return {
    status: Number(response.status) || 0,
    ok: response.ok === true,
    data
  };
}

module.exports = {
  getXinchaoBaseUrl,
  parseXinchaoServiceTokenFromEnv,
  getXinchaoServiceToken,
  normalizeXinchaoHeartbeatBody,
  sanitizeXinchaoNowPayload,
  requestXinchaoJson
};
