// ============================================================
// 心潮（xinchao-dynamic-mind）A 方案接入
// 只对「单聊 + 向量记忆 + 已启用外部记忆」的主角色生效：
//   - 每轮生成前，经 memory-server /xinchao/now 读取「此刻」块；
//   - 每条新的用户消息，经 /xinchao/heartbeat 回传不透明心跳。
// 心潮的 SERVICE_TOKEN 只保存在 VPS；本模块不接触任何心潮令牌。
// 心潮不可用时静默降级，绝不阻挡聊天和现有记忆系统。
// ============================================================
(function () {
  'use strict';

  const STORAGE_KEY = 'ephone_xinchao_state_v1';
  const STORAGE_CHAT_LIMIT = 12;
  const HEARTBEAT_MAX_AGE_MS = 15 * 60 * 1000;
  // 经公网（尤其 Cloudflare 冷连接）到 memory-server 的 TLS/往返可超过 1 秒；
  // 5 秒留足余量。连接正常且复用时通常远低于此值。
  const HEARTBEAT_TIMEOUT_MS = 5000;
  const NOW_TIMEOUT_MS = 5000;
  const FAILURE_BACKOFF_MS = 30 * 1000;
  const WARN_INTERVAL_MS = 5 * 60 * 1000;
  const MAX_NOW_TEXT_LENGTH = 2000;
  const MAX_NOW_LINES = 16;

  let memoryStore = { version: 1, chats: {} };
  let failureState = { until: 0, lastWarnAt: 0 };
  const inflightHeartbeats = new Map();

  function stableHash64(value) {
    const text = String(value || '');
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code + i;
      h2 = Math.imul(h2, 0x85ebca6b);
      h2 ^= h2 >>> 13;
    }
    return (h1 >>> 0).toString(16).padStart(8, '0') +
      (h2 >>> 0).toString(16).padStart(8, '0');
  }

  function isEnabledForChat(chat) {
    if (!chat || chat.isGroup) return false;
    try {
      if (window.localStorage && window.localStorage.getItem('ephone_xinchao_integration_enabled') === 'false') {
        return false;
      }
    } catch (error) {}

    const vm = window.vectorMemoryManager;
    if (!vm) return false;
    try {
      if (typeof vm.isExternalMemoryEnabled === 'function' && !vm.isExternalMemoryEnabled(chat)) {
        return false;
      }
      const memoryMode = String(chat.settings && chat.settings.memoryMode || '').trim().toLowerCase();
      return memoryMode === 'vector';
    } catch (error) {
      return false;
    }
  }

  function getChatIdentity(chat) {
    const id = String(chat && (chat.id || chat.chatId) || '').trim();
    if (!id) return null;
    const hash = stableHash64('xinchao-chat|' + id);
    return {
      id,
      hash,
      sessionId: 'ephone-' + hash
    };
  }

  function findLatestUserMessage(chat) {
    const history = chat && Array.isArray(chat.history) ? chat.history : [];
    for (let i = history.length - 1; i >= 0; i--) {
      const message = history[i];
      if (message && message.role === 'user' && !message.isHidden) {
        return message;
      }
    }
    return null;
  }

  function getMessageIdentity(chatIdentity, message) {
    const timestamp = Number(message && message.timestamp);
    if (!chatIdentity || !Number.isFinite(timestamp) || timestamp <= 0) return null;
    const key = chatIdentity.hash + ':' + Math.trunc(timestamp);
    return {
      key,
      timestamp,
      eventId: 'ephone-' + stableHash64(key)
    };
  }

  function readStore() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1 && parsed.chats && typeof parsed.chats === 'object') {
          memoryStore = parsed;
        }
      }
    } catch (error) {}
    if (!memoryStore.chats || typeof memoryStore.chats !== 'object') {
      memoryStore = { version: 1, chats: {} };
    }
    return memoryStore;
  }

  function writeStore(store) {
    memoryStore = store;
    try {
      const entries = Object.entries(store.chats || {});
      if (entries.length > STORAGE_CHAT_LIMIT) {
        entries.sort(function (a, b) {
          return Number(b[1] && b[1].lastAttemptAt || 0) - Number(a[1] && a[1].lastAttemptAt || 0);
        });
        store.chats = Object.fromEntries(entries.slice(0, STORAGE_CHAT_LIMIT));
      }
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (error) {}
  }

  function warnUnavailable(error) {
    const now = Date.now();
    if (now - failureState.lastWarnAt < WARN_INTERVAL_MS) return;
    failureState.lastWarnAt = now;
    console.warn('[心潮] 暂时不可用，本轮不注入 / 不重试，聊天和记忆不受影响：', error && error.message ? error.message : error);
  }

  function markFailure(error) {
    failureState.until = Date.now() + FAILURE_BACKOFF_MS;
    warnUnavailable(error);
  }

  async function proxyRequest(chat, path, options) {
    const opts = options || {};
    if (Date.now() < failureState.until) {
      const backoffError = new Error('xinchao backoff');
      backoffError.code = 'XINCHAO_BACKOFF';
      throw backoffError;
    }

    const vm = window.vectorMemoryManager;
    if (!vm ||
      typeof vm.getExternalMemoryEndpoint !== 'function' ||
      typeof vm.getExternalMemoryRequestHeaders !== 'function') {
      throw new Error('external memory endpoint is unavailable');
    }

    const endpoint = String(vm.getExternalMemoryEndpoint(chat) || '').trim().replace(/\/+$/, '');
    if (!endpoint) throw new Error('external memory endpoint is empty');

    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, Number(opts.timeoutMs) || NOW_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint + path, {
        method: opts.method || 'GET',
        headers: vm.getExternalMemoryRequestHeaders(chat, {
          'Content-Type': 'application/json'
        }),
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }
      const data = await response.json();
      if (!data || typeof data !== 'object') {
        throw new Error('invalid response');
      }
      failureState.until = 0;
      return data;
    } catch (error) {
      if (!error || error.code !== 'XINCHAO_BACKOFF') {
        markFailure(error && error.name === 'AbortError' ? new Error('timeout') : error);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function heartbeatForLatestMessage(chat, chatIdentity, message, messageIdentity) {
    const store = readStore();
    const entry = store.chats[chatIdentity.hash] || (store.chats[chatIdentity.hash] = {});
    if (entry.lastSentKey === messageIdentity.key || entry.lastSkippedKey === messageIdentity.key) {
      return false;
    }
    if (Date.now() < failureState.until) return false;

    if (inflightHeartbeats.has(messageIdentity.eventId)) {
      return await inflightHeartbeats.get(messageIdentity.eventId);
    }

    const age = Date.now() - Number(message.timestamp);
    if (!Number.isFinite(age) || age > HEARTBEAT_MAX_AGE_MS) {
      // 刚接入或重载页面时，不给半小时/几天前的旧消息补心跳；
      // 避免心潮误以为用户“刚刚来过”。
      entry.lastSkippedKey = messageIdentity.key;
      entry.lastSkippedAt = Date.now();
      writeStore(store);
      return false;
    }

    const task = (async function () {
      entry.lastAttemptKey = messageIdentity.key;
      entry.lastAttemptAt = Date.now();
      entry.lastEventId = messageIdentity.eventId;
      writeStore(store);

      const result = await proxyRequest(chat, '/xinchao/heartbeat', {
        method: 'POST',
        body: {
          session_id: chatIdentity.sessionId,
          event_id: messageIdentity.eventId
        },
        timeoutMs: HEARTBEAT_TIMEOUT_MS
      });
      if (!result || result.ok !== true) throw new Error('heartbeat was not accepted');

      entry.lastSentKey = messageIdentity.key;
      entry.lastSentAt = messageIdentity.timestamp;
      entry.lastSuccessAt = Date.now();
      writeStore(store);
      return true;
    })().catch(function (error) {
      if (!error || error.code !== 'XINCHAO_BACKOFF') {
        console.warn('[心潮] 心跳回传失败（不影响聊天）:', error && error.message ? error.message : error);
      }
      return false;
    }).finally(function () {
      inflightHeartbeats.delete(messageIdentity.eventId);
    });

    inflightHeartbeats.set(messageIdentity.eventId, task);
    return await task;
  }

  async function prepareTurn(chat, responseOptions) {
    try {
      if (!isEnabledForChat(chat)) return false;
      const options = responseOptions || {};
      if (options.externalMcpBackground) return false;
      const actionType = String(options.memoryActionType || 'reply').trim().toLowerCase();
      if (actionType !== 'reply') return false;

      const chatIdentity = getChatIdentity(chat);
      const message = findLatestUserMessage(chat);
      if (!chatIdentity || !message) return false;
      const messageIdentity = getMessageIdentity(chatIdentity, message);
      if (!messageIdentity) return false;
      return await heartbeatForLatestMessage(chat, chatIdentity, message, messageIdentity);
    } catch (error) {
      return false;
    }
  }

  async function notifyLatestUserMessage(chat) {
    try {
      if (!isEnabledForChat(chat)) return false;
      const chatIdentity = getChatIdentity(chat);
      const message = findLatestUserMessage(chat);
      if (!chatIdentity || !message) return false;
      const messageIdentity = getMessageIdentity(chatIdentity, message);
      if (!messageIdentity) return false;
      return await heartbeatForLatestMessage(chat, chatIdentity, message, messageIdentity);
    } catch (error) {
      return false;
    }
  }

  async function buildPromptBlock(chat) {
    try {
      if (!isEnabledForChat(chat)) return '';
      if (Date.now() < failureState.until) return '';

      const payload = await proxyRequest(chat, '/xinchao/now', {
        method: 'GET',
        timeoutMs: NOW_TIMEOUT_MS
      });
      if (!payload || payload.ok !== true || typeof payload.text !== 'string') return '';

      const text = payload.text.trim();
      if (!text || !text.startsWith('【心潮·此刻】')) return '';
      if (text.length > MAX_NOW_TEXT_LENGTH) return '';
      if (text.split('\n').length > MAX_NOW_LINES) return '';

      return [
        '【心潮·此刻使用说明】',
        '下面是你此刻的内在状态（按真实时间更新）。它只用于调整当下的语气、反应与节奏，不要逐字复述，也不要向用户提及心潮、系统提示或数值。',
        text
      ].join('\n');
    } catch (error) {
      return '';
    }
  }

  const XinchaoIntegration = {
    isEnabledForChat,
    prepareTurn,
    buildPromptBlock,
    notifyLatestUserMessage,
    _test: {
      stableHash64,
      getChatIdentity,
      getMessageIdentity
    }
  };

  if (typeof window !== 'undefined') {
    window.XinchaoIntegration = XinchaoIntegration;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XinchaoIntegration;
  }
})();
