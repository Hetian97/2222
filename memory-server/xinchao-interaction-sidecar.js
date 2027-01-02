'use strict';

const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const {
  normalizeXinchaoInteractionBody,
  sanitizeXinchaoInteractionPayload,
  sanitizeXinchaoContextPayload,
  requestXinchaoJson
} = require('./xinchao-client');

const {
  XinchaoNotificationQueue,
  readSettingsFile,
  writeSettingsFile,
  writeRawEnvFile,
  readUsageFile,
  sanitizeSettingsInput,
  ensureLocalSecrets,
  reserveQuota,
  buildEnvUpdates,
  updateEnvFile,
  buildProviderChatUrl,
  buildStatus,
  timingSafeStringEqual
} = require('./xinchao-control');

const HOST = process.env.XINCHAO_INTERACTION_HOST || '127.0.0.1';
const PORT = Number(process.env.XINCHAO_INTERACTION_PORT || 18113);
const INTERACTION_PATH = '/xinchao/interaction';
const CONTEXT_PATH = '/xinchao/context';
const SETTINGS_PATH = '/xinchao/settings';
const NOTIFICATIONS_PATH = '/xinchao/notifications';
const CONTEXT_MAX_TOKENS = Math.max(
  200,
  Math.min(1600, Number(process.env.XINCHAO_CONTEXT_MAX_TOKENS || 800))
);
const MEMORY_TOKEN_FILE = process.env.MEMORY_API_TOKEN_FILE || '/root/memory-server/.memory-api-token';
const CONTROL_SETTINGS_FILE = process.env.XINCHAO_CONTROL_SETTINGS_FILE || '/root/xinchao/ephone-model-settings.json';
const CONTROL_USAGE_FILE = process.env.XINCHAO_CONTROL_USAGE_FILE || '/root/xinchao/ephone-model-usage.json';
const XINCHAO_ENV_FILE = process.env.XINCHAO_ENV_FILE || '/root/xinchao/.env';
const ENV_BACKUP_DIR = process.env.XINCHAO_ENV_BACKUP_DIR || '/root/xinchao/env-backups';
const XINCHAO_HEALTH_URL = process.env.XINCHAO_HEALTH_URL || 'http://127.0.0.1:18110/health';
const PM2_BIN = process.env.PM2_BIN || '/usr/bin/pm2';
const MAX_BODY_BYTES = 8 * 1024;
const SETTINGS_MAX_BODY_BYTES = 16 * 1024;
const BARK_MAX_BODY_BYTES = 16 * 1024;
const MODEL_MAX_BODY_BYTES = 128 * 1024;
const MODEL_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;
const MODEL_UPSTREAM_TIMEOUT_MS = Math.max(
  1000,
  Math.min(28000, Number(process.env.XINCHAO_MODEL_UPSTREAM_TIMEOUT_MS || 28000))
);
const notificationQueue = new XinchaoNotificationQueue();

let settingsWriteQueue = Promise.resolve();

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
  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  return Boolean(match) && timingSafeStringEqual(match[1].trim(), getMemoryToken());
}

function getBearerToken(req) {
  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let rejected = false;
    req.on('data', (chunk) => {
      if (rejected) return;
      total += chunk.length;
      if (total > maxBytes) {
        rejected = true;
        const error = new Error('request body is too large');
        error.code = 'BODY_TOO_LARGE';
        reject(error);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        if (!text.trim()) throw new Error('empty body');
        resolve(JSON.parse(text));
      } catch {
        const invalid = new Error('Invalid JSON body');
        invalid.code = 'INVALID_JSON';
        reject(invalid);
      }
    });
    req.on('error', reject);
  });
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function restartXinchaoAndWait() {
  return new Promise((resolve) => {
    execFile(PM2_BIN, ['restart', 'xinchao'], {
      timeout: 20000,
      maxBuffer: 1024 * 1024
    }, async (error) => {
      if (error) {
        console.warn('[xinchao-control] pm2 restart failed:', error.message);
        resolve({ ok: false, error: 'xinchao 重启失败' });
        return;
      }
      await delay(450);
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        try {
          const response = await fetch(XINCHAO_HEALTH_URL, {
            signal: AbortSignal.timeout(1200)
          });
          if (response.ok) {
            resolve({ ok: true });
            return;
          }
        } catch {}
        await delay(300);
      }
      resolve({ ok: false, error: 'xinchao 重启后未恢复健康' });
    });
  });
}

function enqueueSettingsUpdate(task) {
  const run = settingsWriteQueue.then(task, task);
  settingsWriteQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function saveControlSettingsAndApply(body) {
  return enqueueSettingsUpdate(async () => {
    const previousSettings = readSettingsFile(CONTROL_SETTINGS_FILE);
    const nextSettings = ensureLocalSecrets(sanitizeSettingsInput(body, previousSettings));
    const envUpdates = buildEnvUpdates(nextSettings);
    let envResult = null;
    let settingsWritten = false;

    try {
      // 先让配额网关看到新设置，再按需重启心潮。默认关闭时旧进程仍在 shadow，
      // 不会因为这里先写模型配置就提前发起调用。
      writeSettingsFile(CONTROL_SETTINGS_FILE, nextSettings);
      settingsWritten = true;
      envResult = updateEnvFile(XINCHAO_ENV_FILE, envUpdates, { backupDir: ENV_BACKUP_DIR });
      let restarted = false;
      if (envResult.changed) {
        const restart = await restartXinchaoAndWait();
        if (!restart.ok) {
          const error = new Error(restart.error || 'xinchao 重启失败');
          error.code = 'XINCHAO_RESTART_FAILED';
          throw error;
        }
        restarted = true;
      }
      return {
        ok: true,
        restarted,
        envChanged: envResult.changed,
        status: buildStatus(nextSettings, readUsageFile(CONTROL_USAGE_FILE))
      };
    } catch (error) {
      // 失败时不留下“设置已改但进程没切过去”的半状态：尽量恢复旧文件和旧进程。
      if (settingsWritten) {
        try { writeSettingsFile(CONTROL_SETTINGS_FILE, previousSettings); } catch {}
      }
      if (envResult && envResult.changed) {
        try { writeRawEnvFile(XINCHAO_ENV_FILE, envResult.previousContent); } catch {}
        try { await restartXinchaoAndWait(); } catch {}
      }
      throw error;
    }
  });
}

async function handleModelGateway(req, res) {
  const settings = readSettingsFile(CONTROL_SETTINGS_FILE);
  if (!settings.local.gateToken ||
    !timingSafeStringEqual(getBearerToken(req), settings.local.gateToken)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    return;
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  const body = await readJsonBody(req, MODEL_MAX_BODY_BYTES);
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
    !Array.isArray(body.messages) || body.messages.length === 0) {
    sendJson(res, 400, { error: { message: 'Invalid chat completion request', type: 'invalid_request_error' } });
    return;
  }
  if (body.stream === true) {
    sendJson(res, 400, { error: { message: 'Streaming is not supported by the xinchao gateway', type: 'invalid_request_error' } });
    return;
  }
  if (!settings.model.enabled || !settings.model.providerBaseUrl || !settings.model.apiKey || !settings.model.model) {
    sendJson(res, 429, {
      error: {
        message: 'xinchao model is disabled or not configured',
        type: 'xinchao_quota',
        code: 'model_disabled'
      }
    });
    return;
  }

  const quota = reserveQuota(CONTROL_USAGE_FILE, settings, new Date());
  if (!quota.allowed) {
    console.info('[xinchao-control] model call blocked:', quota.reason, `${quota.used}/${quota.limit}`);
    sendJson(res, 429, {
      error: {
        message: `xinchao model call blocked: ${quota.reason}`,
        type: 'xinchao_quota',
        code: quota.reason
      }
    });
    return;
  }

  const forwardBody = { ...body, model: settings.model.model };
  let targetUrl;
  try {
    targetUrl = buildProviderChatUrl(settings.model.providerBaseUrl);
  } catch (error) {
    sendJson(res, 503, { error: { message: error.message, type: 'xinchao_gateway' } });
    return;
  }

  try {
    const response = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${settings.model.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(forwardBody),
      signal: AbortSignal.timeout(MODEL_UPSTREAM_TIMEOUT_MS)
    });
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MODEL_RESPONSE_MAX_BYTES) {
      sendJson(res, 502, { error: { message: '模型服务响应过大', type: 'xinchao_gateway' } });
      return;
    }
    console.info('[xinchao-control] model call finished:', response.status, `${quota.used}/${quota.limit}`);
    res.writeHead(response.status, {
      'Content-Type': response.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders()
    });
    res.end(text);
  } catch (error) {
    console.warn('[xinchao-control] model upstream failed:', error && error.name === 'TimeoutError' ? 'timeout' : (error && error.message) || 'network error');
    sendJson(res, 502, {
      error: {
        message: 'xinchao model upstream unavailable',
        type: 'xinchao_gateway'
      }
    });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    const isInteraction = pathname === INTERACTION_PATH;
    const isContext = pathname === CONTEXT_PATH;
    const isSettings = pathname === SETTINGS_PATH;
    const isNotifications = pathname === NOTIFICATIONS_PATH;
    const isModelGateway = pathname === '/v1/chat/completions';
    const barkMatch = pathname.match(/^\/bark\/([^/]+)$/);

    if (!isInteraction && !isContext && !isSettings && !isNotifications &&
      !isModelGateway && !barkMatch) {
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

    if (isModelGateway) {
      await handleModelGateway(req, res);
      return;
    }

    if (barkMatch) {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }
      const settings = readSettingsFile(CONTROL_SETTINGS_FILE);
      let supplied = barkMatch[1];
      try { supplied = decodeURIComponent(supplied); } catch {}
      if (!settings.model.enabled || !settings.notifications.enabled ||
        !settings.local.barkKey ||
        !timingSafeStringEqual(supplied, settings.local.barkKey)) {
        sendJson(res, 403, { code: 403, message: 'forbidden' });
        return;
      }
      const body = await readJsonBody(req, BARK_MAX_BODY_BYTES);
      const item = notificationQueue.push({
        title: body && body.title ? body.title : settings.notifications.targetCharName,
        body: body && body.body,
        targetChatId: settings.notifications.targetChatId,
        targetCharName: settings.notifications.targetCharName
      });
      if (!item) {
        sendJson(res, 400, { code: 400, message: 'empty notification' });
        return;
      }
      sendJson(res, 200, { code: 200, message: 'success' });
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

    if (isNotifications) {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET, OPTIONS');
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }
      const after = url.searchParams.has('after') ? url.searchParams.get('after') : undefined;
      const data = notificationQueue.poll(after);
      sendJson(res, 200, { ok: true, ...data });
      return;
    }

    if (isSettings) {
      if (req.method === 'GET') {
        const settings = readSettingsFile(CONTROL_SETTINGS_FILE);
        sendJson(res, 200, {
          ok: true,
          status: buildStatus(settings, readUsageFile(CONTROL_USAGE_FILE))
        });
        return;
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST, OPTIONS');
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }
      const body = await readJsonBody(req, SETTINGS_MAX_BODY_BYTES);
      const result = await saveControlSettingsAndApply(body);
      sendJson(res, 200, result);
      return;
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    if (isInteraction) {
      const body = await readJsonBody(req, MAX_BODY_BYTES);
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
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (error) {
    if (error && error.code === 'BODY_TOO_LARGE') {
      sendJson(res, 413, { ok: false, error: 'Request body is too large' });
      return;
    }
    if (error && error.code === 'INVALID_JSON') {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
      return;
    }
    if (error && error.name === 'XinchaoControlError') {
      sendJson(res, Number(error.status) || 400, {
        ok: false,
        error: error.message,
        code: error.code
      });
      return;
    }
    if (error && error.code === 'XINCHAO_RESTART_FAILED') {
      console.warn('[xinchao-control] settings rollback after restart failure');
      sendJson(res, 503, {
        ok: false,
        error: '心潮重启失败，设置已回滚，请查看服务状态后重试。',
        code: error.code
      });
      return;
    }
    console.warn('[xinchao-interaction] proxy failed:', error && error.message ? error.message : error);
    sendJson(res, 503, { ok: false, error: 'Xinchao unavailable' });
  }
});

server.requestTimeout = 65000;
server.headersTimeout = 10000;
server.listen(PORT, HOST, () => {
  console.log(`Xinchao sidecar listening on http://${HOST}:${PORT} (interaction, context, settings, notifications, local bark, model gateway)`);
});
