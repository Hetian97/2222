'use strict';

const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');

const {
  normalizeXinchaoInteractionBody,
  sanitizeXinchaoInteractionPayload,
  sanitizeXinchaoContextPayload,
  requestXinchaoJson
} = require('./xinchao-client');

const HOST = process.env.XINCHAO_INTERACTION_HOST || '127.0.0.1';
const PORT = Number(process.env.XINCHAO_INTERACTION_PORT || 18113);
const INTERACTION_PATH = '/xinchao/interaction';
const CONTEXT_PATH = '/xinchao/context';
const CONTEXT_MAX_TOKENS = Math.max(
  200,
  Math.min(1600, Number(process.env.XINCHAO_CONTEXT_MAX_TOKENS || 800))
);
const MEMORY_TOKEN_FILE = process.env.MEMORY_API_TOKEN_FILE || '/root/memory-server/.memory-api-token';
const MAX_BODY_BYTES = 8 * 1024;

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...corsHeaders()
  });
  res.end(JSON.stringify(data, null, 2));
}

function getMemoryToken() {
  try {
    return fs.readFileSync(MEMORY_TOKEN_FILE, 'utf8').trim();
  } catch {
    return '';
  }
}

function hasValidMemoryToken(req) {
  const expected = getMemoryToken();
  if (!expected) return false;
  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const supplied = Buffer.from(match[1].trim());
  const expectedBuffer = Buffer.from(expected);
  return supplied.length === expectedBuffer.length && crypto.timingSafeEqual(supplied, expectedBuffer);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const error = new Error('request body is too large');
        error.code = 'BODY_TOO_LARGE';
        reject(error);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (total > MAX_BODY_BYTES) return;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        if (!text.trim()) throw new Error('empty body');
        resolve(JSON.parse(text));
      } catch (error) {
        const invalid = new Error('Invalid JSON body');
        invalid.code = 'INVALID_JSON';
        reject(invalid);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const isInteraction = url.pathname === INTERACTION_PATH;
    const isContext = url.pathname === CONTEXT_PATH;
    if (!isInteraction && !isContext) {
      sendJson(res, 404, { ok: false, error: 'Not found' });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...corsHeaders(),
        'Access-Control-Max-Age': '600'
      });
      res.end();
      return;
    }
    if (!hasValidMemoryToken(req)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }

    if (isContext) {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET, OPTIONS');
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }
      const sessionId = 'ephone-ctx-' + crypto.randomUUID();
      const query = new URLSearchParams({
        session_id: sessionId,
        mode: 'session_start',
        max_tokens: String(CONTEXT_MAX_TOKENS)
      });
      const result = await requestXinchaoJson('/v1/context?' + query.toString(), { method: 'GET' });
      if (!result.ok) throw new Error('xinchao HTTP ' + result.status);
      if (!result.data || typeof result.data !== 'object') {
        throw new Error('xinchao returned an invalid response');
      }
      sendJson(res, 200, sanitizeXinchaoContextPayload(result.data));
      return;
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    const body = await readJsonBody(req);
    const normalized = normalizeXinchaoInteractionBody(body);
    if (!normalized.ok) {
      sendJson(res, 400, { ok: false, error: normalized.error });
      return;
    }

    const result = await requestXinchaoJson('/v1/conversation-event', {
      method: 'POST',
      body: normalized.value
    });
    if (!result.ok) throw new Error('xinchao HTTP ' + result.status);
    if (!result.data || typeof result.data !== 'object') {
      throw new Error('xinchao returned an invalid response');
    }
    sendJson(res, 200, sanitizeXinchaoInteractionPayload(result.data));
  } catch (error) {
    if (error && error.code === 'BODY_TOO_LARGE') {
      sendJson(res, 413, { ok: false, error: 'Request body is too large' });
      return;
    }
    if (error && error.code === 'INVALID_JSON') {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      return;
    }
    console.warn('[xinchao-interaction] proxy failed:', error && error.message ? error.message : error);
    sendJson(res, 503, { ok: false, error: 'Xinchao unavailable' });
  }
});

server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.listen(PORT, HOST, () => {
  console.log(`Xinchao sidecar listening on http://${HOST}:${PORT}${INTERACTION_PATH} and ${CONTEXT_PATH}`);
});
