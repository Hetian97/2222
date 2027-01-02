'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { normalizeStoredSettings, writeSettingsFile, readUsageFile } = require('./xinchao-control');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function waitForOutput(child, pattern, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`sidecar did not start in time\n${stdout}\n${stderr}`));
    }, timeoutMs);
    child.stdout.on('data', chunk => {
      stdout += chunk.toString('utf8');
      if (!settled && pattern.test(stdout)) {
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.once('exit', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`sidecar exited early (${code})\n${stdout}\n${stderr}`));
    });
  });
}

(async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xinchao-sidecar-test-'));
  const memoryToken = 'memory-test-token-only';
  const gateToken = 'gate-test-token-only';
  const barkKey = 'bark-test-key-only';
  const providerKey = 'provider-test-key-only';
  const memoryTokenFile = path.join(tempRoot, '.memory-api-token');
  const settingsFile = path.join(tempRoot, 'model-settings.json');
  const usageFile = path.join(tempRoot, 'model-usage.json');
  const envFile = path.join(tempRoot, '.env');
  fs.writeFileSync(memoryTokenFile, memoryToken, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(envFile, 'SERVICE_TOKEN=service-test-token\nMODEL_ENABLED=false\n', { encoding: 'utf8', mode: 0o600 });

  const providerRequests = [];
  const provider = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
      providerRequests.push({
        method: req.method,
        path: req.url,
        authorization: req.headers.authorization || '',
        body
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'mock-completion',
        choices: [{ message: { role: 'assistant', content: '{"message":"mock"}' } }]
      }));
    });
  });
  const providerPort = await listen(provider);
  const providerBaseUrl = `http://127.0.0.1:${providerPort}/mock/v1`;

  writeSettingsFile(settingsFile, normalizeStoredSettings({
    model: {
      enabled: true,
      providerBaseUrl,
      apiKey: providerKey,
      model: 'mock-model',
      dailyLimit: 2,
      windowStart: '00:00',
      windowEnd: '23:59',
      dreamMinIntervalHours: 12,
      dreamMaxPerDay: 2
    },
    notifications: {
      enabled: true,
      targetChatId: 'char-main',
      targetCharName: '测试角色',
      autonomousMinIntervalHours: 12,
      autonomousMaxPerDay: 2,
      autonomousIdleHours: 12
    },
    local: { gateToken, barkKey }
  }));

  const sidecarPort = await getFreePort();
  const sidecarPath = path.join(__dirname, 'xinchao-interaction-sidecar.js');
  const child = spawn(process.execPath, [sidecarPath], {
    env: {
      ...process.env,
      XINCHAO_INTERACTION_HOST: '127.0.0.1',
      XINCHAO_INTERACTION_PORT: String(sidecarPort),
      MEMORY_API_TOKEN_FILE: memoryTokenFile,
      XINCHAO_CONTROL_SETTINGS_FILE: settingsFile,
      XINCHAO_CONTROL_USAGE_FILE: usageFile,
      XINCHAO_ENV_FILE: envFile,
      XINCHAO_ENV_BACKUP_DIR: path.join(tempRoot, 'env-backups'),
      PM2_BIN: path.join(tempRoot, 'missing-pm2'),
      XINCHAO_HEALTH_URL: 'http://127.0.0.1:1/health'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitForOutput(child, /listening on/);
    const base = `http://127.0.0.1:${sidecarPort}`;
    const memoryHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${memoryToken}` };
    const gateHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${gateToken}` };
    const chatBody = {
      model: 'must-be-overridden',
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 16
    };

    let response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(chatBody)
    });
    assert.equal(response.status, 401);

    response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: gateHeaders,
      body: JSON.stringify(chatBody)
    });
    assert.equal(response.status, 200);
    let data = await response.json();
    assert.equal(data.id, 'mock-completion');
    assert.equal(providerRequests.length, 1);
    assert.equal(providerRequests[0].path, '/mock/v1/chat/completions');
    assert.equal(providerRequests[0].authorization, `Bearer ${providerKey}`);
    assert.equal(providerRequests[0].body.model, 'mock-model');
    assert.equal(readUsageFile(usageFile).count, 1);
    assert.equal(JSON.stringify(data).includes(providerKey), false);

    response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: gateHeaders,
      body: JSON.stringify(chatBody)
    });
    assert.equal(response.status, 200);
    assert.equal(readUsageFile(usageFile).count, 2);

    response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: gateHeaders,
      body: JSON.stringify(chatBody)
    });
    assert.equal(response.status, 429);
    data = await response.json();
    assert.equal(data.error.code, 'daily_limit');
    assert.equal(providerRequests.length, 2, 'Blocked model calls must not reach the provider');
    assert.equal(readUsageFile(usageFile).count, 2);

    response = await fetch(`${base}/xinchao/notifications`, {
      headers: { 'Content-Type': 'application/json' }
    });
    assert.equal(response.status, 401);
    response = await fetch(`${base}/xinchao/notifications`, { headers: { Authorization: `Bearer ${memoryToken}` } });
    assert.equal(response.status, 200);
    data = await response.json();
    assert.equal(data.ok, true);
    assert.deepEqual(data.notifications, []);
    const baselineId = data.latestId;
    assert.ok(baselineId > 0);

    response = await fetch(`${base}/bark/not-a-real-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '测试角色', body: '一条自主念头' })
    });
    assert.equal(response.status, 403);
    response = await fetch(`${base}/bark/${barkKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '测试角色', body: '一条自主念头' })
    });
    assert.equal(response.status, 200);
    data = await response.json();
    assert.equal(data.code, 200);

    response = await fetch(`${base}/xinchao/notifications?after=${baselineId}`, {
      headers: { Authorization: `Bearer ${memoryToken}` }
    });
    assert.equal(response.status, 200);
    data = await response.json();
    assert.equal(data.notifications.length, 1);
    assert.equal(data.notifications[0].title, '测试角色');
    assert.equal(data.notifications[0].body, '一条自主念头');
    assert.equal(data.notifications[0].targetChatId, 'char-main');
    assert.equal(data.notifications[0].targetCharName, '测试角色');
    assert.ok(data.notifications[0].id > baselineId);

    response = await fetch(`${base}/bark/${barkKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'x', body: '   ' })
    });
    assert.equal(response.status, 400);

  } finally {
    child.kill();
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      setTimeout(resolve, 2000);
    });
    await new Promise(resolve => provider.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log('test-xinchao-sidecar passed');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
