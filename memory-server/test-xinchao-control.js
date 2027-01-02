'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  XinchaoNotificationQueue,
  getDefaultSettings,
  sanitizeSettingsInput,
  ensureLocalSecrets,
  buildEnvUpdates,
  updateEnvFile,
  buildProviderChatUrl,
  buildStatus,
  reserveQuota,
  readUsageFile,
  checkQuota,
  getLocalDateParts,
  buildEnvContent
} = require('./xinchao-control');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xinchao-control-test-'));
const model = {
  enabled: true,
  providerBaseUrl: 'https://api.example.test/v1/',
  apiKey: 'provider-secret-test-key',
  model: 'dream-model',
  dailyLimit: 2,
  windowStart: '22:00',
  windowEnd: '23:00',
  dreamMinIntervalHours: 12,
  dreamMaxPerDay: 2
};
const notifications = {
  enabled: true,
  targetChatId: 'char-main',
  targetCharName: '主要 Char #1',
  autonomousMinIntervalHours: 12,
  autonomousMaxPerDay: 2,
  autonomousIdleHours: 12
};

try {
  const defaults = getDefaultSettings();
  assert.equal(defaults.model.enabled, false);
  assert.equal(defaults.model.dailyLimit, 6);
  assert.equal(defaults.notifications.enabled, false);
  assert.equal(defaults.model.windowStart, '00:00');
  assert.equal(defaults.model.windowEnd, '23:59');

  assert.throws(
    () => sanitizeSettingsInput({
      model: { ...model, apiKey: '' }
    }, defaults),
    error => error.code === 'MODEL_API_KEY_REQUIRED'
  );
  assert.throws(
    () => sanitizeSettingsInput({
      model,
      notifications: { ...notifications, targetChatId: '' }
    }, defaults),
    error => error.code === 'TARGET_CHAT_REQUIRED'
  );
  assert.throws(
    () => sanitizeSettingsInput({ model: { ...model, windowStart: '25:00' } }, defaults),
    error => error.code === 'INVALID_TIME_WINDOW'
  );

  const saved = ensureLocalSecrets(sanitizeSettingsInput({ model, notifications }, defaults));
  assert.equal(saved.model.providerBaseUrl, 'https://api.example.test/v1');
  assert.equal(saved.notifications.targetCharName, '主要 Char #1');
  assert.match(saved.local.gateToken, /^[0-9a-f]{64}$/);
  assert.match(saved.local.barkKey, /^[0-9a-f]{64}$/);

  const preserved = sanitizeSettingsInput({
    model: { ...model, apiKey: '' }
  }, saved);
  assert.equal(preserved.model.apiKey, 'provider-secret-test-key');
  assert.equal(preserved.local.gateToken, saved.local.gateToken);
  const clamped = sanitizeSettingsInput({
    model: { ...model, dailyLimit: 99999, dreamMaxPerDay: 999 },
    notifications: { ...notifications, autonomousMinIntervalHours: 99999, autonomousMaxPerDay: 999 }
  }, saved);
  assert.equal(clamped.model.dailyLimit, 1000);
  assert.equal(clamped.model.dreamMaxPerDay, 12);
  assert.equal(clamped.notifications.autonomousMinIntervalHours, 720);
  assert.equal(clamped.notifications.autonomousMaxPerDay, 24);

  const status = buildStatus(saved, { date: '', count: 0 }, new Date('2027-01-02T14:00:00Z'));
  assert.equal(status.model.hasApiKey, true);
  assert.equal(Object.prototype.hasOwnProperty.call(status.model, 'apiKey'), false);
  assert.equal(JSON.stringify(status).includes('provider-secret-test-key'), false);
  assert.equal(status.effective.notificationsActive, true);
  assert.equal(status.notifications.targetCharId, undefined);

  const disabledEnv = buildEnvUpdates({ ...saved, model: { ...saved.model, enabled: false } });
  assert.equal(disabledEnv.SHADOW_MODE, 'true');
  assert.equal(disabledEnv.MODEL_ENABLED, 'false');
  assert.equal(disabledEnv.BARK_ENABLED, 'false');
  const dreamOnlyEnv = buildEnvUpdates({
    ...saved,
    notifications: { ...saved.notifications, enabled: false }
  });
  assert.equal(dreamOnlyEnv.SHADOW_MODE, 'false');
  assert.equal(dreamOnlyEnv.MODEL_ENABLED, 'true');
  assert.equal(dreamOnlyEnv.BARK_ENABLED, 'false');
  const activeEnv = buildEnvUpdates(saved);
  assert.equal(activeEnv.BARK_ENABLED, 'true');
  assert.equal(activeEnv.BARK_TITLE, '主要 Char #1');
  assert.equal(activeEnv.AGENT_NAME, '主要 Char #1');
  assert.equal(activeEnv.MODEL_API_KEY, saved.local.gateToken);
  assert.equal(activeEnv.DRIVE_POOL, 'false');
  assert.equal(activeEnv.BARK_SERVER, 'http://127.0.0.1:18113/bark');

  assert.equal(buildProviderChatUrl('https://api.example.test'), 'https://api.example.test/v1/chat/completions');
  assert.equal(buildProviderChatUrl('https://api.example.test/v1'), 'https://api.example.test/v1/chat/completions');
  assert.equal(buildProviderChatUrl('https://api.example.test/v1/'), 'https://api.example.test/v1/chat/completions');
  assert.equal(buildProviderChatUrl('https://api.example.test/v1beta/openai'), 'https://api.example.test/v1beta/openai/chat/completions');
  assert.equal(buildProviderChatUrl('https://api.example.test/custom/chat/completions'), 'https://api.example.test/custom/chat/completions');

  const parts = getLocalDateParts(new Date('2027-01-02T14:05:00Z'));
  assert.equal(parts.date, '2027-01-02');
  assert.equal(parts.hour, 22);
  assert.equal(parts.minute, 5);
  assert.equal(checkQuota(saved, { date: '', count: 0 }, new Date('2027-01-02T14:05:00Z')).allowed, true);
  assert.equal(checkQuota(saved, { date: '', count: 0 }, new Date('2027-01-02T15:30:00Z')).reason, 'outside_window');
  const wrapped = { ...saved, model: { ...saved.model, windowStart: '22:00', windowEnd: '02:00' } };
  assert.equal(checkQuota(wrapped, { date: '', count: 0 }, new Date('2027-01-02T17:30:00Z')).allowed, true);
  const allDay = { ...saved, model: { ...saved.model, windowStart: '05:00', windowEnd: '05:00' } };
  assert.equal(checkQuota(allDay, { date: '', count: 0 }, new Date('2027-01-02T12:00:00Z')).allowed, true);

  const usageFile = path.join(tempRoot, 'usage.json');
  const now = new Date('2027-01-02T14:05:00Z');
  const first = reserveQuota(usageFile, saved, now);
  assert.equal(first.allowed, true);
  assert.equal(first.used, 1);
  const second = reserveQuota(usageFile, saved, now);
  assert.equal(second.used, 2);
  const third = reserveQuota(usageFile, saved, now);
  assert.equal(third.allowed, false);
  assert.equal(third.reason, 'daily_limit');
  assert.equal(readUsageFile(usageFile).count, 2);
  const tomorrow = new Date('2027-01-03T14:05:00Z');
  const nextDay = reserveQuota(usageFile, saved, tomorrow);
  assert.equal(nextDay.allowed, true);
  assert.equal(nextDay.used, 1);

  const envFile = path.join(tempRoot, '.env');
  fs.writeFileSync(envFile, [
    '# keep this comment',
    'SERVICE_TOKEN=not-a-real-service-token',
    'SHADOW_MODE=true',
    'AGENT_NAME=旧名字',
    ''
  ].join('\n'));
  const envUpdates = {
    SHADOW_MODE: 'false',
    AGENT_NAME: '主要 Char #1 "测试"',
    BARK_KEY: 'local-key-test',
    EMPTY_VALUE: ''
  };
  const envResult = updateEnvFile(envFile, envUpdates, { backupDir: path.join(tempRoot, 'env-backups') });
  assert.equal(envResult.changed, true);
  const envText = fs.readFileSync(envFile, 'utf8');
  assert.match(envText, /# keep this comment/);
  assert.match(envText, /SERVICE_TOKEN=not-a-real-service-token/);
  assert.match(envText, /SHADOW_MODE=false/);
  assert.match(envText, /AGENT_NAME='主要 Char #1 "测试"'/);
  assert.equal(buildEnvContent(envText, envUpdates), envText);
  assert.equal(fs.existsSync(path.join(tempRoot, 'env-backups')), true);

  // 用真实的 Node --env-file 解析器验证引号/中文/空值格式。
  const probe = spawnSync(
    process.execPath,
    [
      '--env-file', envFile,
      '-e',
      'process.stdout.write(JSON.stringify({name:process.env.AGENT_NAME, shadow:process.env.SHADOW_MODE, empty:process.env.EMPTY_VALUE, keep:process.env.SERVICE_TOKEN}))'
    ],
    { encoding: 'utf8' }
  );
  assert.equal(probe.status, 0, probe.stderr);
  assert.deepEqual(JSON.parse(probe.stdout), {
    name: '主要 Char #1 "测试"',
    shadow: 'false',
    empty: '',
    keep: 'not-a-real-service-token'
  });

  let clock = Date.now();
  const queue = new XinchaoNotificationQueue({
    now: () => new Date(clock),
    ttlMs: 60 * 60 * 1000,
    maxItems: 2
  });
  const baseline = queue.poll();
  assert.deepEqual(baseline.notifications, []);
  assert.ok(baseline.latestId > 0);
  const firstItem = queue.push({
    title: '主要 Char',
    body: '一条自主念头',
    targetChatId: 'char-main',
    targetCharName: '主要 Char'
  });
  assert.ok(firstItem.id > baseline.latestId);
  assert.equal(queue.poll(baseline.latestId).notifications.length, 1);
  assert.equal(queue.poll().notifications.length, 0);
  queue.push({ body: '第二条' });
  queue.push({ body: '第三条' });
  assert.equal(queue.items.length, 2);
  assert.equal(queue.items[0].body, '第二条');
  clock += 2 * 60 * 60 * 1000;
  assert.equal(queue.poll(firstItem.id).notifications.length, 0);
  assert.equal(queue.push({ title: 'too large title', body: 'x'.repeat(3000) }).body.length, 2000);
  assert.equal(queue.push({ body: '   ' }), null);

  console.log('test-xinchao-control passed');
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
