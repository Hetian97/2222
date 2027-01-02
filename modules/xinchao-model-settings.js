// ============================================================
// 心潮模型梦境 / 自主念头 / 本地通知的 2222 侧设置与投递
//
// - 模型 API 配置保存在 apiConfig；费用、频率、指定 Char 保存在 globalSettings；
// - 保存后只把设置同步到自己的 VPS sidecar，真实模型 Key 不进入心潮进程环境，
//   也不进入 Git、小屋页面或任何第三方推送服务器；
// - 自主念头仍由心潮官方模型路径产生，通过本机 Bark 兼容接收队列送到这里，
//   再由 2222 已打开的页面用现有 Service Worker 显示本地通知；
// - 页面关闭、浏览器冻结本页或系统杀掉 PWA 时收不到（本轮 A 方案的限制）。
// ============================================================
(function () {
  'use strict';

  const DEFAULT_MODEL_CONFIG = {
    enabled: false,
    dailyLimit: 6,
    windowStart: '00:00',
    windowEnd: '23:59',
    dreamMinIntervalHours: 12,
    dreamMaxPerDay: 2
  };
  const DEFAULT_NOTIFICATION_CONFIG = {
    enabled: false,
    targetChatId: '',
    targetCharName: '',
    autonomousMinIntervalHours: 12,
    autonomousMaxPerDay: 2,
    autonomousIdleHours: 12
  };
  const POLL_INTERVAL_MS = 20 * 1000;
  const POLL_TIMEOUT_MS = 8000;
  const STATUS_TIMEOUT_MS = 8000;
  const SYNC_TIMEOUT_MS = 25000;
  const DEFAULT_GATEWAY_ENDPOINT = 'https://xinchao.htw1.uk';
  const COLOR_SECONDARY = 'var(--text-secondary)';
  const COLOR_GREEN = '#34c759';
  const COLOR_ORANGE = '#ff9500';
  const COLOR_RED = '#ff3b30';

  let appState = null;
  let appDb = null;
  let controlsBound = false;
  let syncTimer = null;
  let syncQueue = Promise.resolve();
  let lastErrorToastAt = 0;
  let lastServerStatus = null;
  let syncEpoch = 0;
  let notificationPollTimer = null;
  let notificationPollInFlight = false;
  let notificationPollEpoch = 0;
  let notificationCursor = null;
  let notifyWarnAt = 0;
  let notificationClickListenerBound = false;
  let pendingOpenChatId = '';

  function clampInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.trunc(number)));
  }

  function normalizeClock(value, fallback) {
    const text = String(value || '').trim();
    const match = text.match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return fallback;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return fallback;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  function normalizeModelConfig(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: source.enabled === true,
      dailyLimit: clampInt(source.dailyLimit, 1, 1000, DEFAULT_MODEL_CONFIG.dailyLimit),
      windowStart: normalizeClock(source.windowStart, DEFAULT_MODEL_CONFIG.windowStart),
      windowEnd: normalizeClock(source.windowEnd, DEFAULT_MODEL_CONFIG.windowEnd),
      dreamMinIntervalHours: clampInt(
        source.dreamMinIntervalHours, 1, 168, DEFAULT_MODEL_CONFIG.dreamMinIntervalHours
      ),
      dreamMaxPerDay: clampInt(source.dreamMaxPerDay, 1, 12, DEFAULT_MODEL_CONFIG.dreamMaxPerDay)
    };
  }

  function normalizeNotificationConfig(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: source.enabled === true,
      targetChatId: String(source.targetChatId || '').trim().slice(0, 200),
      targetCharName: String(source.targetCharName || '').trim().slice(0, 80),
      autonomousMinIntervalHours: clampInt(
        source.autonomousMinIntervalHours,
        1,
        720,
        DEFAULT_NOTIFICATION_CONFIG.autonomousMinIntervalHours
      ),
      autonomousMaxPerDay: clampInt(
        source.autonomousMaxPerDay,
        1,
        24,
        DEFAULT_NOTIFICATION_CONFIG.autonomousMaxPerDay
      ),
      autonomousIdleHours: clampInt(
        source.autonomousIdleHours,
        1,
        720,
        DEFAULT_NOTIFICATION_CONFIG.autonomousIdleHours
      )
    };
  }

  function getModelConfig() {
    return normalizeModelConfig(appState && appState.globalSettings
      ? appState.globalSettings.xinchaoModel
      : null);
  }

  function getNotificationConfig() {
    return normalizeNotificationConfig(appState && appState.globalSettings
      ? appState.globalSettings.xinchaoNotifications
      : null);
  }

  function getTargetChat(config) {
    const active = config || getNotificationConfig();
    if (!active.targetChatId || !appState || !appState.chats || typeof appState.chats !== 'object') {
      return null;
    }
    return appState.chats[active.targetChatId] || null;
  }

  function getCharacterName(chat) {
    if (!chat) return '';
    return String(chat.name || chat.originalName || chat.id || '').trim().slice(0, 80);
  }

  function openChatFromNotification(chatId) {
    const id = String(chatId || '').trim();
    if (!id || !appState || !appState.chats || !appState.chats[id]) return false;
    try {
      if (typeof window.openChat === 'function') {
        window.openChat(id);
        return true;
      }
    } catch (error) {
      console.warn('[心潮] 打开通知对应聊天失败:', error && error.message ? error.message : error);
    }
    return false;
  }

  function openPendingNotificationChat() {
    const id = pendingOpenChatId;
    pendingOpenChatId = '';
    if (!id) return false;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('openChat');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch {}
    return openChatFromNotification(id);
  }

  function bindNotificationClickHandler() {
    if (notificationClickListenerBound) return;
    notificationClickListenerBound = true;
    try {
      const params = new URLSearchParams(window.location.search || '');
      const openChat = String(params.get('openChat') || '').trim();
      if (openChat) pendingOpenChatId = openChat;
    } catch {}
    if (typeof navigator !== 'undefined' && navigator.serviceWorker &&
      typeof navigator.serviceWorker.addEventListener === 'function') {
      navigator.serviceWorker.addEventListener('message', event => {
        if (event.data && event.data.type === 'OPEN_CHAT' && event.data.chatId) {
          openChatFromNotification(event.data.chatId);
        }
      });
    }
  }

  function getGatewayEndpoint() {
    try {
      if (typeof window.XinchaoIntegration?.getSidecarEndpoint === 'function') {
        return String(window.XinchaoIntegration.getSidecarEndpoint() || '').replace(/\/+$/, '');
      }
    } catch {}
    try {
      const saved = localStorage.getItem('ephone_xinchao_gateway_endpoint') ||
        localStorage.getItem('ephone_xinchao_interaction_endpoint') || '';
      return saved.trim().replace(/\/+$/, '') || DEFAULT_GATEWAY_ENDPOINT;
    } catch {
      return DEFAULT_GATEWAY_ENDPOINT;
    }
  }

  function getMemoryHeaders() {
    const extra = { 'Content-Type': 'application/json' };
    try {
      const vm = window.vectorMemoryManager;
      if (vm && typeof vm.getExternalMemoryRequestHeaders === 'function') {
        const config = getNotificationConfig();
        const chat = getTargetChat(config) ||
          (appState && appState.chats ? appState.chats[appState.activeChatId] : null) || {};
        return vm.getExternalMemoryRequestHeaders(chat, extra);
      }
    } catch {}
    try {
      const token = String(localStorage.getItem('vm_external_memory_bearer_token') || '').trim();
      if (token) extra.Authorization = `Bearer ${token}`;
    } catch {}
    return extra;
  }

  function setText(id, text, color) {
    const element = document.getElementById(id);
    if (!element) return;
    element.textContent = text;
    if (color) element.style.color = color;
  }

  function setModelSyncStatus(text, color) {
    setText('xinchao-model-sync-status', text, color || COLOR_SECONDARY);
  }

  function setNotificationStatus(text, color) {
    setText('xinchao-notifications-status', text, color || COLOR_SECONDARY);
  }

  function notifySyncError(message) {
    const now = Date.now();
    if (now - lastErrorToastAt < 30 * 1000) return;
    lastErrorToastAt = now;
    if (typeof window.showToast === 'function') {
      try { window.showToast('心潮设置同步失败：' + message, 'error'); } catch {}
    }
  }

  function loadModelControls() {
    const config = getModelConfig();
    const enabled = document.getElementById('xinchao-model-enabled-switch');
    const dailyLimit = document.getElementById('xinchao-model-daily-limit-input');
    const windowStart = document.getElementById('xinchao-model-window-start-input');
    const windowEnd = document.getElementById('xinchao-model-window-end-input');
    const dreamMin = document.getElementById('xinchao-dream-min-interval-input');
    const dreamMax = document.getElementById('xinchao-dream-max-per-day-input');
    if (enabled) enabled.checked = config.enabled;
    if (dailyLimit) dailyLimit.value = String(config.dailyLimit);
    if (windowStart) windowStart.value = config.windowStart;
    if (windowEnd) windowEnd.value = config.windowEnd;
    if (dreamMin) dreamMin.value = String(config.dreamMinIntervalHours);
    if (dreamMax) dreamMax.value = String(config.dreamMaxPerDay);
  }

  function captureModelControls() {
    if (!appState) return null;
    const config = getModelConfig();
    const enabled = document.getElementById('xinchao-model-enabled-switch');
    const dailyLimit = document.getElementById('xinchao-model-daily-limit-input');
    const windowStart = document.getElementById('xinchao-model-window-start-input');
    const windowEnd = document.getElementById('xinchao-model-window-end-input');
    const dreamMin = document.getElementById('xinchao-dream-min-interval-input');
    const dreamMax = document.getElementById('xinchao-dream-max-per-day-input');
    const next = normalizeModelConfig({
      enabled: enabled ? enabled.checked : config.enabled,
      dailyLimit: dailyLimit ? dailyLimit.value : config.dailyLimit,
      windowStart: windowStart ? windowStart.value : config.windowStart,
      windowEnd: windowEnd ? windowEnd.value : config.windowEnd,
      dreamMinIntervalHours: dreamMin ? dreamMin.value : config.dreamMinIntervalHours,
      dreamMaxPerDay: dreamMax ? dreamMax.value : config.dreamMaxPerDay
    });
    appState.globalSettings.xinchaoModel = next;
    if (dailyLimit) dailyLimit.value = String(next.dailyLimit);
    if (windowStart) windowStart.value = next.windowStart;
    if (windowEnd) windowEnd.value = next.windowEnd;
    if (dreamMin) dreamMin.value = String(next.dreamMinIntervalHours);
    if (dreamMax) dreamMax.value = String(next.dreamMaxPerDay);
    return next;
  }

  function populateChatSelect() {
    const select = document.getElementById('xinchao-notifications-chat-select');
    if (!select || !appState) return;
    const config = getNotificationConfig();
    select.innerHTML = '<option value="">请选择角色</option>';
    Object.values(appState.chats || {})
      .filter(chat => chat && !chat.isGroup)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'))
      .forEach(chat => {
        const option = document.createElement('option');
        option.value = chat.id;
        option.textContent = chat.name || chat.originalName || chat.id;
        select.appendChild(option);
      });
    select.value = config.targetChatId || '';
  }

  function loadNotificationControls() {
    const config = getNotificationConfig();
    const enabled = document.getElementById('xinchao-notifications-enabled-switch');
    const minInterval = document.getElementById('xinchao-notify-min-interval-input');
    const maxPerDay = document.getElementById('xinchao-notify-max-per-day-input');
    const idleHours = document.getElementById('xinchao-notify-idle-hours-input');
    populateChatSelect();
    if (enabled) enabled.checked = config.enabled;
    if (minInterval) minInterval.value = String(config.autonomousMinIntervalHours);
    if (maxPerDay) maxPerDay.value = String(config.autonomousMaxPerDay);
    if (idleHours) idleHours.value = String(config.autonomousIdleHours);
  }

  function readNotificationNumberInputs() {
    const config = getNotificationConfig();
    const minInterval = document.getElementById('xinchao-notify-min-interval-input');
    const maxPerDay = document.getElementById('xinchao-notify-max-per-day-input');
    const idleHours = document.getElementById('xinchao-notify-idle-hours-input');
    return normalizeNotificationConfig({
      ...config,
      autonomousMinIntervalHours: minInterval ? minInterval.value : config.autonomousMinIntervalHours,
      autonomousMaxPerDay: maxPerDay ? maxPerDay.value : config.autonomousMaxPerDay,
      autonomousIdleHours: idleHours ? idleHours.value : config.autonomousIdleHours
    });
  }

  async function saveNotificationConfig(patch) {
    if (!appState || !appDb) return null;
    const next = normalizeNotificationConfig({
      ...getNotificationConfig(),
      ...(patch || {})
    });
    appState.globalSettings.xinchaoNotifications = next;
    try {
      await appDb.globalSettings.put(appState.globalSettings);
    } catch (error) {
      console.warn('[心潮] 通知设置写入本地数据库失败:', error && error.message ? error.message : error);
    }
    scheduleSync();
    return next;
  }

  function buildSyncPayload() {
    const model = getModelConfig();
    const notifications = getNotificationConfig();
    const api = appState && appState.apiConfig ? appState.apiConfig : {};
    return {
      model: {
        enabled: model.enabled,
        providerBaseUrl: String(api.xinchaoProxyUrl || '').trim(),
        apiKey: String(api.xinchaoApiKey || '').trim(),
        model: String(api.xinchaoModel || '').trim(),
        dailyLimit: model.dailyLimit,
        windowStart: model.windowStart,
        windowEnd: model.windowEnd,
        dreamMinIntervalHours: model.dreamMinIntervalHours,
        dreamMaxPerDay: model.dreamMaxPerDay
      },
      notifications: {
        enabled: notifications.enabled,
        targetChatId: notifications.targetChatId,
        targetCharName: notifications.targetCharName,
        autonomousMinIntervalHours: notifications.autonomousMinIntervalHours,
        autonomousMaxPerDay: notifications.autonomousMaxPerDay,
        autonomousIdleHours: notifications.autonomousIdleHours
      }
    };
  }

  function applyServerStatus(status, options) {
    if (!status || typeof status !== 'object') return;
    lastServerStatus = status;
    const opts = options || {};
    const model = status.model || {};
    const notifications = status.notifications || {};
    const usage = status.usage || {};
    const quota = status.quota || {};
    const apiKeyInput = document.getElementById('xinchao-api-key');
    if (apiKeyInput) {
      apiKeyInput.placeholder = model.hasApiKey
        ? '已在 VPS 保存；留空保持不变'
        : '填写后只保存在自己的 VPS';
    }

    const parts = [opts.prefix || '已连接 VPS'];
    parts.push(`今日模型调用 ${Number(usage.count) || 0}/${Number(usage.limit) || 0}`);
    if (model.enabled) {
      parts.push('模型总开关已启用');
    } else {
      parts.push('模型总开关关闭');
    }
    if (dataEffective() === false) {
      if (notifications.enabled && !model.enabled) parts.push('自主念头等待模型启用');
    } else if (status.effective && status.effective.notificationsActive) {
      parts.push('自主念头通知已启用');
    }
    if (model.enabled && quota.allowed === false) {
      if (quota.reason === 'outside_window') parts.push('当前不在允许调用时段');
      else if (quota.reason === 'daily_limit') parts.push('今日模型调用已达上限');
    }
    const color = model.enabled
      ? (quota.allowed === false ? COLOR_ORANGE : COLOR_GREEN)
      : COLOR_SECONDARY;
    setModelSyncStatus(parts.join(' · '), color);

    function dataEffective() {
      return !status.effective || status.effective.modelEnabled !== true ? false : true;
    }
  }

  async function requestJson(path, options, timeoutMs) {
    const opts = options || {};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(timeoutMs) || STATUS_TIMEOUT_MS);
    try {
      const response = await fetch(getGatewayEndpoint() + path, {
        ...opts,
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data || data.ok === false) {
        const error = new Error(data && data.error ? data.error : `HTTP ${response.status}`);
        error.status = response.status;
        error.code = data && data.code ? data.code : '';
        throw error;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async function refreshServerStatus() {
    const epoch = syncEpoch;
    try {
      const headers = getMemoryHeaders();
      if (!headers.Authorization) {
        setModelSyncStatus('尚未同步：本机缺少外部记忆授权令牌', COLOR_ORANGE);
        return { ok: false, error: 'missing_memory_authorization' };
      }
      const data = await requestJson('/xinchao/settings', {
        method: 'GET',
        headers,
        cache: 'no-store'
      }, STATUS_TIMEOUT_MS);
      if (epoch !== syncEpoch) return { ok: true, stale: true };
      applyServerStatus(data.status);
      restartPolling({ resetCursor: false });
      return { ok: true };
    } catch (error) {
      if (epoch !== syncEpoch) return { ok: false, error: 'stale' };
      setModelSyncStatus('尚未连接到心潮服务端；保存时会重试', COLOR_ORANGE);
      return { ok: false, error: error && error.message ? error.message : String(error) };
    }
  }

  function scheduleSync() {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      syncNow({ source: 'notification-ui' });
    }, 450);
  }

  function syncNow(options) {
    syncEpoch += 1;
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    const task = syncQueue.then(async () => {
      setModelSyncStatus('正在同步到 VPS…', COLOR_SECONDARY);
      const headers = getMemoryHeaders();
      if (!headers.Authorization) throw new Error('本机缺少外部记忆授权令牌');
      const data = await requestJson('/xinchao/settings', {
        method: 'POST',
        headers,
        body: JSON.stringify(buildSyncPayload()),
        keepalive: true
      }, SYNC_TIMEOUT_MS);
      if (data.status) applyServerStatus(data.status, { prefix: '已同步到 VPS' });
      console.info('[心潮] 模型/自主念头设置已同步', data.restarted ? '（心潮已重启）' : '');
      restartPolling({ resetCursor: false });
      return data;
    }).catch((error) => {
      const message = error && error.message ? error.message : String(error);
      setModelSyncStatus('同步失败：' + message, COLOR_RED);
      if (getNotificationConfig().enabled) {
        setNotificationStatus('设置同步失败：' + message, COLOR_RED);
      }
      notifySyncError(message);
      console.warn('[心潮] 设置同步失败:', message);
      return { ok: false, error: message };
    });
    syncQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  function syncAfterSave() {
    return syncNow({ source: 'api-save' });
  }

  async function showLocalNotification(item) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    const title = String(item && item.title || '心潮').trim().slice(0, 120) || '心潮';
    const body = String(item && item.body || '').trim().slice(0, 2000);
    if (!body) return false;
    const config = getNotificationConfig();
    const chatId = String(item && item.targetChatId || config.targetChatId || '').trim();
    const id = item && item.id !== undefined ? String(item.id) : String(Date.now());
    const notificationOptions = {
      body,
      tag: `xinchao-${id}`,
      data: {
        type: 'xinchao',
        chatId: chatId || undefined,
        notificationId: id,
        timestamp: Date.now()
      },
      requireInteraction: true,
      renotify: true
    };
    try {
      if (window.notificationManager && typeof window.notificationManager.showNotification === 'function') {
        return await window.notificationManager.showNotification(title, notificationOptions);
      }
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        await registration.showNotification(title, notificationOptions);
        return true;
      }
    } catch (error) {
      console.warn('[心潮] 本地通知显示失败:', error && error.message ? error.message : error);
    }
    return false;
  }

  async function pollNotifications() {
    if (notificationPollInFlight) return;
    const config = getNotificationConfig();
    const modelConfig = getModelConfig();
    if (!config.enabled || !modelConfig.enabled) return;
    if (!config.targetChatId || !getTargetChat(config)) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    const epoch = notificationPollEpoch;
    notificationPollInFlight = true;
    try {
      const headers = getMemoryHeaders();
      if (!headers.Authorization) throw new Error('缺少外部记忆授权令牌');
      const query = notificationCursor === null
        ? ''
        : `?after=${encodeURIComponent(String(notificationCursor))}`;
      const data = await requestJson('/xinchao/notifications' + query, {
        method: 'GET',
        headers,
        cache: 'no-store'
      }, POLL_TIMEOUT_MS);
      if (epoch !== notificationPollEpoch) return;

      const items = Array.isArray(data.notifications) ? data.notifications : [];
      if (notificationCursor === null) {
        // 首次连接只建立游标，不把页面关闭期间积累的旧通知一次性弹出来。
        const latest = Number(data.latestId);
        notificationCursor = Number.isFinite(latest) ? latest : 0;
        setNotificationStatus('在线 · 正在等待自主念头', COLOR_GREEN);
        return;
      }

      let allShown = true;
      for (const item of items) {
        if (epoch !== notificationPollEpoch) return;
        const shown = await showLocalNotification(item);
        if (!shown) {
          allShown = false;
          setNotificationStatus('本地通知显示失败；请检查通知权限', COLOR_RED);
          break;
        }
        const id = Number(item && item.id);
        if (Number.isFinite(id)) notificationCursor = Math.max(notificationCursor || 0, id);
      }
      if (allShown) {
        const latest = Number(data.latestId);
        if (Number.isFinite(latest)) {
          notificationCursor = Math.max(notificationCursor || 0, latest);
        }
        setNotificationStatus('在线 · 正在等待自主念头', COLOR_GREEN);
      }
    } catch (error) {
      if (epoch !== notificationPollEpoch) return;
      setNotificationStatus('连接失败，将自动重试', COLOR_ORANGE);
      const now = Date.now();
      if (now - notifyWarnAt > 5 * 60 * 1000) {
        notifyWarnAt = now;
        console.warn('[心潮] 自主念头通知轮询失败:', error && error.message ? error.message : error);
      }
    } finally {
      notificationPollInFlight = false;
    }
  }

  function restartPolling(options) {
    const opts = options || {};
    if (notificationPollTimer) clearInterval(notificationPollTimer);
    notificationPollTimer = null;
    notificationPollEpoch += 1;
    if (opts.resetCursor === true) notificationCursor = null;

    const config = getNotificationConfig();
    const modelConfig = getModelConfig();
    if (!config.enabled) {
      setNotificationStatus('未启用');
      return;
    }
    if (!modelConfig.enabled) {
      setNotificationStatus('模型总开关关闭，自主念头不会生成', COLOR_ORANGE);
      return;
    }
    if (!config.targetChatId || !getTargetChat(config)) {
      setNotificationStatus('请选择有效的 Char', COLOR_RED);
      return;
    }
    if (!('Notification' in window)) {
      setNotificationStatus('当前浏览器不支持本地通知', COLOR_RED);
      return;
    }
    if (Notification.permission !== 'granted') {
      setNotificationStatus('需要通知权限；请点“测试本地通知”授权', COLOR_ORANGE);
      return;
    }
    if (lastServerStatus && lastServerStatus.effective &&
      lastServerStatus.effective.notificationsActive === false) {
      setNotificationStatus('服务端尚未启用，请重新保存设置', COLOR_ORANGE);
      return;
    }
    if (lastServerStatus && lastServerStatus.notifications &&
      lastServerStatus.notifications.targetChatId &&
      lastServerStatus.notifications.targetChatId !== config.targetChatId) {
      setNotificationStatus('服务端角色尚未同步，请稍等', COLOR_ORANGE);
      return;
    }

    notificationPollTimer = setInterval(() => { pollNotifications(); }, POLL_INTERVAL_MS);
    pollNotifications();
  }

  async function handleTestNotification() {
    const config = getNotificationConfig();
    const chat = getTargetChat(config);
    const title = getCharacterName(chat) || config.targetCharName || '心潮';
    if (!('Notification' in window)) {
      setNotificationStatus('当前浏览器不支持本地通知', COLOR_RED);
      if (typeof alert === 'function') alert('当前浏览器不支持本地通知。');
      return { ok: false, error: 'unsupported' };
    }

    let permission = Notification.permission;
    if (permission !== 'granted') {
      try {
        if (window.notificationManager && typeof window.notificationManager.requestPermission === 'function') {
          permission = (await window.notificationManager.requestPermission()) ? 'granted' : Notification.permission;
        } else {
          permission = await Notification.requestPermission();
        }
      } catch {
        permission = Notification.permission;
      }
    }
    if (permission !== 'granted') {
      setNotificationStatus('通知权限未授予；请在浏览器站点设置里允许通知', COLOR_RED);
      if (typeof alert === 'function') alert('通知权限未授予。请在浏览器的站点设置里允许通知后重试。');
      return { ok: false, error: 'permission_denied' };
    }

    const shown = await showLocalNotification({
      id: 'test-' + Date.now(),
      title,
      body: '本地通知测试成功。心潮的自主念头会这样出现在这里。',
      targetChatId: config.targetChatId
    });
    if (shown) {
      setNotificationStatus('测试通知已发送；页面保持打开时才能收到后续通知', COLOR_GREEN);
      if (config.enabled && getModelConfig().enabled) {
        notificationCursor = null;
        restartPolling({ resetCursor: true });
      }
    } else {
      setNotificationStatus('测试通知显示失败；请检查浏览器通知权限', COLOR_RED);
    }
    return { ok: shown };
  }

  function bindNotificationControls() {
    if (controlsBound) return;
    controlsBound = true;
    const enabled = document.getElementById('xinchao-notifications-enabled-switch');
    const chatSelect = document.getElementById('xinchao-notifications-chat-select');
    const testButton = document.getElementById('xinchao-test-notification-btn');
    const numericIds = [
      'xinchao-notify-min-interval-input',
      'xinchao-notify-max-per-day-input',
      'xinchao-notify-idle-hours-input'
    ];
    let permissionPromise = null;

    if (enabled) {
      enabled.addEventListener('change', async () => {
        if (enabled.checked && !getTargetChat()) {
          enabled.checked = false;
          setNotificationStatus('请先选择有效的 Char', COLOR_RED);
          return;
        }
        if (enabled.checked && 'Notification' in window && Notification.permission === 'default') {
          // 必须在用户手势里发起权限请求；不阻塞设置保存。
          if (window.notificationManager && typeof window.notificationManager.requestPermission === 'function') {
            permissionPromise = window.notificationManager.requestPermission();
          } else {
            permissionPromise = Notification.requestPermission().then(result => result === 'granted');
          }
          permissionPromise.catch(() => false);
        }
        await saveNotificationConfig({ enabled: enabled.checked });
        restartPolling({ resetCursor: true });
        if (permissionPromise) {
          const pending = permissionPromise;
          permissionPromise = null;
          pending.then(() => {
            if (getNotificationConfig().enabled && Notification.permission === 'granted') {
              notificationCursor = null;
              restartPolling({ resetCursor: true });
            }
          });
        }
      });
    }

    if (chatSelect) {
      chatSelect.addEventListener('change', async () => {
        const chatId = String(chatSelect.value || '').trim();
        const chat = chatId && appState.chats ? appState.chats[chatId] : null;
        if (chatId && !chat) {
          chatSelect.value = getNotificationConfig().targetChatId || '';
          setNotificationStatus('选择的角色不存在，请重新选择', COLOR_RED);
          return;
        }
        await saveNotificationConfig({
          targetChatId: chat ? chatId : '',
          targetCharName: chat ? getCharacterName(chat) : ''
        });
        restartPolling({ resetCursor: true });
      });
    }

    numericIds.forEach(id => {
      const input = document.getElementById(id);
      if (!input) return;
      input.addEventListener('change', async () => {
        const next = readNotificationNumberInputs();
        const minInterval = document.getElementById('xinchao-notify-min-interval-input');
        const maxPerDay = document.getElementById('xinchao-notify-max-per-day-input');
        const idleHours = document.getElementById('xinchao-notify-idle-hours-input');
        if (minInterval) minInterval.value = String(next.autonomousMinIntervalHours);
        if (maxPerDay) maxPerDay.value = String(next.autonomousMaxPerDay);
        if (idleHours) idleHours.value = String(next.autonomousIdleHours);
        await saveNotificationConfig(next);
        restartPolling({ resetCursor: true });
      });
    });

    if (testButton) {
      testButton.addEventListener('click', () => { handleTestNotification(); });
    }
  }

  function initXinchaoModelClient(state, db) {
    appState = state;
    appDb = db;
    bindNotificationClickHandler();
    loadModelControls();
    loadNotificationControls();
    bindNotificationControls();
    // 同步过一次以后，即使用户没打开设置页，也要让后台轮询跟随本机设置。
    refreshServerStatus();
    restartPolling({ resetCursor: true });
  }

  const XinchaoModel = {
    initXinchaoModelClient,
    captureModelControls,
    loadModelControls,
    loadNotificationControls,
    populateChatSelect,
    refreshServerStatus,
    syncAfterSave,
    syncNow,
    restartPolling,
    openPendingNotificationChat,
    _test: {
      DEFAULT_MODEL_CONFIG,
      DEFAULT_NOTIFICATION_CONFIG,
      normalizeModelConfig,
      normalizeNotificationConfig,
      normalizeClock,
      clampInt,
      buildSyncPayload,
      showLocalNotification,
      openChatFromNotification
    }
  };

  window.XinchaoModel = XinchaoModel;
  window.initXinchaoModelClient = initXinchaoModelClient;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XinchaoModel;
  }
})();
