'use strict';

// 2222 侧的心潮控制面：
// - 保存模型 API / 频率 / 指定 Char 设置（模型 Key 只保存在 VPS 私有文件）；
// - 为心潮官方模型调用提供本机配额网关，按“每日次数 + 允许时段”拦截；
// - 把官方 Bark 推送收进本机队列，由已打开的 2222 页面读取并显示本地通知。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TIME_ZONE = 'Asia/Shanghai';
const DEFAULT_SETTINGS = {
  version: 1,
  model: {
    enabled: false,
    providerBaseUrl: '',
    apiKey: '',
    model: '',
    dailyLimit: 6,
    windowStart: '00:00',
    windowEnd: '23:59',
    dreamMinIntervalHours: 12,
    dreamMaxPerDay: 2
  },
  notifications: {
    enabled: false,
    targetChatId: '',
    targetCharName: '',
    autonomousMinIntervalHours: 12,
    autonomousMaxPerDay: 2,
    autonomousIdleHours: 12
  },
  local: {
    gateToken: '',
    barkKey: ''
  }
};

const localDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

class XinchaoControlError extends Error {
  constructor(message, code = 'INVALID_SETTINGS', status = 400) {
    super(message);
    this.name = 'XinchaoControlError';
    this.code = code;
    this.status = status;
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function getDefaultSettings() {
  return clone(DEFAULT_SETTINGS);
}

function asBool(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

function asTrimmedString(value, fallback = '', maxLength = 4096) {
  if (value === undefined || value === null) return fallback;
  const text = String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.slice(0, maxLength);
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(number)));
}

function normalizeClock(value, fallback) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return fallback;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function normalizeProviderBaseUrl(value) {
  const text = asTrimmedString(value, '', 2048).replace(/\/+$/, '');
  if (!text) return '';
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new XinchaoControlError('模型反代地址格式不正确', 'INVALID_PROVIDER_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new XinchaoControlError('模型反代地址必须使用 http 或 https', 'INVALID_PROVIDER_URL');
  }
  if (parsed.username || parsed.password) {
    throw new XinchaoControlError('模型反代地址中不要包含账号密码', 'INVALID_PROVIDER_URL');
  }
  return text;
}

function normalizeStoredSettings(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const model = source.model && typeof source.model === 'object' ? source.model : {};
  const notifications = source.notifications && typeof source.notifications === 'object' ? source.notifications : {};
  const local = source.local && typeof source.local === 'object' ? source.local : {};
  return {
    version: 1,
    model: {
      enabled: asBool(model.enabled, false),
      providerBaseUrl: asTrimmedString(model.providerBaseUrl, '', 2048).replace(/\/+$/, ''),
      apiKey: asTrimmedString(model.apiKey, '', 16384),
      model: asTrimmedString(model.model, '', 200),
      dailyLimit: clampInt(model.dailyLimit, 1, 1000, DEFAULT_SETTINGS.model.dailyLimit),
      windowStart: normalizeClock(model.windowStart, DEFAULT_SETTINGS.model.windowStart),
      windowEnd: normalizeClock(model.windowEnd, DEFAULT_SETTINGS.model.windowEnd),
      dreamMinIntervalHours: clampInt(model.dreamMinIntervalHours, 1, 168, DEFAULT_SETTINGS.model.dreamMinIntervalHours),
      dreamMaxPerDay: clampInt(model.dreamMaxPerDay, 1, 12, DEFAULT_SETTINGS.model.dreamMaxPerDay)
    },
    notifications: {
      enabled: asBool(notifications.enabled, false),
      targetChatId: asTrimmedString(notifications.targetChatId, '', 200),
      targetCharName: asTrimmedString(notifications.targetCharName, '', 80),
      autonomousMinIntervalHours: clampInt(
        notifications.autonomousMinIntervalHours,
        1,
        720,
        DEFAULT_SETTINGS.notifications.autonomousMinIntervalHours
      ),
      autonomousMaxPerDay: clampInt(
        notifications.autonomousMaxPerDay,
        1,
        24,
        DEFAULT_SETTINGS.notifications.autonomousMaxPerDay
      ),
      autonomousIdleHours: clampInt(
        notifications.autonomousIdleHours,
        1,
        720,
        DEFAULT_SETTINGS.notifications.autonomousIdleHours
      )
    },
    local: {
      gateToken: asTrimmedString(local.gateToken, '', 512),
      barkKey: asTrimmedString(local.barkKey, '', 512)
    }
  };
}

function readSettingsFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return normalizeStoredSettings(JSON.parse(raw));
  } catch (error) {
    if (error && error.code === 'ENOENT') return getDefaultSettings();
    throw new XinchaoControlError('心潮控制设置文件无法读取', 'CONTROL_SETTINGS_UNREADABLE', 500);
  }
}

function writeJsonAtomic(filePath, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode });
  try { fs.chmodSync(tempPath, mode); } catch {}
  fs.renameSync(tempPath, filePath);
  try { fs.chmodSync(filePath, mode); } catch {}
}

function writeSettingsFile(filePath, settings) {
  writeJsonAtomic(filePath, normalizeStoredSettings(settings), 0o600);
}

function readUsageFile(filePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object') return { date: '', count: 0 };
    return {
      date: typeof raw.date === 'string' ? raw.date : '',
      count: Math.max(0, Math.trunc(Number(raw.count) || 0)),
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ''
    };
  } catch {
    return { date: '', count: 0 };
  }
}

function sanitizeSettingsInput(input, existingSettings) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const next = normalizeStoredSettings(existingSettings);
  const modelInput = source.model && typeof source.model === 'object' ? source.model : null;
  const notificationInput = source.notifications && typeof source.notifications === 'object'
    ? source.notifications
    : null;

  if (modelInput) {
    if (Object.prototype.hasOwnProperty.call(modelInput, 'enabled')) {
      next.model.enabled = asBool(modelInput.enabled, next.model.enabled);
    }
    if (Object.prototype.hasOwnProperty.call(modelInput, 'providerBaseUrl')) {
      next.model.providerBaseUrl = normalizeProviderBaseUrl(modelInput.providerBaseUrl);
    }
    if (Object.prototype.hasOwnProperty.call(modelInput, 'apiKey')) {
      const apiKey = asTrimmedString(modelInput.apiKey, '', 16384);
      // 浏览器未见过的 Key（例如另一台设备保存过）不会被空输入覆盖。
      if (apiKey) next.model.apiKey = apiKey;
    }
    if (Object.prototype.hasOwnProperty.call(modelInput, 'model')) {
      next.model.model = asTrimmedString(modelInput.model, '', 200);
    }
    if (Object.prototype.hasOwnProperty.call(modelInput, 'dailyLimit')) {
      next.model.dailyLimit = clampInt(modelInput.dailyLimit, 1, 1000, next.model.dailyLimit);
    }
    if (Object.prototype.hasOwnProperty.call(modelInput, 'windowStart')) {
      const value = normalizeClock(modelInput.windowStart, '');
      if (!value) throw new XinchaoControlError('允许调用开始时间格式不正确', 'INVALID_TIME_WINDOW');
      next.model.windowStart = value;
    }
    if (Object.prototype.hasOwnProperty.call(modelInput, 'windowEnd')) {
      const value = normalizeClock(modelInput.windowEnd, '');
      if (!value) throw new XinchaoControlError('允许调用结束时间格式不正确', 'INVALID_TIME_WINDOW');
      next.model.windowEnd = value;
    }
    if (Object.prototype.hasOwnProperty.call(modelInput, 'dreamMinIntervalHours')) {
      next.model.dreamMinIntervalHours = clampInt(
        modelInput.dreamMinIntervalHours,
        1,
        168,
        next.model.dreamMinIntervalHours
      );
    }
    if (Object.prototype.hasOwnProperty.call(modelInput, 'dreamMaxPerDay')) {
      next.model.dreamMaxPerDay = clampInt(modelInput.dreamMaxPerDay, 1, 12, next.model.dreamMaxPerDay);
    }
  }

  if (notificationInput) {
    if (Object.prototype.hasOwnProperty.call(notificationInput, 'enabled')) {
      next.notifications.enabled = asBool(notificationInput.enabled, next.notifications.enabled);
    }
    if (Object.prototype.hasOwnProperty.call(notificationInput, 'targetChatId')) {
      next.notifications.targetChatId = asTrimmedString(notificationInput.targetChatId, '', 200);
    }
    if (Object.prototype.hasOwnProperty.call(notificationInput, 'targetCharName')) {
      next.notifications.targetCharName = asTrimmedString(notificationInput.targetCharName, '', 80);
    }
    if (Object.prototype.hasOwnProperty.call(notificationInput, 'autonomousMinIntervalHours')) {
      next.notifications.autonomousMinIntervalHours = clampInt(
        notificationInput.autonomousMinIntervalHours,
        1,
        720,
        next.notifications.autonomousMinIntervalHours
      );
    }
    if (Object.prototype.hasOwnProperty.call(notificationInput, 'autonomousMaxPerDay')) {
      next.notifications.autonomousMaxPerDay = clampInt(
        notificationInput.autonomousMaxPerDay,
        1,
        24,
        next.notifications.autonomousMaxPerDay
      );
    }
    if (Object.prototype.hasOwnProperty.call(notificationInput, 'autonomousIdleHours')) {
      next.notifications.autonomousIdleHours = clampInt(
        notificationInput.autonomousIdleHours,
        1,
        720,
        next.notifications.autonomousIdleHours
      );
    }
  }

  if (next.model.enabled) {
    if (!next.model.providerBaseUrl) {
      throw new XinchaoControlError('请先填写模型反代地址', 'MODEL_BASE_URL_REQUIRED');
    }
    if (!next.model.apiKey) {
      throw new XinchaoControlError('请先填写模型 API Key', 'MODEL_API_KEY_REQUIRED');
    }
    if (!next.model.model) {
      throw new XinchaoControlError('请先填写模型名称', 'MODEL_NAME_REQUIRED');
    }
  }
  if (next.notifications.enabled && !next.notifications.targetChatId) {
    throw new XinchaoControlError('请先选择指定的 Char', 'TARGET_CHAT_REQUIRED');
  }

  return next;
}

function ensureLocalSecrets(settings) {
  const next = normalizeStoredSettings(settings);
  if (!next.local.gateToken) next.local.gateToken = crypto.randomBytes(32).toString('hex');
  if (!next.local.barkKey) next.local.barkKey = crypto.randomBytes(32).toString('hex');
  return next;
}

function createLocalSecret() {
  return crypto.randomBytes(32).toString('hex');
}

function getLocalDateParts(now = new Date()) {
  const parts = {};
  for (const part of localDateFormatter.formatToParts(now)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute)
  };
}

function clockToMinutes(value) {
  const match = String(value || '').match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes <= 1439 ? minutes : null;
}

function isWithinAllowedWindow(settings, now = new Date()) {
  const start = clockToMinutes(settings.model.windowStart);
  const end = clockToMinutes(settings.model.windowEnd);
  if (start === null || end === null) return false;
  if (start === end) return true;
  const parts = getLocalDateParts(now);
  const minute = parts.hour * 60 + parts.minute;
  if (start < end) return minute >= start && minute <= end;
  return minute >= start || minute <= end;
}

function checkQuota(settings, usage, now = new Date()) {
  const normalized = normalizeStoredSettings(settings);
  const parts = getLocalDateParts(now);
  const used = usage && usage.date === parts.date ? Math.max(0, Math.trunc(Number(usage.count) || 0)) : 0;
  const limit = normalized.model.dailyLimit;
  const base = {
    date: parts.date,
    used,
    limit,
    remaining: Math.max(0, limit - used)
  };
  if (!normalized.model.enabled) {
    return { ...base, allowed: false, reason: 'model_disabled' };
  }
  if (!isWithinAllowedWindow(normalized, now)) {
    return { ...base, allowed: false, reason: 'outside_window' };
  }
  if (used >= limit) {
    return { ...base, allowed: false, reason: 'daily_limit' };
  }
  return { ...base, allowed: true, reason: 'ok' };
}

function reserveQuota(usageFile, settings, now = new Date()) {
  const normalized = normalizeStoredSettings(settings);
  const usage = readUsageFile(usageFile);
  const decision = checkQuota(normalized, usage, now);
  if (!decision.allowed) return { ...decision, reserved: false };
  const nextUsage = {
    date: decision.date,
    count: decision.used + 1,
    updatedAt: new Date(now).toISOString()
  };
  writeJsonAtomic(usageFile, nextUsage, 0o600);
  return {
    ...decision,
    used: nextUsage.count,
    remaining: Math.max(0, normalized.model.dailyLimit - nextUsage.count),
    reserved: true
  };
}

function buildEnvUpdates(settings) {
  const normalized = normalizeStoredSettings(settings);
  const modelEnabled = normalized.model.enabled === true;
  const notificationsActive = modelEnabled && normalized.notifications.enabled === true;
  const charName = normalized.notifications.targetCharName || '心潮';
  return {
    SHADOW_MODE: modelEnabled ? 'false' : 'true',
    MODEL_ENABLED: modelEnabled ? 'true' : 'false',
    MODEL_BASE_URL: 'http://127.0.0.1:18113/v1',
    MODEL_API_KEY: normalized.local.gateToken,
    MODEL_NAME: normalized.model.model || 'unset-model',
    BARK_ENABLED: notificationsActive ? 'true' : 'false',
    BARK_SERVER: 'http://127.0.0.1:18113/bark',
    BARK_KEY: normalized.local.barkKey,
    BARK_TITLE: charName,
    BARK_GROUP: 'xinchao',
    AGENT_NAME: charName,
    DREAM_MIN_INTERVAL_HOURS: String(normalized.model.dreamMinIntervalHours),
    DREAM_MAX_PER_DAY: String(normalized.model.dreamMaxPerDay),
    BARK_AUTONOMOUS_MIN_INTERVAL_HOURS: String(normalized.notifications.autonomousMinIntervalHours),
    BARK_MAX_PER_DAY: String(normalized.notifications.autonomousMaxPerDay),
    BARK_MIN_CONTACT_IDLE_HOURS: String(normalized.notifications.autonomousIdleHours),
    // 这个区块只投递自主念头。把官方“梦境余韵即时推送”的官方阈值压到最高，
    // 尽量不让它也占用同一份 Bark 每日配额；模型梦境本身仍照常生成。
    BARK_DREAM_MIN_CONTACT_IDLE_HOURS: '24',
    BARK_MIN_INTERVAL_HOURS: '168',
    // 驱力提示的“念头罐”也会调用模型；动态桥未启用，关掉可避免另一条费用路径。
    DRIVE_POOL: 'false',
    // 本轮不做 B（Ombre），避免未来误开时绕过这里的心潮设置。
    DAYTIME_EMERGENCE_ENABLED: 'false'
  };
}

function formatEnvValue(value) {
  const text = String(value ?? '');
  if (text && /^[A-Za-z0-9_./:@+\-]+$/.test(text)) return text;
  // Node 20/24 的 --env-file 不会像 JSON 那样处理双引号内的 \"。这里只使用
  // --env-file 真正支持的两种引号；极少数同时含单双引号或反斜杠的名字降级为
  // 去掉这些字符，避免一个角色名把整个 .env 解析坏。
  if (!/['\\\r\n]/.test(text)) return `'${text}'`;
  if (!/["\\\r\n]/.test(text)) return `"${text}"`;
  return `'${text.replace(/['"\\\r\n]+/g, '')}'`;
}

function buildEnvContent(previousContent, updates) {
  const original = String(previousContent ?? '');
  const lines = original ? original.replace(/\r\n/g, '\n').split('\n') : [];
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  const found = new Set();
  const nextLines = lines.map(line => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!match || !Object.prototype.hasOwnProperty.call(updates, match[1])) return line;
    found.add(match[1]);
    return `${match[1]}=${formatEnvValue(updates[match[1]])}`;
  });
  for (const [key, value] of Object.entries(updates)) {
    if (!found.has(key)) nextLines.push(`${key}=${formatEnvValue(value)}`);
  }
  return `${nextLines.join('\n')}\n`;
}

function writeRawEnvFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tempPath, String(content ?? ''), { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(tempPath, 0o600); } catch {}
  fs.renameSync(tempPath, filePath);
  try { fs.chmodSync(filePath, 0o600); } catch {}
}

function updateEnvFile(envFile, updates, options = {}) {
  let previousContent = '';
  try { previousContent = fs.readFileSync(envFile, 'utf8'); } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }
  const nextContent = buildEnvContent(previousContent, updates);
  if (nextContent === previousContent) {
    return { changed: false, previousContent, nextContent };
  }
  const backupDir = options.backupDir;
  if (backupDir && previousContent) {
    try {
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupPath = path.join(backupDir, `env-${stamp}-${crypto.randomBytes(3).toString('hex')}.bak`);
      fs.writeFileSync(backupPath, previousContent, { encoding: 'utf8', mode: 0o600 });
      const backups = fs.readdirSync(backupDir).filter(name => /^env-.*\.bak$/.test(name)).sort().reverse();
      for (const old of backups.slice(12)) {
        try { fs.unlinkSync(path.join(backupDir, old)); } catch {}
      }
    } catch {}
  }
  writeRawEnvFile(envFile, nextContent);
  return { changed: true, previousContent, nextContent };
}

function buildProviderChatUrl(baseUrl) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new XinchaoControlError('心潮模型反代地址为空', 'MODEL_BASE_URL_REQUIRED', 503);
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    throw new XinchaoControlError('心潮模型反代地址格式不正确', 'INVALID_PROVIDER_URL', 503);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new XinchaoControlError('心潮模型反代地址协议不支持', 'INVALID_PROVIDER_URL', 503);
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(pathname)) return base;
  if (/\/v\d+(?:beta)?(?:\/openai)?$/i.test(pathname)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

function buildStatus(settings, usage, now = new Date()) {
  const normalized = normalizeStoredSettings(settings);
  const quota = checkQuota(normalized, usage, now);
  return {
    ok: true,
    generatedAt: new Date(now).toISOString(),
    timeZone: TIME_ZONE,
    model: {
      enabled: normalized.model.enabled,
      providerBaseUrl: normalized.model.providerBaseUrl,
      model: normalized.model.model,
      hasApiKey: Boolean(normalized.model.apiKey),
      dailyLimit: normalized.model.dailyLimit,
      windowStart: normalized.model.windowStart,
      windowEnd: normalized.model.windowEnd,
      dreamMinIntervalHours: normalized.model.dreamMinIntervalHours,
      dreamMaxPerDay: normalized.model.dreamMaxPerDay
    },
    notifications: {
      enabled: normalized.notifications.enabled,
      targetChatId: normalized.notifications.targetChatId,
      targetCharName: normalized.notifications.targetCharName,
      autonomousMinIntervalHours: normalized.notifications.autonomousMinIntervalHours,
      autonomousMaxPerDay: normalized.notifications.autonomousMaxPerDay,
      autonomousIdleHours: normalized.notifications.autonomousIdleHours
    },
    effective: {
      modelEnabled: normalized.model.enabled,
      notificationsActive: normalized.model.enabled && normalized.notifications.enabled
    },
    usage: {
      date: quota.date,
      count: quota.used,
      limit: quota.limit,
      remaining: quota.remaining
    },
    quota: {
      allowed: quota.allowed,
      reason: quota.reason
    }
  };
}

function timingSafeStringEqual(supplied, expected) {
  const left = Buffer.from(String(supplied || ''));
  const right = Buffer.from(String(expected || ''));
  return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
}

class XinchaoNotificationQueue {
  constructor(options = {}) {
    this.now = typeof options.now === 'function' ? options.now : () => new Date();
    this.ttlMs = Math.max(60_000, Number(options.ttlMs) || 12 * 60 * 60 * 1000);
    this.maxItems = Math.max(1, Math.trunc(Number(options.maxItems) || 50));
    this.items = [];
    this.nextId = Date.now() * 1000;
  }

  prune() {
    const cutoff = Number(this.now()) - this.ttlMs;
    this.items = this.items.filter(item => item.receivedAt > cutoff);
    if (this.items.length > this.maxItems) this.items = this.items.slice(-this.maxItems);
  }

  latestId() {
    this.prune();
    return this.items.length ? this.items[this.items.length - 1].id : this.nextId;
  }

  push(input) {
    this.prune();
    const source = input && typeof input === 'object' ? input : {};
    const body = asTrimmedString(source.body, '', 2000);
    if (!body) return null;
    const title = asTrimmedString(source.title, '', 120) || '心潮';
    const nowMs = Number(this.now());
    this.nextId = Math.max(this.nextId + 1, Math.floor(nowMs) * 1000);
    const item = {
      id: this.nextId,
      receivedAt: nowMs,
      title,
      body,
      targetChatId: asTrimmedString(source.targetChatId, '', 200),
      targetCharName: asTrimmedString(source.targetCharName, '', 80)
    };
    this.items.push(item);
    this.prune();
    return item;
  }

  poll(after) {
    this.prune();
    const latestId = this.latestId();
    if (after === undefined || after === null || after === '') {
      // 页面首次连接只建立游标，不补发页面关闭期间积累的旧通知。
      return { notifications: [], latestId };
    }
    const cursor = Number(after);
    if (!Number.isFinite(cursor)) return { notifications: [], latestId };
    return {
      notifications: this.items.filter(item => item.id > cursor).map(item => ({ ...item })),
      latestId
    };
  }
}

module.exports = {
  TIME_ZONE,
  DEFAULT_SETTINGS,
  XinchaoControlError,
  XinchaoNotificationQueue,
  getDefaultSettings,
  normalizeStoredSettings,
  readSettingsFile,
  writeSettingsFile,
  readUsageFile,
  sanitizeSettingsInput,
  ensureLocalSecrets,
  createLocalSecret,
  getLocalDateParts,
  isWithinAllowedWindow,
  checkQuota,
  reserveQuota,
  buildEnvUpdates,
  buildEnvContent,
  formatEnvValue,
  updateEnvFile,
  writeRawEnvFile,
  buildProviderChatUrl,
  buildStatus,
  timingSafeStringEqual
};
