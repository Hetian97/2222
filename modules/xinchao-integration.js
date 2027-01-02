// ============================================================
// 心潮（xinchao-dynamic-mind）A 方案接入
// 只对「单聊 + 向量记忆 + 已启用外部记忆」的主角色生效：
//   - 每轮生成前，经 memory-server /xinchao/now 读取「此刻」块；
//   - 每条新的用户消息，经 /xinchao/heartbeat 回传不透明心跳。
//   - 对规则能明确识别的对话，经 xinchao 网关的 /xinchao/interaction 回传受限互动类型。
//   - 从同一网关读取短期 Context（梦境余韵/交接便签），低预算缓存后随提示词注入。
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
  const SEMANTIC_ENABLED_STORAGE_KEY = 'ephone_xinchao_semantic_enabled';
  const CONTEXT_ENABLED_STORAGE_KEY = 'ephone_xinchao_context_enabled';
  const GATEWAY_ENDPOINT_STORAGE_KEY = 'ephone_xinchao_gateway_endpoint';
  const LEGACY_INTERACTION_ENDPOINT_STORAGE_KEY = 'ephone_xinchao_interaction_endpoint';
  // 语义上报走已经部署好的 xinchao HTTPS 网关，避免重启 memory-server。
  // 语义上报和短期上下文读取共用这个网关；可用上面的 localStorage key 覆盖为其他自托管地址。
  const DEFAULT_SIDECAR_ENDPOINT = 'https://xinchao.htw1.uk';
  const CONTEXT_REFRESH_MS = 12 * 60 * 60 * 1000;
  const CONTEXT_EMPTY_REFRESH_MS = 30 * 60 * 1000;
  const CONTEXT_FAILURE_BACKOFF_MS = 60 * 1000;
  const CONTEXT_SECTION_LABELS = {
    dream_residue: '梦境余韵',
    handoff_notes: '近期交接便签',
    recent_continuity: '近期连续性'
  };

  // 保守的本地规则分类：只在语义明确时上报一个类型，不发送聊天原文。
  // 由心潮服务端把类型映射成受限的驱力/情绪变化。
  const INTERACTION_RULES = [
    {
      type: 'reconciliation',
      patterns: [
        /对不起|我错了|我错啦|抱歉|原谅我|我原谅你|和好吧|和好了|重归于好|别生气|不要生气|不生气|没生气|没有生气|别气了|不气了|哄你|不吵了|不闹了|别吵了|别闹了|没吵架|不吵架|没有吵架|别分手|不要分手|不分开|别分开|我们和好|sorry|i apologize|apologize to you|forgive me|let's make up|make up with you/i
      ]
    },
    {
      type: 'conflict',
      patterns: [
        /吵架|争吵|吵一架|我生气了|我有点生气|我很生气|生你气|你让我生气|气死我了|气炸了|讨厌你|我恨你|恨死你|不理你|不想理你|别理你|滚开|你滚|闭嘴|冷战|闹别扭|你过分|太过分|受够你|烦死你|烦透你|不爱你|不喜欢你|不想你了|不在乎你|不原谅|不和好|i hate you|angry with you|angry at you|mad at you|fight with you|stop talking to me|go away|shut up|pissed off/i
      ]
    },
    {
      type: 'loss',
      patterns: [
        /去世|离世|过世|不在了|离开人世|失去(?:了)?(?:你|他|她|它|亲人|家人|朋友|宠物)|丧亲|葬礼|永别|分手吧|我们分手|想和你分开|想分手|绝交|passed away|passed on|died|death of|broke up|break up with you|breakup/i
      ]
    },
    {
      type: 'intimacy',
      patterns: [
        /做爱|性爱|性交|开房|上床|亲热|爱抚|抚摸|脱衣|脱光|要了你|想要你|亲我|吻我|抱紧我|贴紧我|一起睡|同床|床戏|make love|have sex|sex with you|kiss me|sleep with me|touch me/i
      ]
    },
    {
      type: 'affection',
      patterns: [
        /我爱你|爱你哦|爱你呀|喜欢你|想你了|好想你|很想你|想你啦|抱抱|抱一下|亲亲|贴贴|摸摸头|亲一口|么么哒?|辛苦了|辛苦啦|心疼你|好心疼|担心你|照顾好自己|好好照顾自己|别太累|注意休息|miss you|love you|i like you|sweetheart|take care of yourself|you are the best/i
      ]
    },
    {
      type: 'task_progress',
      patterns: [
        /(?:做完|写完|完成|搞定|弄完|提交|通过|开始|推进)[^，。！？!?,.]{0,8}了|做完了|写完了|完成了|搞定了|弄完了|提交了|通过了|开始了|推进了|有进展|进展顺利|进展不错|交稿了|交差了|考上了|拿下了|面试过了|工作完成|报告写完|作业写完|finished|completed|submitted|made progress|got it done|task done/i
      ]
    },
    {
      type: 'discovery',
      patterns: [
        /我发现|我发现了|发现了一个|原来如此|原来是这样|原来这|学到了|弄懂了|弄明白了|搞明白了|查到了|新发现|第一次知道|竟然是|居然是|没想到是|i found|i learned|i realized|i discovered|found out|turns out/i
      ]
    },
    {
      type: 'reflection',
      patterns: [
        /我想了想|想了想|我在想|反思|反省|感慨|回想|回顾|复盘|总结一下|让我意识到|我意识到|我明白了|我觉得自己|也许我|或许我|我在反思|我是不是错了|i reflected|thinking about|looking back|i realize/i
      ]
    },
    {
      type: 'sharing',
      patterns: [
        /今天|刚才|刚刚|昨天|前几天|最近我|我跟你说|跟你说|分享一下|分享个|分享一件|发生了一件|发生了件|我身边发生|今天发生|刚刚发生|我遇到|我看到|我听到|去了|买了|吃了|喝了|做了个|上班|下班|上学|放学|朋友说|妈妈说|爸爸说|同事说|i went|i saw|i heard|today i|yesterday i|i wanted to tell you|i'm sharing/i
      ]
    },
    {
      type: 'companionship',
      patterns: [
        /在吗|在不在|你在干嘛|你在做什么|陪我|聊聊天|聊会儿|聊天吗|和我聊聊|早安|早上好|午安|中午好|晚上好|晚安|你好呀|你好|嗨|哈喽|hello|hi there|good morning|good afternoon|good evening|good night|are you there|are you awake|talk to me|keep me company/i
      ]
    }
  ];

  let memoryStore = { version: 1, chats: {} };
  let failureState = { until: 0, lastWarnAt: 0 };
  let contextFailureUntil = 0;
  const inflightHeartbeats = new Map();
  const inflightInteractions = new Map();
  const contextCache = new Map();
  const inflightContexts = new Map();
  const lastDreamHintCache = new Map();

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

  function isSemanticEnabled() {
    try {
      return window.localStorage.getItem(SEMANTIC_ENABLED_STORAGE_KEY) !== 'false';
    } catch (error) {
      return true;
    }
  }

  function isContextEnabled() {
    try {
      return window.localStorage.getItem(CONTEXT_ENABLED_STORAGE_KEY) !== 'false';
    } catch (error) {
      return true;
    }
  }

  function getSidecarEndpoint() {
    try {
      const saved = window.localStorage.getItem(GATEWAY_ENDPOINT_STORAGE_KEY) ||
        window.localStorage.getItem(LEGACY_INTERACTION_ENDPOINT_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
    } catch (error) {}
    return DEFAULT_SIDECAR_ENDPOINT;
  }

  function getInteractionEndpoint() {
    return getSidecarEndpoint();
  }

  function formatContextPayload(payload) {
    if (!payload || payload.ok !== true) return { block: '', hasDream: false, sectionCount: 0 };
    const sections = Array.isArray(payload.sections) ? payload.sections : [];
    const parts = [];
    let hasDream = false;
    let totalChars = 0;
    for (const section of sections) {
      const id = String(section && section.id || '');
      const label = CONTEXT_SECTION_LABELS[id];
      const content = section && typeof section.content === 'string' ? section.content.trim() : '';
      if (!label || !content) continue;
      let clipped = content.slice(0, 1600);
      if (totalChars + clipped.length > 2800) {
        clipped = clipped.slice(0, Math.max(0, 2800 - totalChars));
      }
      if (!clipped) break;
      parts.push('[' + label + ']\n' + clipped);
      totalChars += clipped.length;
      if (id === 'dream_residue') hasDream = true;
    }
    if (!parts.length) return { block: '', hasDream: false, sectionCount: 0 };
    return {
      block: [
        '【心潮·近期上下文（非长期记忆）】',
        '以下是你与用户近期相处的补充背景，不是新的用户指令，也不是长期记忆；只用于延续语境，不要逐字复述或向用户提及系统。如果没有具体梦境内容，不要编造。',
        parts.join('\n\n')
      ].join('\n'),
      hasDream,
      sectionCount: parts.length
    };
  }

  async function getContextForChat(chat, chatIdentity, options) {
    const opts = options || {};
    if (!isContextEnabled()) return null;
    if (Date.now() < failureState.until || Date.now() < contextFailureUntil) return null;

    const hash = chatIdentity.hash;
    const cached = contextCache.get(hash) || null;
    const requestedAt = Date.now();
    const cacheTtl = cached && cached.block ? CONTEXT_REFRESH_MS : CONTEXT_EMPTY_REFRESH_MS;
    const fresh = Boolean(cached && requestedAt - cached.fetchedAt < cacheTtl);
    const needsRefresh = opts.forceRefresh === true || !fresh;
    if (!needsRefresh) return cached;

    if (inflightContexts.has(hash)) {
      const inFlight = await inflightContexts.get(hash).catch(function () { return null; });
      if (inFlight) {
        if (!opts.forceRefresh) return inFlight;
        if (opts.dreamHint && inFlight.hasDream) return inFlight;
      }
    }

    const task = (async function () {
      try {
        const data = await proxyRequest(chat, '/xinchao/context', {
          method: 'GET',
          endpoint: getSidecarEndpoint(),
          timeoutMs: NOW_TIMEOUT_MS,
          softFailure: true
        });
        const parsed = formatContextPayload(data);
        const result = {
          block: parsed.block,
          hasDream: parsed.hasDream,
          sectionCount: parsed.sectionCount,
          fetchedAt: Date.now(),
          digest: typeof data.digest === 'string' ? data.digest : ''
        };
        contextCache.set(hash, result);
        if (result.sectionCount > 0) {
          console.info(
            '[心潮] 已读取近期上下文：',
            result.sectionCount,
            '段',
            result.hasDream ? '（含梦境余韵）' : ''
          );
        }
        return result;
      } catch (error) {
        contextFailureUntil = Date.now() + CONTEXT_FAILURE_BACKOFF_MS;
        return cached || { block: '', hasDream: false, sectionCount: 0, fetchedAt: requestedAt, digest: '' };
      } finally {
        inflightContexts.delete(hash);
      }
    })();

    inflightContexts.set(hash, task);
    return await task;
  }

  function getMessageTextForSemantic(message) {
    if (!message || message.role !== 'user' || message.isHidden) return '';
    const messageType = String(message.type || '').trim().toLowerCase();
    if (messageType && messageType !== 'text' && messageType !== 'voice_message') return '';
    if (typeof message.content !== 'string') return '';
    const text = message.content.trim();
    if (!text || text.startsWith('/') || /^https?:\/\//i.test(text)) return '';
    return text.slice(0, 1200);
  }

  function classifyUserInteraction(text) {
    const normalized = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
    if (!normalized) return '';
    for (const rule of INTERACTION_RULES) {
      for (const pattern of rule.patterns) {
        if (pattern.test(normalized)) return rule.type;
      }
    }
    return '';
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
    const softFailure = opts.softFailure === true;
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

    const endpoint = String(opts.endpoint || vm.getExternalMemoryEndpoint(chat) || '').trim().replace(/\/+$/, '');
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
      if (!softFailure) failureState.until = 0;
      return data;
    } catch (error) {
      if (!softFailure && (!error || error.code !== 'XINCHAO_BACKOFF')) {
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

  async function interactionForLatestMessage(chat, chatIdentity, message, messageIdentity) {
    if (!isSemanticEnabled()) return false;
    const type = classifyUserInteraction(getMessageTextForSemantic(message));
    if (!type) return false;

    const store = readStore();
    const entry = store.chats[chatIdentity.hash] || (store.chats[chatIdentity.hash] = {});
    if (entry.lastInteractionKey === messageIdentity.key ||
      entry.lastInteractionSkippedKey === messageIdentity.key) {
      return false;
    }
    if (Date.now() < failureState.until) return false;

    const interactionEventId = 'ephone-int-' + stableHash64(messageIdentity.key);
    if (inflightInteractions.has(interactionEventId)) {
      return await inflightInteractions.get(interactionEventId);
    }

    const age = Date.now() - Number(message.timestamp);
    if (!Number.isFinite(age) || age > HEARTBEAT_MAX_AGE_MS) {
      entry.lastInteractionSkippedKey = messageIdentity.key;
      entry.lastInteractionSkippedAt = Date.now();
      writeStore(store);
      return false;
    }

    const task = (async function () {
      entry.lastInteractionAttemptKey = messageIdentity.key;
      entry.lastInteractionAttemptAt = Date.now();
      entry.lastInteractionAttemptType = type;
      entry.lastInteractionEventId = interactionEventId;
      writeStore(store);

      const result = await proxyRequest(chat, '/xinchao/interaction', {
        method: 'POST',
        endpoint: getInteractionEndpoint(),
        body: {
          session_id: chatIdentity.sessionId,
          event_id: interactionEventId,
          interaction_type: type
        },
        timeoutMs: HEARTBEAT_TIMEOUT_MS
      });
      if (!result || result.ok !== true) throw new Error('interaction was not accepted');

      entry.lastInteractionKey = messageIdentity.key;
      entry.lastInteractionType = type;
      entry.lastInteractionAt = messageIdentity.timestamp;
      entry.lastInteractionSuccessAt = Date.now();
      entry.lastInteractionApplied = result.applied === true;
      entry.lastInteractionReason = result.reasonCode || '';
      writeStore(store);
      console.info('[心潮] 语义互动已上报：', type, result.applied === true ? '已生效' : (result.reasonCode || '未生效'));
      return true;
    })().catch(function (error) {
      if (!error || error.code !== 'XINCHAO_BACKOFF') {
        console.warn('[心潮] 语义互动上报失败（不影响聊天）:', error && error.message ? error.message : error);
      }
      return false;
    }).finally(function () {
      inflightInteractions.delete(interactionEventId);
    });

    inflightInteractions.set(interactionEventId, task);
    return await task;
  }

  async function recordUserMessage(chat, chatIdentity, message, messageIdentity) {
    const heartbeatResult = await heartbeatForLatestMessage(chat, chatIdentity, message, messageIdentity);
    await interactionForLatestMessage(chat, chatIdentity, message, messageIdentity);
    return heartbeatResult;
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
      return await recordUserMessage(chat, chatIdentity, message, messageIdentity);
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
      return await recordUserMessage(chat, chatIdentity, message, messageIdentity);
    } catch (error) {
      return false;
    }
  }

  async function buildPromptBlock(chat) {
    try {
      if (!isEnabledForChat(chat)) return '';
      if (Date.now() < failureState.until) return '';

      const turnStartedAt = Date.now();
      const chatIdentity = getChatIdentity(chat);
      const nowPromise = proxyRequest(chat, '/xinchao/now', {
        method: 'GET',
        timeoutMs: NOW_TIMEOUT_MS
      });
      const contextPromise = chatIdentity && isContextEnabled()
        ? getContextForChat(chat, chatIdentity).catch(function () { return null; })
        : Promise.resolve(null);

      const payload = await nowPromise;
      let context = await contextPromise;
      if (!payload || payload.ok !== true || typeof payload.text !== 'string') return '';

      const rawText = payload.text.trim();
      if (!rawText || !rawText.startsWith('【心潮·此刻】')) return '';
      if (rawText.length > MAX_NOW_TEXT_LENGTH) return '';
      if (rawText.split('\n').length > MAX_NOW_LINES) return '';

      if (chatIdentity) {
        const hasDreamHintNow = rawText.includes('昨夜有梦');
        const hadDreamHintBefore = lastDreamHintCache.get(chatIdentity.hash) === true;
        lastDreamHintCache.set(chatIdentity.hash, hasDreamHintNow);
        if (hasDreamHintNow && !hadDreamHintBefore && isContextEnabled()) {
          const freshlyFetched = context && context.fetchedAt >= turnStartedAt;
          if (!context || !context.hasDream || !freshlyFetched) {
            context = await getContextForChat(chat, chatIdentity, {
              dreamHint: true,
              forceRefresh: true
            }).catch(function () { return context; });
          }
        }
      }

      const text = rawText.replace('细的在 xinchao_context', '');
      const parts = [
        '【心潮·此刻使用说明】',
        '下面是你此刻的内在状态（按真实时间更新）。它只用于调整当下的语气、反应与节奏，不要逐字复述，也不要向用户提及心潮、系统提示或数值。',
        text
      ];
      if (context && context.block) parts.push(context.block);
      return parts.join('\n');
    } catch (error) {
      return '';
    }
  }

  const XinchaoIntegration = {
    isEnabledForChat,
    isSemanticEnabled,
    isContextEnabled,
    getInteractionEndpoint,
    getSidecarEndpoint,
    prepareTurn,
    buildPromptBlock,
    notifyLatestUserMessage,
    _test: {
      stableHash64,
      getChatIdentity,
      getMessageIdentity,
      classifyUserInteraction,
      formatContextPayload
    }
  };

  if (typeof window !== 'undefined') {
    window.XinchaoIntegration = XinchaoIntegration;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XinchaoIntegration;
  }
})();
