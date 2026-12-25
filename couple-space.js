// ========== 情侣空间 ==========
const COUPLE_SPACE_STORAGE_KEY = 'coupleSpaces';

async function getCoupleAlbumPhotos(charId) {
  let indexedPhotos = [];
  try {
    if (window.db && db.coupleAlbumPhotos) {
      const records = await db.coupleAlbumPhotos
        .where('chatId')
        .equals(charId)
        .sortBy('timestamp');
      indexedPhotos = records.map(r => r.photo).filter(Boolean);
    }
  } catch(e) {
    console.error('读取IndexedDB相册失败', e);
  }

  // 兼容旧数据
  let legacyPhotos = [];
  try {
    legacyPhotos = JSON.parse(
      localStorage.getItem('coupleAlbum_' + charId) || '[]'
    );
  } catch(e) {
    legacyPhotos = [];
  }

  const merged = [];
  const seen = new Set();
  [...legacyPhotos, ...indexedPhotos].forEach(photo => {
    if (!photo) return;
    const key = photo.id != null
      ? 'id:' + photo.id
      : [photo.timestamp || '', photo.author || '', photo.description || '', photo.url || ''].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(photo);
  });
  return merged.sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
}

function readCoupleSpaceJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value == null ? fallback : value;
  } catch(e) {
    return fallback;
  }
}

function getCoupleSpaceVisibleCount(settings, key, fallback) {
  const value = Number(settings && settings[key]);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

function truncateCoupleSpaceText(value, maxLength = 120) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + '…';
}

function formatCoupleSpaceDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('zh-CN');
}

function getCoupleSpaceItemTime(item) {
  if (!item) return 0;
  const raw = item.createdAt ?? item.timestamp ?? item.sleepAt ?? item.date;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw !== 'string' || !raw.trim()) return 0;
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function takeRecentCoupleSpaceItems(items, author, count) {
  if (count <= 0) return [];
  return items
    .map((item, index) => ({ item, index, time: getCoupleSpaceItemTime(item) }))
    .filter(entry => entry.item && entry.item.author === author)
    .sort((a, b) => (b.time - a.time) || (b.index - a.index))
    .slice(0, count)
    .map(entry => entry.item);
}

function getRelevantCoupleAnniversaries(items, count) {
  if (count <= 0) return [];
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return items.map(item => {
    const original = new Date(String(item.date || '') + 'T00:00:00');
    const occurrence = new Date(now.getFullYear(), original.getMonth(), original.getDate());
    if (occurrence < now) occurrence.setFullYear(occurrence.getFullYear() + 1);
    const days = Number.isNaN(occurrence.getTime()) ? 99999 : Math.round((occurrence - now) / 86400000);
    return { item, days };
  }).sort((a, b) => a.days - b.days).slice(0, count);
}

/**
 * 生成普通私聊和线下模式共用的情侣空间内容上下文。
 * 总开关位于角色聊天设置；各模块的 chatContextEnabled 默认关闭。
 */
async function getCoupleSpaceContextForChat(charId) {
  const chat = state && state.chats ? state.chats[charId] : null;
  if (!chat || !chat.settings) return '';
  if ((chat.settings.enableCoupleSpaceContent ?? chat.settings.coupleSpaceContent) !== true) return '';
  if (!getCoupleSpaces().some(space => space.charId === charId)) return '';

  const charName = chat.name || chat.originalName || '角色';
  const userName = chat.settings.myNickname || '我';
  const sections = [];
  const addSection = (title, lines) => {
    const usefulLines = lines.filter(Boolean);
    if (usefulLines.length) sections.push(`## ${title}\n${usefulLines.join('\n')}`);
  };

  const diarySettings = readCoupleSpaceJson('coupleDiarySettings_' + charId, {});
  if (diarySettings.chatContextEnabled === true) {
    const diaries = readCoupleSpaceJson('coupleDiaries_' + charId, []);
    const userCount = getCoupleSpaceVisibleCount(diarySettings, 'visibleUserDiaryCount', 3);
    const charCount = getCoupleSpaceVisibleCount(diarySettings, 'visibleCharDiaryCount', 3);
    const lines = [];
    takeRecentCoupleSpaceItems(diaries, 'user', userCount).forEach(item => {
      lines.push(`- ${userName}的日记｜${formatCoupleSpaceDate(item.timestamp || item.createdAt)}｜《${truncateCoupleSpaceText(item.title || '无题', 40)}》：${truncateCoupleSpaceText(item.content)}`);
    });
    takeRecentCoupleSpaceItems(diaries, 'char', charCount).forEach(item => {
      lines.push(`- ${charName}的日记｜${formatCoupleSpaceDate(item.timestamp || item.createdAt)}｜《${truncateCoupleSpaceText(item.title || '无题', 40)}》：${truncateCoupleSpaceText(item.content)}`);
    });
    addSection('情侣空间·日记', lines);
  }

  const albumSettings = readCoupleSpaceJson('coupleAlbumSettings_' + charId, {});
  if (albumSettings.chatContextEnabled === true) {
    const photos = await getCoupleAlbumPhotos(charId);
    const userCount = getCoupleSpaceVisibleCount(albumSettings, 'visibleUserPhotoCount', 3);
    const charCount = getCoupleSpaceVisibleCount(albumSettings, 'visibleCharPhotoCount', 3);
    const lines = [];
    takeRecentCoupleSpaceItems(photos, 'user', userCount).forEach(item => {
      const tags = Array.isArray(item.tags) && item.tags.length ? `｜标签：${item.tags.join('、')}` : '';
      lines.push(`- ${userName}的照片｜${formatCoupleSpaceDate(item.timestamp || item.createdAt)}｜${truncateCoupleSpaceText(item.description || '无配文')}${tags}`);
    });
    takeRecentCoupleSpaceItems(photos, 'char', charCount).forEach(item => {
      const tags = Array.isArray(item.tags) && item.tags.length ? `｜标签：${item.tags.join('、')}` : '';
      lines.push(`- ${charName}的照片｜${formatCoupleSpaceDate(item.timestamp || item.createdAt)}｜${truncateCoupleSpaceText(item.description || '无配文')}${tags}`);
    });
    addSection('情侣空间·相册', lines);
  }

  const annivSettings = readCoupleSpaceJson('coupleAnnivSettings_' + charId, {});
  if (annivSettings.chatContextEnabled === true) {
    const anniversaries = readCoupleSpaceJson('coupleAnniv_' + charId, []);
    const count = getCoupleSpaceVisibleCount(annivSettings, 'visibleAnniversaries', 10);
    const ranked = getRelevantCoupleAnniversaries(anniversaries, count);
    addSection('情侣空间·纪念日', ranked.map(({ item, days }) =>
      `- ${truncateCoupleSpaceText(item.title || '未命名纪念日', 50)}｜${item.date || '日期未知'}${days < 99999 ? `｜距下次${days}天` : ''}${item.reason ? `｜${truncateCoupleSpaceText(item.reason, 80)}` : ''}`
    ));
  }

  const simpleModules = [
    {
      title: '情侣空间·清单', dataKey: 'coupleChecklist_', settingsKey: 'coupleChecklistSettings_',
      charKey: 'visibleCharItems', userKey: 'visibleUserItems', defaults: [10, 10],
      format: item => `${item.done ? '已完成' : '待完成'}｜${truncateCoupleSpaceText(item.title || item.content, 100)}${item.category ? `｜${item.category}` : ''}`
    },
    {
      title: '情侣空间·留言板', dataKey: 'coupleMessages_', settingsKey: 'coupleMessageSettings_',
      charKey: 'visibleCharMessages', userKey: 'visibleUserMessages', defaults: [10, 10],
      format: item => `${formatCoupleSpaceDate(item.createdAt || item.timestamp)}｜${truncateCoupleSpaceText(item.content || item.message || item.text)}`
    },
    {
      title: '情侣空间·心情', dataKey: 'coupleMoods_', settingsKey: 'coupleMoodSettings_',
      charKey: 'visibleCharMoods', userKey: 'visibleUserMoods', defaults: [10, 10],
      format: item => `${formatCoupleSpaceDate(item.createdAt || item.timestamp)}｜${item.moodType || item.mood || '未标注'}：${truncateCoupleSpaceText(item.content || item.note)}`
    },
    {
      title: '情侣空间·时间线', dataKey: 'coupleTimeline_', settingsKey: 'coupleTimelineSettings_',
      charKey: 'visibleCharItems', userKey: 'visibleUserItems', defaults: [10, 10],
      format: item => `${formatCoupleSpaceDate(item.createdAt || item.timestamp || item.date)}｜${truncateCoupleSpaceText(item.title || '未命名记录', 50)}：${truncateCoupleSpaceText(item.content)}`
    },
    {
      title: '情侣空间·情书', dataKey: 'coupleLetters_', settingsKey: 'coupleLetterSettings_',
      charKey: 'visibleCharLetters', userKey: 'visibleUserLetters', defaults: [5, 5],
      format: item => `${formatCoupleSpaceDate(item.createdAt || item.timestamp)}｜《${truncateCoupleSpaceText(item.title || '无题', 50)}》：${truncateCoupleSpaceText(item.content)}`
    },
    {
      title: '情侣空间·位置', dataKey: 'coupleLocations_', settingsKey: 'coupleLocSettings_',
      charKey: 'visibleCharLocations', userKey: 'visibleUserLocations', defaults: [10, 10],
      format: item => `${formatCoupleSpaceDate(item.createdAt || item.timestamp)}｜${truncateCoupleSpaceText(item.name || '未命名地点', 50)}${item.address ? `｜${truncateCoupleSpaceText(item.address, 80)}` : ''}${item.description ? `｜${truncateCoupleSpaceText(item.description, 80)}` : ''}`
    },
    {
      title: '情侣空间·睡眠', dataKey: 'coupleSleep_', settingsKey: 'coupleSleepSettings_',
      charKey: 'visibleCharSleeps', userKey: 'visibleUserSleeps', defaults: [10, 10],
      format: item => `${formatCoupleSpaceDate(item.sleepAt || item.createdAt)}｜入睡：${truncateCoupleSpaceText(item.sleepNote || '无备注', 60)}${item.wakeNote ? `｜起床：${truncateCoupleSpaceText(item.wakeNote, 60)}` : ''}${item.quality ? `｜质量：${item.quality}` : ''}`
    }
  ];

  simpleModules.forEach(config => {
    const settings = readCoupleSpaceJson(config.settingsKey + charId, {});
    if (settings.chatContextEnabled !== true) return;
    const items = readCoupleSpaceJson(config.dataKey + charId, []);
    const charCount = getCoupleSpaceVisibleCount(settings, config.charKey, config.defaults[0]);
    const userCount = getCoupleSpaceVisibleCount(settings, config.userKey, config.defaults[1]);
    const lines = [];
    takeRecentCoupleSpaceItems(items, 'user', userCount).forEach(item => lines.push(`- ${userName}｜${config.format(item)}`));
    takeRecentCoupleSpaceItems(items, 'char', charCount).forEach(item => lines.push(`- ${charName}｜${config.format(item)}`));
    addSection(config.title, lines);
  });

  const gardenSettings = readCoupleSpaceJson('coupleGardenSettings_' + charId, {});
  if (gardenSettings.chatContextEnabled === true) {
    const garden = readCoupleSpaceJson('coupleGarden_' + charId, {});
    const waters = Array.isArray(garden.waterLogs) ? garden.waterLogs : [];
    const hasGardenData = waters.length > 0 || garden.treeName || Number(garden.totalCoins) > 0;
    if (hasGardenData) {
      const stages = [
        { min: 0, name: '种子' }, { min: 1, name: '嫩芽' }, { min: 31, name: '小树苗' },
        { min: 101, name: '小树' }, { min: 301, name: '大树' }, { min: 601, name: '开花' }, { min: 1001, name: '结果' }
      ];
      const totalCoins = Number(garden.totalCoins) || 0;
      const stage = [...stages].reverse().find(item => totalCoins >= item.min) || stages[0];
      const lines = [`- 概况｜${garden.treeName || '情侣树'}｜${stage.name}｜累计收益${totalCoins.toFixed(2)}元｜浇水${waters.length}次`];
      const charCount = getCoupleSpaceVisibleCount(gardenSettings, 'visibleCharWaters', 10);
      const userCount = getCoupleSpaceVisibleCount(gardenSettings, 'visibleUserWaters', 10);
      takeRecentCoupleSpaceItems(waters, 'user', userCount).forEach(item => lines.push(`- ${userName}浇水｜${formatCoupleSpaceDate(item.createdAt || item.timestamp)}｜${truncateCoupleSpaceText(item.content)}`));
      takeRecentCoupleSpaceItems(waters, 'char', charCount).forEach(item => lines.push(`- ${charName}浇水｜${formatCoupleSpaceDate(item.createdAt || item.timestamp)}｜${truncateCoupleSpaceText(item.content)}`));
      addSection('情侣空间·爱情树', lines);
    }
  }

  const financeSettings = readCoupleSpaceJson('coupleFinanceSettings_' + charId, {});
  if (financeSettings.chatContextEnabled === true) {
    const items = readCoupleSpaceJson('coupleFinance_' + charId, []);
    if (items.length) {
      const now = new Date();
      const monthItems = items.filter(item => {
        const date = new Date(item.date || item.createdAt || item.timestamp);
        return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
      });
      const income = monthItems.filter(item => item.type === 'income').reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
      const expense = monthItems.filter(item => item.type === 'expense').reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
      const lines = [`- 本月概况｜收入${income.toFixed(2)}元｜支出${expense.toFixed(2)}元`];
      const charCount = getCoupleSpaceVisibleCount(financeSettings, 'visibleCharItems', 10);
      const userCount = getCoupleSpaceVisibleCount(financeSettings, 'visibleUserItems', 10);
      const formatFinance = item => `${formatCoupleSpaceDate(item.date || item.createdAt)}｜${item.type === 'income' ? '收入' : '支出'}${Number(item.amount || 0).toFixed(2)}元｜${truncateCoupleSpaceText(item.title || item.category || item.note, 80)}`;
      takeRecentCoupleSpaceItems(items, 'user', userCount).forEach(item => lines.push(`- ${userName}｜${formatFinance(item)}`));
      takeRecentCoupleSpaceItems(items, 'char', charCount).forEach(item => lines.push(`- ${charName}｜${formatFinance(item)}`));
      addSection('情侣空间·共同财务', lines);
    }
  }

  if (!sections.length) return '';
  return '# 情侣空间内容\n以下内容仅在相关话题中自然引用，不要主动逐项汇报。\n\n' + sections.join('\n\n');
}

window.getCoupleSpaceContextForChat = getCoupleSpaceContextForChat;

// 获取情侣空间API配置（优先使用情侣空间专用API，否则回退到主API）
function getCoupleSpaceApiConfig() {
  const useCoupleSpaceApi = state.apiConfig.couplespaceProxyUrl && 
                            state.apiConfig.couplespaceApiKey && 
                            state.apiConfig.couplespaceModel;
  
  if (useCoupleSpaceApi) {
    return {
      proxyUrl: state.apiConfig.couplespaceProxyUrl,
      apiKey: state.apiConfig.couplespaceApiKey,
      model: state.apiConfig.couplespaceModel
    };
  } else {
    return {
      proxyUrl: state.apiConfig.proxyUrl,
      apiKey: state.apiConfig.apiKey,
      model: state.apiConfig.model
    };
  }
}

async function fetchCoupleSpaceWithTimeout(url, options, timeoutMs = 45000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error && error.name === 'AbortError') throw new Error('情侣空间 API 请求超时');
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

const coupleSpaceRunsInFlight = new Set();

function getCoupleSpaceLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function saveCoupleSpaceSettingsWithSchedule(data, settingsPrefix, lastKeys, scheduleFields) {
  const storageKey = settingsPrefix + data.charId;
  let previous = {};
  try { previous = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch(e) {}
  const next = data.settings || {};
  const scheduleChanged = scheduleFields.some(field => previous[field] !== next[field]);
  localStorage.setItem(storageKey, JSON.stringify(next));
  if (scheduleChanged) {
    lastKeys.forEach(key => {
      localStorage.removeItem(key + data.charId);
      localStorage.removeItem(key + data.charId + '_status');
    });
  }
  return scheduleChanged;
}

function runCoupleSpaceOncePerDay(lastKey, callback) {
  const todayStr = getCoupleSpaceLocalDateKey();
  if (localStorage.getItem(lastKey) === todayStr || coupleSpaceRunsInFlight.has(lastKey)) {
    return Promise.resolve(false);
  }

  let previousStatus = {};
  try { previousStatus = JSON.parse(localStorage.getItem(lastKey + '_status') || '{}'); } catch(e) {}
  if (previousStatus.state === 'failed' && previousStatus.attemptedAt) {
    const retryCount = Math.max(1, Number(previousStatus.retryCount) || 1);
    const retryDelay = Math.min(60 * 60 * 1000, 5 * 60 * 1000 * Math.pow(2, retryCount - 1));
    if (Date.now() - previousStatus.attemptedAt < retryDelay) return Promise.resolve(false);
  }

  coupleSpaceRunsInFlight.add(lastKey);
  const retryCount = previousStatus.state === 'failed' ? (Number(previousStatus.retryCount) || 1) + 1 : 0;
  localStorage.setItem(lastKey + '_status', JSON.stringify({ state: 'running', attemptedAt: Date.now(), retryCount }));

  return Promise.resolve()
    .then(callback)
    .then(success => {
      if (success === false) {
        localStorage.setItem(lastKey + '_status', JSON.stringify({ state: 'failed', attemptedAt: Date.now(), retryCount: Math.max(1, retryCount) }));
        return false;
      }
      localStorage.setItem(lastKey, todayStr);
      localStorage.setItem(lastKey + '_status', JSON.stringify({ state: 'success', completedAt: Date.now() }));
      return true;
    })
    .catch(error => {
      console.error(`[情侣空间] 自动任务执行失败 (${lastKey})`, error);
      localStorage.setItem(lastKey + '_status', JSON.stringify({
        state: 'failed',
        attemptedAt: Date.now(),
        retryCount: Math.max(1, retryCount),
        message: error && error.message ? error.message : String(error)
      }));
      return false;
    })
    .finally(() => coupleSpaceRunsInFlight.delete(lastKey));
}

// 通用情侣空间离线保存/推送工具
async function sendOrSaveCoupleSpaceData(charId, msgObj, storageKey, itemToSave) {
  const iframe = document.getElementById('couple-space-iframe');
  const isIframeOpenForThisChar = iframe && iframe.src && iframe.src.includes('330--main/index.html') && localStorage.getItem('coupleSpaceLastId') === charId;
  
  if (isIframeOpenForThisChar && iframe.contentWindow) {
    try {
      iframe.contentWindow.postMessage(msgObj, '*');
      console.log(`[情侣空间] 📥 已将数据 (${msgObj.type}) 推送到打开的页面`);
      return true;
    } catch(e) {
      console.error('Failed to notify iframe:', e);
      return false;
    }
  } else if (storageKey && itemToSave) {

    try {
      if (storageKey === 'coupleAlbum_' && typeof db !== 'undefined' && db.coupleAlbumPhotos) {
        console.log("🚩进入相册IndexedDB保存分支", {
          storageKey,
          charId,
          itemToSave
        });
        await db.coupleAlbumPhotos.add({
          chatId: charId,
          timestamp: itemToSave.timestamp || Date.now(),
          photo: itemToSave
        });

        console.log('[情侣空间] 💾 相册已保存到 IndexedDB');
      } else {
        const items = JSON.parse(localStorage.getItem(storageKey + charId) || '[]');
        items.push(itemToSave);
        localStorage.setItem(storageKey + charId, JSON.stringify(items));
      }
      console.log(`[情侣空间] 💾 页面未打开，已将数据安全保存到本地离线存储 (${storageKey})`);
      
      // 检查是否开启了后台更新弹窗提醒
      const chat = state.chats[charId];
      if (chat && chat.settings && (chat.settings.enableCoupleSpaceNotify ?? chat.settings.coupleSpaceNotify) === true) {
        let actionDesc = '留了点东西';
        if (msgObj.type === 'coupleSpaceDiaryAutoWritten') actionDesc = '写了一篇新日记';
        else if (msgObj.type === 'coupleSpaceAlbumAutoResult') actionDesc = '发了一张新照片';
        else if (msgObj.type === 'coupleSpaceAnnivAiCreated') actionDesc = '创建了一个纪念日';
        else if (msgObj.type === 'coupleSpaceChecklistAutoResult') actionDesc = '添加了一个愿望清单';
        else if (msgObj.type === 'coupleSpaceMessageAutoResult') actionDesc = '给你留了言';
        else if (msgObj.type === 'coupleSpaceMoodAutoResult') actionDesc = '更新了心情';
        else if (msgObj.type === 'coupleSpaceTimelineAutoResult') actionDesc = '记录了时光轴';
        else if (msgObj.type === 'coupleSpaceLetterAutoResult') actionDesc = '写了一封信';
        else if (msgObj.type === 'coupleSpaceGardenAutoResult') actionDesc = '给情侣树浇了水';
        else if (msgObj.type === 'coupleSpaceLocationAutoResult') actionDesc = '分享了新定位';
        else if (msgObj.type === 'coupleSpaceSleepAutoResult') {
          if (msgObj.phase === 'sleep') actionDesc = '记录了入睡';
          else if (msgObj.phase === 'wake') actionDesc = '记录了起床';
        }
        else if (msgObj.type === 'coupleSpaceFinanceAutoResult') actionDesc = '记了一笔账';
        
        const notificationText = `“${chat.name || 'TA'}”好像在情侣空间里${actionDesc}哦～`;
        
        if (typeof showToast === 'function') {
          showToast(notificationText, 'info', 5000);
        } else if (typeof showNotification === 'function') {
          showNotification(charId, notificationText);
        } else {
          console.log(`[情侣空间提醒] ${notificationText}`);
        }
      }
      return true;
    } catch(e) {
      console.error('Failed to save offline or notify:', e);
      return false;
    }
  }
  return false;
}

// 通用定时补执行工具：检查今天是否已过设定时间但还没执行过，如果是则立即补执行
function checkAndRunMissed(timeStr, lastKey, callback) {
  try {
    const now = new Date();
    const [h, m] = timeStr.split(':').map(Number);
    if (!Number.isInteger(h) || !Number.isInteger(m)) return Promise.resolve(false);
    const todayStr = getCoupleSpaceLocalDateKey(now);
    const lastDate = localStorage.getItem(lastKey);
    if (lastDate === todayStr) return Promise.resolve(false); // 今天已经执行过
    // 当前时间已经过了设定时间，说明错过了，立即补执行
    if (now.getHours() > h || (now.getHours() === h && now.getMinutes() >= m)) {
      return runCoupleSpaceOncePerDay(lastKey, callback);
    }
  } catch(e) { console.error('checkAndRunMissed error:', e); }
  return Promise.resolve(false);
}

// ========== AI 自主决定模式 - 事件驱动触发 ==========
// 通过聊天消息或后台活动触发，而非固定定时
// source: 'chat' = 聊天消息后触发, 'background' = 后台活动触发
function triggerCoupleSpaceAiDecide(charId, source) {
  const spaces = getCoupleSpaces();
  if (!spaces.find(s => s.charId === charId)) return;

  const featureConfigs = [
    { settingsKey: 'coupleDiarySettings_', lastKey: 'coupleDiaryAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoDiaryWrite },
    { settingsKey: 'coupleAlbumSettings_', lastKey: 'coupleAlbumAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoAlbumPost },
    { settingsKey: 'coupleChecklistSettings_', lastKey: 'coupleChecklistAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoChecklistRecommend },
    { settingsKey: 'coupleMessageSettings_', lastKey: 'coupleMessageAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoMessagePost },
    { settingsKey: 'coupleMoodSettings_', lastKey: 'coupleMoodAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoMoodPost },
    { settingsKey: 'coupleTimelineSettings_', lastKey: 'coupleTimelineAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoTimelinePost },
    { settingsKey: 'coupleLetterSettings_', lastKey: 'coupleLetterAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoLetterPost },
    { settingsKey: 'coupleGardenSettings_', lastKey: 'coupleGardenAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoGardenWater },
    { settingsKey: 'coupleLocSettings_', lastKey: 'coupleLocAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoLocationPost },
    { settingsKey: 'coupleFinanceSettings_', lastKey: 'coupleFinanceAutoLast_', chatProb: 'aiDecideChatProb', bgProb: 'aiDecideBgProb', trigger: triggerAutoFinancePost },
  ];

  const todayStr = getCoupleSpaceLocalDateKey();

  featureConfigs.forEach(cfg => {
    try {
      const settings = JSON.parse(localStorage.getItem(cfg.settingsKey + charId) || '{}');
      if (!settings.aiDecide) return;

      // 今天已经执行过随机触发就跳过（与定时触发Key隔离）
      const randomLastKey = cfg.lastKey + 'random_' + charId;
      const lastDate = localStorage.getItem(randomLastKey);
      if (lastDate === todayStr) return;

      // 根据来源取对应概率（默认聊天15%，后台5%）
      const prob = source === 'chat'
        ? (settings[cfg.chatProb] ?? 15) / 100
        : (settings[cfg.bgProb] ?? 5) / 100;

      if (Math.random() < prob) {
        localStorage.setItem(randomLastKey, todayStr);
        console.log(`[情侣空间] 🎲 随机模式：AI决定触发 ${cfg.settingsKey} (${source}, 概率${(prob*100).toFixed(0)}%)`);
        cfg.trigger(charId);
      }
    } catch(e) { console.error('aiDecide trigger error:', e); }
  });

  // 睡眠单独处理（有sleep/wake两个phase）
  try {
    const sleepSettings = JSON.parse(localStorage.getItem('coupleSleepSettings_' + charId) || '{}');
    if (sleepSettings.aiDecide) {
      const prob = source === 'chat'
        ? (sleepSettings.aiDecideChatProb ?? 15) / 100
        : (sleepSettings.aiDecideBgProb ?? 5) / 100;

      ['sleep', 'wake'].forEach(phase => {
        const lastKey = 'coupleSleepAuto_' + phase + '_random_' + charId;
        const lastDate = localStorage.getItem(lastKey);
        if (lastDate === todayStr) return;
        if (Math.random() < prob) {
          localStorage.setItem(lastKey, todayStr);
          console.log(`[情侣空间] 🎲 随机模式：AI决定触发 sleep-${phase} (${source})`);
          return triggerAutoSleepPost(charId, phase);
        }
      });
    }
  } catch(e) {}
}

function getCoupleSpaces() {
  try { return JSON.parse(localStorage.getItem(COUPLE_SPACE_STORAGE_KEY)) || []; }
  catch(e) { return []; }
}
function saveCoupleSpaces(spaces) {
  localStorage.setItem(COUPLE_SPACE_STORAGE_KEY, JSON.stringify(spaces));
}
function getLastCoupleSpace() {
  const last = localStorage.getItem('coupleSpaceLastId');
  const spaces = getCoupleSpaces();
  if (last && spaces.find(s => s.charId === last)) return last;
  return spaces.length > 0 ? spaces[0].charId : null;
}

function openCoupleSpace() {
  const lastId = getLastCoupleSpace();
  if (lastId) {
    enterCoupleSpace(lastId);
  } else {
    showCoupleSpaceSelect('invite');
  }
}

function showCoupleSpaceSelect(mode) {
  const container = document.getElementById('couple-space-select-content');
  container.innerHTML = '';
  const spaces = getCoupleSpaces();
  const characters = Object.values(state.chats).filter(c => !c.isGroup);

  if (mode === 'list') {
    // 已有空间列表
    if (spaces.length > 0) {
      spaces.forEach(sp => {
        const chat = state.chats[sp.charId];
        if (!chat) return;
        const item = document.createElement('div');
        item.className = 'character-select-item';
        item.innerHTML = `
          <img src="${chat.settings.aiAvatar || defaultAvatar}" class="avatar">
          <span class="name">${chat.name}</span>
          <div style="margin-left:auto; display:flex; align-items:center; gap:10px;">
            <span style="font-size:12px;color:#999;">已绑定</span>
            <button style="font-size:12px;padding:2px 8px;border-radius:4px;background:#ff4d4f;color:white;border:none;cursor:pointer;" onclick="event.stopPropagation(); unbindCoupleSpace('${sp.charId}');">解除</button>
          </div>`;
        item.addEventListener('click', () => enterCoupleSpace(sp.charId));
        container.appendChild(item);
      });
    }
    const repairBtn = document.createElement('div');
    repairBtn.className = 'character-select-item garden-repair-entry';
    repairBtn.innerHTML = '<span class="name" style="color:inherit;">检查历史浇水奖励</span><span class="garden-repair-entry-count" hidden></span>';
    repairBtn.addEventListener('click', () => openCoupleSpaceGardenRepairPreview());
    container.appendChild(repairBtn);
    countCoupleSpaceGardenRepairCandidates().then(count => {
      if (!repairBtn.isConnected || count <= 0) return;
      const badge = repairBtn.querySelector('.garden-repair-entry-count');
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.hidden = false;
    }).catch(error => console.error('[情侣树] 统计历史奖励修复项失败:', error));
    // 新建入口
    const addBtn = document.createElement('div');
    addBtn.className = 'character-select-item';
    addBtn.style.cssText = 'justify-content:center;color:var(--text-secondary);';
    addBtn.innerHTML = `<span style="font-size:22px;margin-right:8px;">+</span><span class="name" style="color:inherit;">开启新空间</span>`;
    addBtn.addEventListener('click', () => showCoupleSpaceSelect('invite'));
    container.appendChild(addBtn);
  } else {
    // 邀请模式 - 选择角色
    const bound = new Set(spaces.map(s => s.charId));
    const available = characters.filter(c => !bound.has(c.id));
    if (available.length === 0) {
      container.innerHTML = '<p style="text-align:center;color:var(--text-secondary);padding:50px 0;">没有可邀请的角色了~</p>';
      if (spaces.length > 0) {
        const backBtn = document.createElement('div');
        backBtn.className = 'character-select-item';
        backBtn.style.cssText = 'justify-content:center;color:var(--text-secondary);margin-top:10px;';
        backBtn.innerHTML = '<span class="name" style="color:inherit;">返回空间列表</span>';
        backBtn.addEventListener('click', () => showCoupleSpaceSelect('list'));
        container.appendChild(backBtn);
      }
      return;
    }
    // 提示文字已移除，直接展示角色列表

    available.forEach(char => {
      const item = document.createElement('div');
      item.className = 'character-select-item';
      item.innerHTML = `
        <img src="${char.settings.aiAvatar || defaultAvatar}" class="avatar">
        <span class="name">${char.name}</span>`;
      item.addEventListener('click', () => inviteToCoupleSpace(char));
      container.appendChild(item);
    });

    if (spaces.length > 0) {
      const backBtn = document.createElement('div');
      backBtn.className = 'character-select-item';
      backBtn.style.cssText = 'justify-content:center;color:var(--text-secondary);margin-top:10px;';
      backBtn.innerHTML = '<span class="name" style="color:inherit;">返回空间列表</span>';
      backBtn.addEventListener('click', () => showCoupleSpaceSelect('list'));
      container.appendChild(backBtn);
    }
  }
  showScreen('couple-space-select-screen');
}

function inviteToCoupleSpace(char) {
  // 不再直接创建空间，而是发送邀请卡片到聊天中
  const chat = state.chats[char.id];
  if (!chat) return;

  const myNickname = chat.settings.myNickname || '我';

  const inviteMsg = {
    role: 'user',
    type: 'couple_invite',
    status: 'pending',
    senderName: myNickname,
    receiverName: chat.name,
    timestamp: Date.now()
  };
  chat.history.push(inviteMsg);
  db.chats.put(chat);

  // 关闭选择界面，跳转到聊天界面
  state.activeChatId = char.id;
  showScreen('chat-interface-screen');
  renderChatInterface(char.id);
  renderChatList();
}

// 当角色接受邀请后，真正创建情侣空间
function confirmCoupleSpace(charId) {
  const spaces = getCoupleSpaces();
  if (spaces.find(s => s.charId === charId)) return; // 已存在
  const chat = state.chats[charId];
  spaces.push({
    charId: charId,
    charName: chat ? chat.name : '',
    createdAt: Date.now()
  });
  saveCoupleSpaces(spaces);
  setupAllCoupleSpaceAutoTimers();
}

function setupAllCoupleSpaceAutoTimers() {
  [
    'setupCoupleSpaceDiaryAutoTimer', 'setupCoupleSpaceAlbumAutoTimer',
    'setupCoupleSpaceChecklistAutoTimer', 'setupCoupleSpaceMessageAutoTimer',
    'setupCoupleSpaceMoodAutoTimer', 'setupCoupleSpaceTimelineAutoTimer',
    'setupCoupleSpaceLetterAutoTimer', 'setupCoupleSpaceGardenAutoTimer',
    'setupCoupleSpaceLocationAutoTimer', 'setupCoupleSpaceSleepAutoTimer',
    'setupCoupleSpaceFinanceAutoTimer'
  ].forEach(name => {
    if (typeof window[name] === 'function') window[name]();
  });
}

async function unbindCoupleSpace(charId) {
  if (!confirm('确定要解除与该角色的情侣空间绑定吗？解除后可以重新绑定。')) {
    return;
  }

  const clearData = confirm('是否同时清除与该角色的所有情侣空间数据（日记、相册、纪念日等）？\n注意：清除后无法恢复！如果不清除，重新绑定后数据将恢复。');
  if (clearData) {
    const keysToRemove = [
      'coupleDiaries_' + charId, 'coupleDiarySettings_' + charId, 'coupleDiaryAutoLast_' + charId,
      'coupleAlbum_' + charId, 'coupleAlbumSettings_' + charId, 'coupleAlbumAutoLast_' + charId,
      'coupleAnniv_' + charId, 'coupleAnnivSettings_' + charId,
      'coupleChecklist_' + charId, 'coupleChecklistSettings_' + charId, 'coupleChecklistAutoLast_' + charId,
      'coupleMessages_' + charId, 'coupleMessageSettings_' + charId, 'coupleMessageAutoLast_' + charId,
      'coupleMoods_' + charId, 'coupleMoodSettings_' + charId, 'coupleMoodAutoLast_' + charId,
      'coupleTimeline_' + charId, 'coupleTimelineSettings_' + charId, 'coupleTimelineAutoLast_' + charId,
      'coupleLetters_' + charId, 'coupleLetterSettings_' + charId, 'coupleLetterAutoLast_' + charId,
      'coupleGarden_' + charId, 'coupleGardenSettings_' + charId, 'coupleGardenAutoLast_' + charId,
      'coupleLocations_' + charId, 'coupleLocSettings_' + charId, 'coupleLocAutoLast_' + charId,
      'coupleSleep_' + charId, 'coupleSleepSettings_' + charId, 'coupleSleepAuto_sleep_' + charId, 'coupleSleepAuto_wake_' + charId,
      'coupleFinance_' + charId, 'coupleFinanceSettings_' + charId, 'coupleFinanceAutoLast_' + charId, 'coupleCustomFinCats_' + charId
    ];
    keysToRemove.forEach(k => localStorage.removeItem(k));
    const relatedKeys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('couple') && (key.endsWith(charId) || key.endsWith(charId + '_status'))) {
        relatedKeys.push(key);
      }
    }
    relatedKeys.forEach(key => localStorage.removeItem(key));
    try {
      const ledger = JSON.parse(localStorage.getItem('coupleGardenRewardLedger') || '{}');
      Object.keys(ledger).forEach(transactionId => {
        if (ledger[transactionId] && ledger[transactionId].charId === charId) delete ledger[transactionId];
      });
      localStorage.setItem('coupleGardenRewardLedger', JSON.stringify(ledger));
    } catch(e) {}
  }
  
  const spaces = getCoupleSpaces();
  const newSpaces = spaces.filter(s => s.charId !== charId);
  saveCoupleSpaces(newSpaces);
  
  if (localStorage.getItem('coupleSpaceLastId') === charId) {
    localStorage.removeItem('coupleSpaceLastId');
  }
  
  // 检查是否开启了基本感知
  const chat = state.chats[charId];
  if (chat && (chat.settings.enableCoupleSpacePrompt ?? chat.settings.coupleSpacePrompt) === true) {
    const myNickname = chat.settings.myNickname || '我';
    const charName = chat.name || '';
    const unbindMsg = {
      role: 'system',
      type: 'system_notification',
      content: `[系统提示："${myNickname}"刚刚解除了与"${charName}"的情侣空间绑定。]`,
      isHidden: true,
      timestamp: Date.now()
    };
    chat.history.push(unbindMsg);
    if (typeof db !== 'undefined' && db.chats) {
      await db.chats.put(chat);
    }
  }
  
  showCoupleSpaceSelect('list');
}

function enterCoupleSpace(charId) {
  localStorage.setItem('coupleSpaceLastId', charId);
  const chat = state.chats[charId];
  const charName = chat ? chat.name : '';
  const charAvatar = chat ? (chat.settings.aiAvatar || defaultAvatar) : '';
  const userNickname = chat ? (chat.settings.myNickname || '我') : '我';
  const userAvatar = chat ? (chat.settings.myAvatar || state.qzoneSettings.avatar || defaultAvatar) : defaultAvatar;
  const previousIframe = document.getElementById('couple-space-iframe');
  const iframe = previousIframe.cloneNode(false);
  previousIframe.replaceWith(iframe);
  iframe.src = '330--main/index.html?v=0.0.70-gpt';
  iframe.onload = function() {
    const spaces = getCoupleSpaces();
    const space = spaces.find(s => s.charId === charId);
    
    const syncData = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) {
        syncData[key] = localStorage.getItem(key);
      }
    }

    iframe.contentWindow.postMessage({
      type: 'coupleSpaceInit',
      charId: charId,
      charName: charName,
      charAvatar: charAvatar,
      userName: userNickname,
      userAvatar: userAvatar,
      createdAt: space ? space.createdAt : Date.now(),
      syncData: syncData
    }, '*');
  };
  showScreen('couple-space-screen');
}

function closeCoupleSpace() {
  showScreen('home-screen');
  document.getElementById('couple-space-iframe').src = '';
}


// garden share to chat v2
async function handleCoupleSpaceShareToChat(data) {
  try {
    const charId = data && data.charId ? data.charId : localStorage.getItem('coupleSpaceLastId');
    const text = data && data.text ? String(data.text).trim() : '';
    if (!charId || !text) return;

    const chat = state.chats[charId];
    if (!chat) return;

    const myNickname = chat.settings && chat.settings.myNickname ? chat.settings.myNickname : '我';

    const msg = {
      role: 'user',
      content: text,
      senderName: myNickname,
      timestamp: Date.now()
    };

    chat.history.push(msg);

    if (typeof db !== 'undefined' && db.chats) {
      await db.chats.put(chat);
    }

    if (typeof renderChatList === 'function') {
      renderChatList();
    }

    if (state.activeChatId === charId && typeof renderChatInterface === 'function') {
      renderChatInterface(charId);
    }

    const iframe = document.getElementById('couple-space-iframe');
    if (iframe && iframe.contentWindow) {
      iframe.contentWindow.postMessage({ type: 'coupleSpaceShareToChatResult', ok: true }, '*');
    }
  } catch (err) {
    console.error('[情侣空间] 分享到聊天失败:', err);
    const iframe = document.getElementById('couple-space-iframe');
    if (iframe && iframe.contentWindow) {
      iframe.contentWindow.postMessage({ type: 'coupleSpaceShareToChatResult', ok: false }, '*');
    }
  }
}

window.addEventListener('message', function(e) {
  const coupleIframe = document.getElementById('couple-space-iframe');
  const isCoupleFrame = coupleIframe && e.source === coupleIframe.contentWindow;
  const isCoupleMessage = e.data === 'closeCoupleSpace' || e.data === 'coupleSpaceSwitchPartner' ||
    (e.data && typeof e.data.type === 'string' && e.data.type.startsWith('coupleSpace'));
  if (isCoupleMessage && !isCoupleFrame) return;
  if (e.data === 'closeCoupleSpace') closeCoupleSpace();
  if (e.data === 'coupleSpaceSwitchPartner') showCoupleSpaceSelect('list');

  if (e.data && e.data.type === 'coupleSpaceShareToChat') {
    handleCoupleSpaceShareToChat(e.data);
  }

  // --- Storage Sync ---
  if (e.data && e.data.type === 'coupleSpaceSyncStorageSet') {
    try { localStorage.setItem(e.data.key, e.data.value); } catch(err) {}
  }
  if (e.data && e.data.type === 'coupleSpaceSyncStorageRemove') {
    try { localStorage.removeItem(e.data.key); } catch(err) {}
  }

  // --- Diary AI requests ---
  if (e.data && e.data.type === 'coupleSpaceDiaryAiRequest') {
    handleCoupleSpaceDiaryAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceDiaryCommentRequest') {
    handleCoupleSpaceDiaryCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceDiarySettingsChanged') {
    handleCoupleSpaceDiarySettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceDiarySummaryRequest') {
    handleCoupleSpaceDiarySummaryRequest(e.data);
  }

  // --- Album requests ---
  if (e.data && e.data.type === 'coupleSpaceAlbumAiRequest') {
    handleCoupleSpaceAlbumAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceAlbumPhotoRegenerateRequest') {
    handleCoupleSpaceAlbumPhotoRegenerateRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceAlbumUserImageRequest') {
    handleCoupleSpaceAlbumUserImageRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceAlbumSettingsChanged') {
    handleCoupleSpaceAlbumSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceAlbumRecognize') {
    handleCoupleSpaceAlbumRecognize(e.data);
  }

  // --- Album comment requests ---
  if (e.data && e.data.type === 'coupleSpaceAlbumCommentRequest') {
    handleCoupleSpaceAlbumCommentRequest(e.data);
  }

  // --- Anniversary requests ---
  if (e.data && e.data.type === 'coupleSpaceAnnivHeartRequest') {
    handleCoupleSpaceAnnivHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceAnnivChanged') {
    handleCoupleSpaceAnnivChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceAnnivCreateRequest') {
    handleCoupleSpaceAnnivCreateRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceAnnivSettingsChanged') {
    handleCoupleSpaceAnnivSettingsChanged(e.data);
  }

  // --- Screenshot requests ---
  if (e.data && e.data.type === 'coupleSpaceScreenshotRequest') {
    handleCoupleSpaceScreenshotRequest(e.data);
  }

  // --- Checklist requests ---
  if (e.data && e.data.type === 'coupleSpaceChecklistAiRequest') {
    handleCoupleSpaceChecklistAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceChecklistCommentRequest') {
    handleCoupleSpaceChecklistCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceChecklistSettingsChanged') {
    handleCoupleSpaceChecklistSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceChecklistHeartRequest') {
    handleCoupleSpaceChecklistHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceChecklistChanged') {
    handleCoupleSpaceChecklistChanged(e.data);
  }

  // --- Message Board requests ---
  if (e.data && e.data.type === 'coupleSpaceMessageAiRequest') {
    handleCoupleSpaceMessageAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceMessageReplyRequest') {
    handleCoupleSpaceMessageReplyRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceMessageHeartRequest') {
    handleCoupleSpaceMessageHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceMessageSettingsChanged') {
    handleCoupleSpaceMessageSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceMessageChanged') {
    handleCoupleSpaceMessageChanged(e.data);
  }

  // --- Mood requests ---
  if (e.data && e.data.type === 'coupleSpaceMoodAiRequest') {
    handleCoupleSpaceMoodAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceMoodCommentRequest') {
    handleCoupleSpaceMoodCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceMoodHeartRequest') {
    handleCoupleSpaceMoodHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceMoodSettingsChanged') {
    handleCoupleSpaceMoodSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceMoodChanged') {
    handleCoupleSpaceMoodChanged(e.data);
  }

  // --- Letter requests ---
  if (e.data && e.data.type === 'coupleSpaceLetterAiRequest') {
    handleCoupleSpaceLetterAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLetterReplyRequest') {
    handleCoupleSpaceLetterReplyRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLetterCommentRequest') {
    handleCoupleSpaceLetterCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLetterHeartRequest') {
    handleCoupleSpaceLetterHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLetterSettingsChanged') {
    handleCoupleSpaceLetterSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLetterChanged') {
    handleCoupleSpaceLetterChanged(e.data);
  }

  // --- Timeline requests ---
  if (e.data && e.data.type === 'coupleSpaceTimelineAiRequest') {
    handleCoupleSpaceTimelineAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceTimelineCommentRequest') {
    handleCoupleSpaceTimelineCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceTimelineHeartRequest') {
    handleCoupleSpaceTimelineHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceTimelineSettingsChanged') {
    handleCoupleSpaceTimelineSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceTimelineChanged') {
    handleCoupleSpaceTimelineChanged(e.data);
  }

  // --- Garden (Tree) requests ---
  if (e.data && e.data.type === 'coupleSpaceGardenAiRequest') {
    handleCoupleSpaceGardenAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceGardenCommentRequest') {
    handleCoupleSpaceGardenCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceGardenHeartRequest') {
    handleCoupleSpaceGardenHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceGardenSettingsChanged') {
    handleCoupleSpaceGardenSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceGardenChanged') {
    handleCoupleSpaceGardenChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceGardenWaterReward') {
    handleCoupleSpaceGardenWaterReward(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceGardenRepairRequest') {
    openCoupleSpaceGardenRepairPreview();
  }

  // --- Location requests ---
  if (e.data && e.data.type === 'coupleSpaceLocationAiRequest') {
    handleCoupleSpaceLocationAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLocationCommentRequest') {
    handleCoupleSpaceLocationCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLocationHeartRequest') {
    handleCoupleSpaceLocationHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLocationSettingsChanged') {
    handleCoupleSpaceLocationSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceLocationChanged') {
    handleCoupleSpaceLocationChanged(e.data);
  }

  // --- Sleep requests ---
  if (e.data && e.data.type === 'coupleSpaceSleepAiRequest') {
    handleCoupleSpaceSleepAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceSleepCommentRequest') {
    handleCoupleSpaceSleepCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceSleepHeartRequest') {
    handleCoupleSpaceSleepHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceSleepSettingsChanged') {
    handleCoupleSpaceSleepSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceSleepChanged') {
    handleCoupleSpaceSleepChanged(e.data);
  }

  // --- Finance requests ---
  if (e.data && e.data.type === 'coupleSpaceFinanceAiRequest') {
    handleCoupleSpaceFinanceAiRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceFinanceCommentRequest') {
    handleCoupleSpaceFinanceCommentRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceFinanceHeartRequest') {
    handleCoupleSpaceFinanceHeartRequest(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceFinanceSettingsChanged') {
    handleCoupleSpaceFinanceSettingsChanged(e.data);
  }
  if (e.data && e.data.type === 'coupleSpaceFinanceChanged') {
    handleCoupleSpaceFinanceChanged(e.data);
  }
});

// ========== Diary AI Integration ==========

async function handleCoupleSpaceDiaryAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceDiaryAiResult', error: true }, '*');
    return;
  }
  // 移除手动触发限制，允许无限手动生成
  
  // 检查AI自主决定设置（仅用于手动触发时）
  const settings = JSON.parse(localStorage.getItem('coupleDiarySettings_' + data.charId) || '{}');
  if (settings.aiDecide) {
    try {
      const shouldWrite = await askAiIfShouldWriteDiary(chat);
      if (!shouldWrite) {
        iframe.contentWindow.postMessage({ type: 'coupleSpaceDiaryAiResult', error: true, reason: 'ai_decided_no' }, '*');
        return;
      }
    } catch(e) {
      console.error('AI decide failed, will write anyway:', e);
    }
  }
  
  try {
    const result = await generateCoupleSpaceDiaryAi(chat, data);
    // 手动触发时，返回结果给iframe，由iframe负责保存
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceDiaryAiResult',
      title: result.title,
      content: result.content,
      mood: result.mood
    }, '*');
  } catch(err) {
    console.error('Diary AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceDiaryAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceDiaryCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceDiaryCommentResult', diaryId: data.diaryId, error: true }, '*');
    return;
  }
  try {
    const comment = await generateCoupleSpaceDiaryComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceDiaryCommentResult',
      diaryId: data.diaryId,
      comment: comment
    }, '*');
  } catch(err) {
    console.error('Diary comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceDiaryCommentResult', diaryId: data.diaryId, error: true }, '*');
  }
}

function handleCoupleSpaceDiarySettingsChanged(data) {
  saveCoupleSpaceSettingsWithSchedule(data, 'coupleDiarySettings_', ['coupleDiaryAutoLast_'], ['autoEnabled', 'autoTime']);
  console.log(`[情侣空间] ⚙️ 已保存 日记 设置并重新初始化定时器`);
  setupCoupleSpaceDiaryAutoTimer();
}

async function handleCoupleSpaceDiarySummaryRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  try {
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

    const authorName = data.diaryAuthor === 'char' ? data.charName : data.userName;
    let commentsText = '';
    if (data.diaryComments && data.diaryComments.length > 0) {
      commentsText = '\n评语：\n' + data.diaryComments.map(c => {
        const cName = c.author === 'char' ? data.charName : data.userName;
        return cName + ': ' + c.content;
      }).join('\n');
    }

    const prompt = `请为以下日记生成一段简洁的摘要（50-100字），概括日记的核心内容、情感和关键事件。直接返回摘要文本，不要任何格式包裹。

日记标题: ${data.diaryTitle}
作者: ${authorName}
心情: ${data.diaryMood || '未标注'}
正文:
${data.diaryContent}
${commentsText}`;

    const messages = [{ role: 'user', content: prompt }];
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, messages);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: prompt }, ...messages], temperature: 0.5 })
      });
    }
    if (!response.ok) throw new Error('API请求失败');
    const respData = await response.json();
    const summary = getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
    iframe.contentWindow.postMessage({ type: 'coupleSpaceDiarySummaryResult', diaryId: data.diaryId, summary }, '*');
  } catch(err) {
    console.error('Diary summary error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceDiarySummaryResult', diaryId: data.diaryId, error: true }, '*');
  }
}

function buildDiaryAiContext(chat) {
  const myNickname = chat.settings.myNickname || '我';
  const charName = chat.name;

  // Memory: pick one based on memoryMode setting
  let memoryContext = '';
  const memoryMode = chat.settings.memoryMode || (chat.settings.enableStructuredMemory ? 'structured' : 'diary');
  if (memoryMode === 'vector' && typeof vectorMemoryManager !== 'undefined') {
    // 向量记忆：同步获取核心记忆，异步检索在调用处处理
    try { memoryContext = vectorMemoryManager.serializeCoreMemories(chat); } catch(e) {}
  } else if ((memoryMode === 'structured' || chat.settings.enableStructuredMemory) && typeof structuredMemoryManager !== 'undefined') {
    try { memoryContext = structuredMemoryManager.serializeForPrompt(chat); } catch(e) {}
  } else if (chat.longTermMemory && chat.longTermMemory.length > 0) {
    memoryContext = chat.longTermMemory.map(m => '- ' + m.content).join('\n');
  }

  // Short-term memory (recent chat)
  const maxMemory = parseInt(chat.settings.maxMemory) || 10;
  const recentHistory = chat.history.filter(m => !m.isExcluded && !m.isHidden).slice(-maxMemory);
  let shortTermMemory = '';
  if (recentHistory.length > 0) {
    shortTermMemory = recentHistory.map(msg => {
      const sender = msg.role === 'user' ? myNickname : charName;
      let content = '';
      if (msg.type === 'voice_message') content = '[语音] ' + msg.content;
      else if (msg.type === 'ai_image' || msg.type === 'user_photo') content = '[图片] ' + msg.content;
      else if (msg.type === 'sticker') content = '[表情: ' + (msg.meaning || '') + ']';
      else content = String(msg.content || '').substring(0, 150);
      return sender + ': ' + content;
    }).join('\n');
  }

  // Linked memories
  let linkedMemory = '';
  const memoryCount = chat.settings.linkedMemoryCount || 10;
  if (chat.settings.linkedMemoryChatIds && chat.settings.linkedMemoryChatIds.length > 0) {
    const idsToMount = chat.settings.linkedMemoryChatIds.filter(id => id !== chat.id);
    idsToMount.forEach(id => {
      const linkedChat = state.chats[id];
      if (!linkedChat) return;
      const recent = linkedChat.history.filter(m => !m.isHidden).slice(-memoryCount);
      if (recent.length > 0) {
        linkedMemory += '\n来自"' + linkedChat.name + '"的记忆:\n';
        recent.forEach(msg => {
          const sender = msg.role === 'user' ? (linkedChat.settings.myNickname || '我') : linkedChat.name;
          linkedMemory += sender + ': ' + String(msg.content || '').substring(0, 100) + '\n';
        });
      }
    });
  }

  // World book
  let worldBook = '';
  let allWorldBookIds = [...(chat.settings.linkedWorldBookIds || [])];
  if (typeof state !== 'undefined' && state.worldBooks) {
    state.worldBooks.forEach(wb => {
      if (wb.isGlobal && !allWorldBookIds.includes(wb.id)) allWorldBookIds.push(wb.id);
    });
    allWorldBookIds.forEach(bookId => {
      const wb = state.worldBooks.find(w => w.id === bookId);
      if (!wb || !Array.isArray(wb.content)) return;
      wb.content.filter(e => e.enabled !== false).forEach(entry => {
        worldBook += entry.content + '\n';
      });
    });
  }

  // Time
  let currentTime = '';
  try {
    const tz = chat.settings.timeZone || 'Asia/Shanghai';
    currentTime = new Date().toLocaleString('zh-CN', { timeZone: tz, dateStyle: 'full', timeStyle: 'short' });
  } catch(e) {
    currentTime = new Date().toLocaleString('zh-CN');
  }

  // Weather
  let weatherInfo = '';
  // Weather is async, skip for simplicity; AI can infer from time

  // Anniversaries
  let anniversaryContext = '';
  try {
    const annivs = JSON.parse(localStorage.getItem('coupleAnniv_' + chat.id) || '[]');
    if (annivs.length > 0) {
      const annivSettings = readCoupleSpaceJson('coupleAnnivSettings_' + chat.id, {});
      const visibleCount = getCoupleSpaceVisibleCount(annivSettings, 'visibleAnniversaries', 10);
      const now = new Date(); now.setHours(0,0,0,0);
      const todayItems = [];
      const upcomingItems = [];
      const allItems = [];

      const visibleAnnivs = getRelevantCoupleAnniversaries(annivs, visibleCount).map(entry => entry.item);
      visibleAnnivs.forEach(a => {
        const d = new Date(a.date + 'T00:00:00');
        const thisYear = new Date(now.getFullYear(), d.getMonth(), d.getDate());
        const nextOcc = thisYear >= now ? thisYear : new Date(now.getFullYear() + 1, d.getMonth(), d.getDate());
        const daysUntil = Math.floor((nextOcc - now) / 86400000);
        const daysSince = Math.floor((now - d) / 86400000);
        const heartInfo = [];
        if (a.hearts && a.hearts.user) heartInfo.push(myNickname + '点了爱心');
        if (a.hearts && a.hearts.char) heartInfo.push(charName + '点了爱心');

        const entry = `"${a.title}" (${a.date}, ${a.reason || '无理由'})${heartInfo.length > 0 ? ' [' + heartInfo.join(', ') + ']' : ''}`;

        if (daysUntil === 0) todayItems.push(entry);
        else if (daysUntil <= 7) upcomingItems.push(`${entry} - 还有${daysUntil}天`);
        allItems.push(`- ${entry} (已${daysSince}天)`);
      });

      if (todayItems.length > 0) anniversaryContext += '🎉 今天是纪念日: ' + todayItems.join('; ') + '\n';
      if (upcomingItems.length > 0) anniversaryContext += '📅 即将到来: ' + upcomingItems.join('; ') + '\n';
      anniversaryContext += '所有纪念日:\n' + allItems.join('\n');
    }
  } catch(e) {}

  // Summary
  let summaryContext = '';
  if (typeof generateSummaryForTimeframe === 'function') {
    try {
      const s1 = generateSummaryForTimeframe(chat, 1, 'days');
      const s3 = generateSummaryForTimeframe(chat, 3, 'days');
      if (s1) summaryContext += s1;
      if (s3) summaryContext += s3;
    } catch(e) {}
  }

  // Checklist context
  let checklistContext = '';
  try {
    const clItems = JSON.parse(localStorage.getItem('coupleChecklist_' + chat.id) || '[]');
    if (clItems.length > 0) {
      const settings = readCoupleSpaceJson('coupleChecklistSettings_' + chat.id, {});
      const charCount = getCoupleSpaceVisibleCount(settings, 'visibleCharItems', 10);
      const userCount = getCoupleSpaceVisibleCount(settings, 'visibleUserItems', 10);
      const visible = [
        ...takeRecentCoupleSpaceItems(clItems, 'char', charCount),
        ...takeRecentCoupleSpaceItems(clItems, 'user', userCount)
      ];
      checklistContext = visible.map(i =>
        `- ${i.done ? '已完成' : '待完成'} "${i.title}" (${i.category || '未分类'}, ${i.author === 'char' ? charName : myNickname}创建)`
      ).join('\n');
    }
  } catch(e) {}

  // Timeline context
  let timelineContext = '';
  try {
    const tlItems = JSON.parse(localStorage.getItem('coupleTimeline_' + chat.id) || '[]');
    if (tlItems.length > 0) {
      const settings = readCoupleSpaceJson('coupleTimelineSettings_' + chat.id, {});
      const recent = [
        ...takeRecentCoupleSpaceItems(tlItems, 'char', getCoupleSpaceVisibleCount(settings, 'visibleCharItems', 10)),
        ...takeRecentCoupleSpaceItems(tlItems, 'user', getCoupleSpaceVisibleCount(settings, 'visibleUserItems', 10))
      ];
      timelineContext = '最近的时光记录:\n' + recent.map(i =>
        '- [' + (i.category || 'moment') + '] "' + i.title + '": ' + (i.content || '').substring(0, 80) +
        ' (' + (i.author === 'char' ? charName : myNickname) + '记录)'
      ).join('\n');
    }
  } catch(e) {}

  // Mood context
  let moodContext = '';
  try {
    const moodItems = JSON.parse(localStorage.getItem('coupleMoods_' + chat.id) || '[]');
    if (moodItems.length > 0) {
      const settings = readCoupleSpaceJson('coupleMoodSettings_' + chat.id, {});
      const charMoods = takeRecentCoupleSpaceItems(moodItems, 'char', getCoupleSpaceVisibleCount(settings, 'visibleCharMoods', 10));
      const userMoods = takeRecentCoupleSpaceItems(moodItems, 'user', getCoupleSpaceVisibleCount(settings, 'visibleUserMoods', 10));
      if (charMoods.length > 0) {
        moodContext += charName + '最近的心情:\n' + charMoods.map(i =>
          '- ' + i.moodType + ': "' + (i.content || '').substring(0, 80) + '" (' + new Date(i.createdAt).toLocaleDateString('zh-CN') + ')'
        ).join('\n') + '\n';
      }
      if (userMoods.length > 0) {
        moodContext += myNickname + '最近的心情:\n' + userMoods.map(i =>
          '- ' + i.moodType + ': "' + (i.content || '').substring(0, 80) + '" (' + new Date(i.createdAt).toLocaleDateString('zh-CN') + ')'
        ).join('\n');
      }
    }
  } catch(e) {}

  // Letter context
  let letterContext = '';
  try {
    const letterItems = JSON.parse(localStorage.getItem('coupleLetters_' + chat.id) || '[]');
    if (letterItems.length > 0) {
      const settings = readCoupleSpaceJson('coupleLetterSettings_' + chat.id, {});
      const charLetters = takeRecentCoupleSpaceItems(letterItems, 'char', getCoupleSpaceVisibleCount(settings, 'visibleCharLetters', 5));
      const userLetters = takeRecentCoupleSpaceItems(letterItems, 'user', getCoupleSpaceVisibleCount(settings, 'visibleUserLetters', 5));
      if (charLetters.length > 0) {
        letterContext += charName + '最近写的信:\n' + charLetters.map(i =>
          '- "' + i.title + '": ' + (i.content || '').substring(0, 100) + '... (' + new Date(i.createdAt).toLocaleDateString('zh-CN') + ')'
        ).join('\n') + '\n';
      }
      if (userLetters.length > 0) {
        letterContext += myNickname + '最近写的信:\n' + userLetters.map(i =>
          '- "' + i.title + '": ' + (i.content || '').substring(0, 100) + '... (' + new Date(i.createdAt).toLocaleDateString('zh-CN') + ')'
        ).join('\n');
      }
    }
  } catch(e) {}

  // Garden (Tree) context
  let gardenContext = '';
  try {
    const gardenData = JSON.parse(localStorage.getItem('coupleGarden_' + chat.id) || '{}');
    const waterLogs = gardenData.waterLogs || [];
    if (waterLogs.length > 0) {
      const treeName = gardenData.treeName || '情侣树';
      const totalCoins = gardenData.totalCoins || 0;
      const stages = [
        { min: 0, name: '种子' }, { min: 1, name: '嫩芽' }, { min: 31, name: '小树苗' },
        { min: 101, name: '小树' }, { min: 301, name: '大树' }, { min: 601, name: '开花' }, { min: 1001, name: '结果' }
      ];
      let stageName = '种子';
      for (let i = stages.length - 1; i >= 0; i--) { if (totalCoins >= stages[i].min) { stageName = stages[i].name; break; } }
      gardenContext += treeName + ' (' + stageName + ', 总收入' + totalCoins.toFixed(2) + '元, 共浇水' + waterLogs.length + '次)\n';
      const settings = readCoupleSpaceJson('coupleGardenSettings_' + chat.id, {});
      const charWaters = takeRecentCoupleSpaceItems(waterLogs, 'char', getCoupleSpaceVisibleCount(settings, 'visibleCharWaters', 10));
      const userWaters = takeRecentCoupleSpaceItems(waterLogs, 'user', getCoupleSpaceVisibleCount(settings, 'visibleUserWaters', 10));
      if (charWaters.length > 0) {
        gardenContext += charName + '最近的浇水:\n' + charWaters.map(i =>
          '- "' + (i.content || '').substring(0, 80) + '" (' + new Date(i.createdAt).toLocaleDateString('zh-CN') + ')'
        ).join('\n') + '\n';
      }
      if (userWaters.length > 0) {
        gardenContext += myNickname + '最近的浇水:\n' + userWaters.map(i =>
          '- "' + (i.content || '').substring(0, 80) + '" (' + new Date(i.createdAt).toLocaleDateString('zh-CN') + ')'
        ).join('\n');
      }
    }
  } catch(e) {}

  // Location context
  let locationContext = '';
  try {
    const locItems = JSON.parse(localStorage.getItem('coupleLocations_' + chat.id) || '[]');
    if (locItems.length > 0) {
      const settings = readCoupleSpaceJson('coupleLocSettings_' + chat.id, {});
      const charLocs = takeRecentCoupleSpaceItems(locItems, 'char', getCoupleSpaceVisibleCount(settings, 'visibleCharLocations', 10));
      const userLocs = takeRecentCoupleSpaceItems(locItems, 'user', getCoupleSpaceVisibleCount(settings, 'visibleUserLocations', 10));
      if (charLocs.length > 0) {
        locationContext += charName + '分享的地点:\n' + charLocs.map(i =>
          '- [' + (i.category || 'daily') + '] "' + i.name + '": ' + (i.description || '').substring(0, 80) +
          (i.address ? ' (' + i.address + ')' : '')
        ).join('\n') + '\n';
      }
      if (userLocs.length > 0) {
        locationContext += myNickname + '分享的地点:\n' + userLocs.map(i =>
          '- [' + (i.category || 'daily') + '] "' + i.name + '": ' + (i.description || '').substring(0, 80) +
          (i.address ? ' (' + i.address + ')' : '')
        ).join('\n');
      }
    }
  } catch(e) {}

  // Sleep context
  let sleepContext = '';
  try {
    const sleepItems = JSON.parse(localStorage.getItem('coupleSleep_' + chat.id) || '[]');
    if (sleepItems.length > 0) {
      const settings = readCoupleSpaceJson('coupleSleepSettings_' + chat.id, {});
      const charSleeps = takeRecentCoupleSpaceItems(sleepItems, 'char', getCoupleSpaceVisibleCount(settings, 'visibleCharSleeps', 10));
      const userSleeps = takeRecentCoupleSpaceItems(sleepItems, 'user', getCoupleSpaceVisibleCount(settings, 'visibleUserSleeps', 10));
      if (charSleeps.length > 0) {
        sleepContext += charName + '最近的睡眠:\n' + charSleeps.map(i => {
          let line = '- ' + new Date(i.sleepAt || i.createdAt).toLocaleDateString('zh-CN');
          if (i.sleepNote) line += ' 入睡:"' + i.sleepNote.substring(0, 50) + '"';
          if (i.events && i.events.length > 0) {
            line += ' 期间:[' + i.events.map(e => e.type + ':"' + (e.content || '').substring(0, 40) + '"').join(', ') + ']';
          }
          if (i.wakeNote) line += ' 起床:"' + i.wakeNote.substring(0, 50) + '"';
          line += ' 质量:' + (i.quality || '未知');
          return line;
        }).join('\n') + '\n';
      }
      if (userSleeps.length > 0) {
        sleepContext += myNickname + '最近的睡眠:\n' + userSleeps.map(i => {
          let line = '- ' + new Date(i.sleepAt || i.createdAt).toLocaleDateString('zh-CN');
          if (i.sleepNote) line += ' 入睡:"' + i.sleepNote.substring(0, 50) + '"';
          if (i.events && i.events.length > 0) {
            line += ' 期间:[' + i.events.map(e => e.type + ':"' + (e.content || '').substring(0, 40) + '"').join(', ') + ']';
          }
          if (i.wakeNote) line += ' 起床:"' + i.wakeNote.substring(0, 50) + '"';
          line += ' 质量:' + (i.quality || '未知');
          return line;
        }).join('\n');
      }
    }
  } catch(e) {}

  // Finance context
  let financeContext = '';
  try {
    const finItems = JSON.parse(localStorage.getItem('coupleFinance_' + chat.id) || '[]');
    if (finItems.length > 0) {
      const now = new Date();
      const thisMonth = finItems.filter(i => {
        const d = new Date(i.date || i.createdAt);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      });
      const monthExpense = thisMonth.filter(i => i.type === 'expense').reduce((s, i) => s + (i.amount || 0), 0);
      const monthIncome = thisMonth.filter(i => i.type === 'income').reduce((s, i) => s + (i.amount || 0), 0);
      financeContext += '本月支出: ' + monthExpense.toFixed(2) + '元, 收入: ' + monthIncome.toFixed(2) + '元\n';
      const settings = readCoupleSpaceJson('coupleFinanceSettings_' + chat.id, {});
      const charFin = takeRecentCoupleSpaceItems(finItems, 'char', getCoupleSpaceVisibleCount(settings, 'visibleCharItems', 10));
      const userFin = takeRecentCoupleSpaceItems(finItems, 'user', getCoupleSpaceVisibleCount(settings, 'visibleUserItems', 10));
      if (charFin.length > 0) {
        financeContext += charName + '最近记的账:\n' + charFin.map(i =>
          '- [' + i.type + '] ' + i.category + ' ¥' + i.amount + ' "' + i.title + '"'
        ).join('\n') + '\n';
      }
      if (userFin.length > 0) {
        financeContext += myNickname + '最近记的账:\n' + userFin.map(i =>
          '- [' + i.type + '] ' + i.category + ' ¥' + i.amount + ' "' + i.title + '"'
        ).join('\n');
      }
    }
  } catch(e) {}

  return {
    aiPersona: chat.settings.aiPersona || '',
    myPersona: chat.settings.myPersona || '',
    myNickname,
    charName,
    memoryContext,
    shortTermMemory,
    linkedMemory,
    worldBook,
    currentTime,
    summaryContext,
    anniversaryContext,
    checklistContext,
    timelineContext,
    moodContext,
    letterContext,
    gardenContext,
    locationContext,
    sleepContext,
    financeContext
  };
}

async function generateCoupleSpaceDiaryAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  let recentDiariesText = '';
  if (data.recentDiaries && data.recentDiaries.length > 0) {
    recentDiariesText = data.recentDiaries.map(d =>
      '- [' + d.date + '] ' + d.author + '《' + d.title + '》: ' + d.content
    ).join('\n');
  }

  // 检查是否有自定义提示词
  let diarySettings = {};
  try { diarySettings = JSON.parse(localStorage.getItem('coupleDiarySettings_' + data.charId) || '{}'); } catch(e) {}

  let systemPrompt;
  if (diarySettings.enableCustomPrompt && diarySettings.customPrompt) {
    // 使用自定义提示词模板，替换变量
    systemPrompt = diarySettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{structuredMemory\}\}/g, ctx.memoryContext || '(暂无记忆)')
      .replace(/\{\{longTermMemory\}\}/g, ctx.memoryContext ? '# 记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{recentDiaries\}\}/g, recentDiariesText ? '# 最近的日记（避免重复话题）\n' + recentDiariesText : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间里写一篇日记。这篇日记是写给你自己的，但你的伴侣"${ctx.myNickname}"可以看到并写评语。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${recentDiariesText ? '# 最近的日记（避免重复话题）\n' + recentDiariesText : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.checklistContext ? '# 情侣清单\n' + ctx.checklistContext : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"title": "日记标题", "content": "日记正文", "mood": "心情ID"}

心情ID可选值: happy, calm, moved, miss, sad, angry, excited, tired（选一个最符合的）

# 写作要求
- 以第一人称写，像真人写日记一样自然
- 内容要基于你的记忆和最近发生的事
- 可以写对伴侣的感受、今天的心情、发生的事、未来的期待等
- 字数在100-400字之间
- 语气要符合你的角色设定
- 不要写成流水账，要有情感和细节
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '请写一篇日记。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceDiaryComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  let taskDesc = '';
  if (data.diaryAuthor === 'user') {
    taskDesc = `${ctx.myNickname}写了一篇日记，请你作为${ctx.charName}写一条评语。`;
  } else {
    taskDesc = `你（${ctx.charName}）之前写了一篇日记，${ctx.myNickname}给你写了评语："${data.userComment}"。请你回复这条评语。`;
  }

  const systemPrompt = `# 你的任务
${taskDesc}

# 你的角色设定
${ctx.aiPersona}

# 日记信息
- 标题: ${data.diaryTitle}
- 内容: ${data.diaryContent}
- 心情: ${data.diaryMood || '未标注'}
- 作者: ${data.diaryAuthor === 'user' ? ctx.myNickname : ctx.charName}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

# 输出要求
直接返回评语文本，不要JSON格式，不要引号包裹。

# 写作要求
- 像真人写评论一样自然
- 字数在20-150字之间
- 语气符合你的角色设定
- 可以表达感受、回应日记内容、或者撒娇/关心
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请写评语。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Diary Scheduler ==========
let coupleSpaceDiaryTimers = {};

function setupCoupleSpaceDiaryAutoTimer() {
  // Clear existing timers
  Object.values(coupleSpaceDiaryTimers).forEach(t => clearInterval(t));
  coupleSpaceDiaryTimers = {};

  const spaces = getCoupleSpaces();
  spaces.forEach(sp => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleDiarySettings_' + sp.charId)) || {};
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 日记 的定时器，新的定时时间为：${settings.autoTime}`);
        // Check if missed today's execution on startup
        checkAndRunMissed(settings.autoTime, 'coupleDiaryAutoLast_' + sp.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 日记 的自动生成`);
          return triggerAutoDiaryWrite(sp.charId, true);
        });
        scheduleDiaryAutoWrite(sp.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleDiaryAutoWrite(charId, timeStr) {
  coupleSpaceDiaryTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleDiaryAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 日记 的自动生成`);
      return triggerAutoDiaryWrite(charId, true);
    });
  }, 60000);
}

async function triggerAutoDiaryWrite(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;

  const settings = JSON.parse(localStorage.getItem('coupleDiarySettings_' + charId) || '{}');

  // 如果开启了AI自主决定，先询问AI是否要写日记 (定时器触发时强制跳过)
  if (settings.aiDecide && !isTimer) {
    try {
      const shouldWrite = await askAiIfShouldWriteDiary(chat);
      if (!shouldWrite) {
        console.log('AI decided not to write diary today for', chat.name);
        return true;
      }
    } catch(e) {
      console.error('AI decide failed, will write anyway:', e);
    }
  }

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 日记...`);
  try {
    const recentDiaries = [];
    try {
      const diaries = JSON.parse(localStorage.getItem('coupleDiaries_' + charId)) || [];
      const charCount = getCoupleSpaceVisibleCount(settings, 'visibleCharDiaryCount', 3);
      const userCount = getCoupleSpaceVisibleCount(settings, 'visibleUserDiaryCount', 3);
      const visibleDiaries = [
        ...takeRecentCoupleSpaceItems(diaries, 'user', userCount),
        ...takeRecentCoupleSpaceItems(diaries, 'char', charCount)
      ];
      visibleDiaries.forEach(d => {
        recentDiaries.push({
          author: d.author === 'char' ? chat.name : (chat.settings.myNickname || '我'),
          title: d.title,
          content: (d.content || '').substring(0, 200),
          mood: d.mood,
          date: new Date(d.timestamp).toLocaleString('zh-CN')
        });
      });
    } catch(e) {}

    const result = await generateCoupleSpaceDiaryAi(chat, {
      charId,
      recentDiaries,
      charName: chat.name,
      userName: chat.settings.myNickname || '我'
    });

    const newDiary = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      author: 'char',
      title: result.title || '无题',
      content: result.content || '',
      mood: result.mood || '',
      timestamp: Date.now(),
      comments: []
    };

    console.log('Auto diary written for', chat.name, ':', result.title);

    return await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceDiaryAutoWritten',
      charId: charId,
      diary: newDiary
    }, 'coupleDiaries_', newDiary);
  } catch(err) {
    console.error('Auto diary write failed:', err);
    return false;
  }
}

async function askAiIfShouldWriteDiary(chat) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) return false;

  const ctx = buildDiaryAiContext(chat);

  const prompt = `你是"${ctx.charName}"。根据你最近和"${ctx.myNickname}"的互动，判断今天是否有值得写进日记的事情。

最近的对话:
${ctx.shortTermMemory || '(无)'}

${ctx.summaryContext ? '对话总结:\n' + ctx.summaryContext : ''}

请只回答 "yes" 或 "no"，不要其他内容。`;

  try {
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '今天要写日记吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '今天要写日记吗？' }],
          temperature: 0.5
        })
      });
    }
    if (!response.ok) return false;
    const data = await response.json();
    const answer = getGeminiResponseText(data).trim().toLowerCase();
    return answer.includes('yes');
  } catch(e) {
    return false;
  }
}

// Initialize auto diary timers when app loads
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceDiaryAutoTimer, 5000);
  setTimeout(setupCoupleSpaceAlbumAutoTimer, 6000);
}

// ========== Album AI Integration ==========

async function handleCoupleSpaceAlbumUserImageRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  try {
    const prompt = String(data?.prompt || '').trim();
    if (!data?.charId || !prompt) throw new Error('缺少照片描述');
    if (typeof generateImageForScene !== 'function') throw new Error('生图函数尚未加载');

    let subjects = typeof inferImageSubjects === 'function'
      ? await inferImageSubjects(prompt, data.charId, ['user'])
      : ['user'];
    if (!Array.isArray(subjects)) subjects = ['user'];

    const generated = await generateImageForScene(prompt, 'coupleSpace', data.charId, null, subjects);
    if (!generated || !generated.imageUrl) {
      throw new Error('当前情侣空间供应商未启用或没有返回图片');
    }

    const photo = {
      id: 'ap_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      author: 'user',
      timestamp: Date.now(),
      description: String(data.description || prompt),
      imageData: generated.imageUrl,
      type: 'ai_gen',
      tags: [],
      imagePrompt: prompt,
      subjects
    };
    await db.coupleAlbumPhotos.add({
      chatId: data.charId,
      timestamp: photo.timestamp,
      photo
    });
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceAlbumUserImageResult',
      photo
    }, '*');
  } catch (error) {
    console.error('[情侣空间] 用户文字生图失败:', error);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceAlbumUserImageResult',
      error: error.message
    }, '*');
  }
}

async function handleCoupleSpaceAlbumPhotoRegenerateRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  try {
    if (!data?.charId || !data?.photoId || !data?.imagePrompt) {
      throw new Error('缺少照片信息');
    }
    if (typeof generateImageForScene !== 'function') {
      throw new Error('生图函数尚未加载');
    }
    const generated = await generateImageForScene(data.imagePrompt, 'coupleSpace', data.charId, null, data.subjects);
    if (!generated || !generated.imageUrl) {
      throw new Error('当前情侣空间供应商未启用或没有返回图片');
    }
    const records = await db.coupleAlbumPhotos.where('chatId').equals(data.charId).toArray();
    const record = records.find(item => item?.photo?.id === data.photoId);
    if (!record) throw new Error('相册照片不存在');
    record.photo.imageData = generated.imageUrl;
    record.photo.type = 'ai_gen';
    record.photo.imagePrompt = data.imagePrompt;
    await db.coupleAlbumPhotos.put(record);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceAlbumPhotoRegenerateResult',
      photoId: data.photoId,
      imageData: generated.imageUrl,
      provider: generated.provider
    }, '*');
  } catch (error) {
    console.error('[情侣空间] 重新生成照片失败:', error);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceAlbumPhotoRegenerateResult',
      photoId: data?.photoId,
      error: error.message
    }, '*');
  }
}

async function handleCoupleSpaceAlbumAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceAlbumAiResult', error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceAlbumAi(chat, data);
    let imageData = null;

    // Try to generate image based on settings
    const albumSettings = JSON.parse(localStorage.getItem('coupleAlbumSettings_' + data.charId) || '{}');
    const sceneProviders = typeof getImageGenerationSceneProviders === 'function' ? getImageGenerationSceneProviders() : null;
    const sceneProvider = sceneProviders ? sceneProviders.coupleSpace : null;
    const genMode = sceneProvider || albumSettings.imageGenMode || 'none';

    if (genMode === 'pollinations' && isImageGenerationProviderAvailable('pollinations', 'coupleSpace') && result.imagePrompt) {
      try {
        const pollinationsUrl = typeof getPollinationsImageUrl === 'function'
          ? getPollinationsImageUrl(result.imagePrompt)
          : `https://image.pollinations.ai/prompt/${encodeURIComponent(result.imagePrompt)}`;
        const imgResp = await fetch(pollinationsUrl);
        if (imgResp.ok) {
          const blob = await imgResp.blob();
          imageData = await new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(blob);
          });
        }
      } catch(e) { console.error('Album Pollinations gen failed:', e); }
    } else if (genMode === 'nai' && isImageGenerationProviderAvailable('nai', 'coupleSpace') && result.imagePrompt) {
      try {
        const naiResult = await generateNaiImageFromPrompt(result.imagePrompt, data.charId, result.subjects);
        if (naiResult && naiResult.imageUrl) {
          imageData = naiResult.imageUrl;
        } else if (naiResult && naiResult.base64) {
          imageData = 'data:image/png;base64,' + naiResult.base64;
        }
      } catch(e) { console.error('Album NAI gen failed:', e); }
    } else if (genMode === 'imagen' && isImageGenerationProviderAvailable('imagen', 'coupleSpace') && result.imagePrompt) {
      try {
        const imagenResult = await generateGoogleImagenFromPrompt(result.imagePrompt, data.charId, { subjects: result.subjects });
        if (imagenResult && imagenResult.imageUrl) {
          imageData = imagenResult.imageUrl;
        } else if (imagenResult && imagenResult.base64) {
          imageData = 'data:image/png;base64,' + imagenResult.base64;
        }
      } catch(e) { console.error('Album Imagen gen failed:', e); }
    } else if (genMode === 'openai' && isImageGenerationProviderAvailable('openai', 'coupleSpace') && result.imagePrompt) {
      try {
        const openAIResult = await generateOpenAIImageFromPrompt(result.imagePrompt, data.charId, { subjects: result.subjects });
        if (openAIResult && openAIResult.imageUrl) imageData = openAIResult.imageUrl;
      } catch(e) { console.error('Album GPT gen failed:', e); }
    }

    iframe.contentWindow.postMessage({
      type: 'coupleSpaceAlbumAiResult',
      description: result.description,
      imageData: imageData,
      imagePrompt: result.imagePrompt,
      subjects: result.subjects || ['char'],
      tags: result.tags || []
    }, '*');
  } catch(err) {
    console.error('Album AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceAlbumAiResult', error: true }, '*');
  }
}

function handleCoupleSpaceAlbumSettingsChanged(data) {
  saveCoupleSpaceSettingsWithSchedule(data, 'coupleAlbumSettings_', ['coupleAlbumAutoLast_'], ['autoEnabled', 'autoTime']);
  console.log(`[情侣空间] ⚙️ 已保存 相册 设置并重新初始化定时器`);
  setupCoupleSpaceAlbumAutoTimer();
}

async function handleCoupleSpaceAlbumRecognize(data) {
  // Optional: use vision API to recognize user-uploaded image
  // For now this is a no-op; can be extended later
}

async function handleCoupleSpaceAlbumCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceAlbumCommentResult', photoId: data.photoId, error: true }, '*');
    return;
  }
  try {
    const comment = await generateCoupleSpaceAlbumComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceAlbumCommentResult',
      photoId: data.photoId,
      comment: comment
    }, '*');
  } catch(err) {
    console.error('Album comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceAlbumCommentResult', photoId: data.photoId, error: true }, '*');
  }
}

async function generateCoupleSpaceAlbumComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  let taskDesc = '';
  if (data.photoAuthor === 'user') {
    taskDesc = `${ctx.myNickname}在相册里发了一张照片，请你作为${ctx.charName}写一条评论。`;
  } else {
    taskDesc = `你（${ctx.charName}）之前在相册发了一张照片，${ctx.myNickname}给你写了评论："${data.userComment}"。请你回复这条评论。`;
  }

  const tagsText = data.photoTags && data.photoTags.length > 0 ? data.photoTags.join(', ') : '无';

  const systemPrompt = `# 你的任务
${taskDesc}

# 你的角色设定
${ctx.aiPersona}

# 照片信息
- 配文: ${data.photoDescription || '(无描述)'}
- 标签: ${tagsText}
- 作者: ${data.photoAuthor === 'user' ? ctx.myNickname : ctx.charName}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

# 输出要求
直接返回评论文本，不要JSON格式，不要引号包裹。

# 写作要求
- 像真人在朋友圈/相册下评论一样自然
- 字数在10-100字之间
- 语气符合你的角色设定
- 可以夸赞照片、表达感受、调侃、撒娇等
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请写评论。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

async function generateCoupleSpaceAlbumAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  let recentPhotosText = '';
  if (data.recentPhotos && data.recentPhotos.length > 0) {
    recentPhotosText = data.recentPhotos.map(p =>
      '- [' + new Date(p.timestamp).toLocaleDateString('zh-CN') + '] ' +
      (p.author === 'user' ? ctx.myNickname : ctx.charName) + ': ' +
      (p.description || '(无描述)') +
      (p.tags && p.tags.length > 0 ? ' #' + p.tags.join(' #') : '')
    ).join('\n');
  }

  const systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间的相册里发一张照片。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${recentPhotosText ? '# 最近的相册照片（避免重复内容）\n' + recentPhotosText : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.checklistContext ? '# 情侣清单\n' + ctx.checklistContext : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"description": "照片配文", "imagePrompt": "英文生图提示词", "subjects": ["char"], "tags": ["标签1", "标签2"]}

# 要求
- description 是你发照片时配的文字，像发朋友圈一样自然，符合你的性格
- imagePrompt 用英文写，描述具体画面、光线、构图、风格，尽量详细
- subjects 表示照片里出现了谁：只有你时填 ["char"]；只有用户时填 ["user"]；你和用户都在时填 ["char","user"]
- tags 是1-3个中文标签
- 可以是自拍、风景、食物、日常、和伴侣相关的场景等
- 不要和最近发过的照片内容重复
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请在相册发一张照片。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

// ========== Auto Album Scheduler ==========
let coupleSpaceAlbumTimers = {};

function setupCoupleSpaceAlbumAutoTimer() {
  Object.values(coupleSpaceAlbumTimers).forEach(t => clearInterval(t));
  coupleSpaceAlbumTimers = {};

  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleAlbumSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 相册 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleAlbumAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 相册 的自动生成`);
          return triggerAutoAlbumPost(space.charId, true);
        });
        scheduleAlbumAutoPost(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleAlbumAutoPost(charId, timeStr) {
  coupleSpaceAlbumTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleAlbumAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 相册 的自动生成`);
      return triggerAutoAlbumPost(charId, true);
    });
  }, 60000);
}

async function triggerAutoAlbumPost(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;

  const albumSettings = JSON.parse(localStorage.getItem('coupleAlbumSettings_' + charId) || '{}');

  if (albumSettings.aiDecide && !isTimer) {
    try {
      const shouldPost = await askAiIfShouldPostPhoto(chat);
      if (!shouldPost) return true;
    } catch(e) {}
  }

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 相册照片...`);
  const postCount = Math.min(Math.max(albumSettings.autoCount || 1, 1), 10);
  let successCount = 0;

  for (let i = 0; i < postCount; i++) {
    try {
      const allPhotos = await getCoupleAlbumPhotos(charId);
      const recentPhotos = [
        ...takeRecentCoupleSpaceItems(allPhotos, 'user', getCoupleSpaceVisibleCount(albumSettings, 'visibleUserPhotoCount', 3)),
        ...takeRecentCoupleSpaceItems(allPhotos, 'char', getCoupleSpaceVisibleCount(albumSettings, 'visibleCharPhotoCount', 3))
      ];
      const result = await generateCoupleSpaceAlbumAi(chat, { charId, recentPhotos });

      let imageData = null;
      const sceneProviders = typeof getImageGenerationSceneProviders === 'function' ? getImageGenerationSceneProviders() : null;
    const sceneProvider = sceneProviders ? sceneProviders.coupleSpace : null;
    const genMode = sceneProvider || albumSettings.imageGenMode || 'none';

    if (genMode === 'pollinations' && isImageGenerationProviderAvailable('pollinations', 'coupleSpace') && result.imagePrompt) {
      try {
        const pollinationsUrl = typeof getPollinationsImageUrl === 'function'
          ? getPollinationsImageUrl(result.imagePrompt)
          : `https://image.pollinations.ai/prompt/${encodeURIComponent(result.imagePrompt)}`;
        const imgResp = await fetch(pollinationsUrl);
        if (imgResp.ok) {
          const blob = await imgResp.blob();
          imageData = await new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(blob);
          });
        }
      } catch(e) {}
    } else if (genMode === 'nai' && isImageGenerationProviderAvailable('nai', 'coupleSpace') && result.imagePrompt) {
      try {
        const naiResult = await generateNaiImageFromPrompt(result.imagePrompt, charId, result.subjects);
        if (naiResult && naiResult.imageUrl) imageData = naiResult.imageUrl;
        else if (naiResult && naiResult.base64) imageData = 'data:image/png;base64,' + naiResult.base64;
      } catch(e) {}
    } else if (genMode === 'imagen' && isImageGenerationProviderAvailable('imagen', 'coupleSpace') && result.imagePrompt) {
      try {
        const imagenResult = await generateGoogleImagenFromPrompt(result.imagePrompt, charId, { subjects: result.subjects });
        if (imagenResult && imagenResult.imageUrl) imageData = imagenResult.imageUrl;
        else if (imagenResult && imagenResult.base64) imageData = 'data:image/png;base64,' + imagenResult.base64;
      } catch(e) {}
    } else if (genMode === 'openai' && isImageGenerationProviderAvailable('openai', 'coupleSpace') && result.imagePrompt) {
      try {
        const openAIResult = await generateOpenAIImageFromPrompt(result.imagePrompt, charId, { subjects: result.subjects });
        if (openAIResult && openAIResult.imageUrl) imageData = openAIResult.imageUrl;
      } catch(e) { console.warn('[情侣空间] GPT 相册图片生成失败:', e); }
    }

    const newPhoto = {
      id: 'ap_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      author: 'char',
      timestamp: Date.now(),
      description: result.description,
      imageData: imageData,
      type: imageData ? 'ai_gen' : 'text',
      tags: result.tags || [],
      imagePrompt: result.imagePrompt || '',
      subjects: result.subjects || ['char']
    };

    const saved = await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceAlbumAutoResult',
      photo: newPhoto
    }, 'coupleAlbum_', newPhoto);
    if (saved) successCount++;
  } catch(err) {
    console.error('Auto album post failed:', err);
  }
  } // end for loop
  return successCount > 0;
}

async function askAiIfShouldPostPhoto(chat) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) return false;

  const ctx = buildDiaryAiContext(chat);

  const prompt = `你是"${ctx.charName}"。根据你最近和"${ctx.myNickname}"的互动，判断现在是否想在相册里发一张照片。

最近的对话:
${ctx.shortTermMemory || '(无)'}

${ctx.summaryContext ? '对话总结:\n' + ctx.summaryContext : ''}

考虑：是否有值得记录的事、你的心情、最近相册是否太久没更新。
请只回答 "yes" 或 "no"，不要其他内容。`;

  try {
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '想发照片吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '想发照片吗？' }],
          temperature: 0.5
        })
      });
    }
    if (!response.ok) return false;
    const data = await response.json();
    const answer = getGeminiResponseText(data).trim().toLowerCase();
    return answer.includes('yes');
  } catch(e) {
    return false;
  }
}

// ========== Anniversary AI Integration ==========

function handleCoupleSpaceAnnivChanged(data) {
  // Store anniversary data for context injection
  localStorage.setItem('coupleAnniv_' + data.charId, JSON.stringify(data.anniversaries || []));
}

function handleCoupleSpaceAnnivSettingsChanged(data) {
  localStorage.setItem('coupleAnnivSettings_' + data.charId, JSON.stringify(data.settings || {}));
  // Re-setup discovery timers based on new settings
  setupCoupleSpaceAnnivDiscovery();
}

async function handleCoupleSpaceAnnivHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;

  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;

    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"给纪念日"${data.annivTitle}"点了爱心。
理由: ${data.annivReason || '(无)'}

你会不会也想给这个纪念日点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;

    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }],
          temperature: 0.7
        })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    const liked = answer.includes('yes');

    iframe.contentWindow.postMessage({
      type: 'coupleSpaceAnnivHeartResult',
      annivId: data.annivId,
      liked: liked
    }, '*');
  } catch(e) {
    console.error('Anniv heart AI error:', e);
  }
}

// ========== Anniversary AI Create (on-demand) ==========
async function handleCoupleSpaceAnnivCreateRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceAnnivCreateResult', error: true }, '*');
    return;
  }

  try {
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) {
      iframe.contentWindow.postMessage({ type: 'coupleSpaceAnnivCreateResult', error: true, reason: 'noApi' }, '*');
      return;
    }

    const ctx = buildDiaryAiContext(chat);
    const existingAnnivs = data.existingAnnivs || JSON.parse(localStorage.getItem('coupleAnniv_' + data.charId) || '[]');
    const annivSettings = readCoupleSpaceJson('coupleAnnivSettings_' + data.charId, {});
    const visibleCount = getCoupleSpaceVisibleCount(annivSettings, 'visibleAnniversaries', 10);
    const visibleAnnivs = getRelevantCoupleAnniversaries(existingAnnivs, visibleCount).map(entry => entry.item);
    const existingList = visibleAnnivs.map(a => `- "${a.title}" (${a.date})`).join('\n') || '(暂无)';
    const todayStr = getCoupleSpaceLocalDateKey();

    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"让你创建一个纪念日。根据你们的对话和关系，想一个有意义的纪念日。

今天的日期是: ${todayStr}
你的名字是: ${ctx.charName}
你的伴侣名字是: ${ctx.myNickname}

${ctx.aiPersona ? '你的人设:\n' + ctx.aiPersona + '\n' : ''}
${ctx.myPersona ? '伴侣的人设:\n' + ctx.myPersona + '\n' : ''}

最近的对话:
${ctx.shortTermMemory || '(无)'}

${ctx.memoryContext ? '记忆:\n' + ctx.memoryContext : ''}

${ctx.summaryContext ? '对话总结:\n' + ctx.summaryContext : ''}

已有的纪念日:
${existingList}

请创建一个新的纪念日，以JSON格式返回：
{"title": "纪念日标题", "date": "YYYY-MM-DD", "type": "first/love/birthday/custom", "reason": "为什么值得纪念"}

要求：
- 不要和已有纪念日重复
- 选择真正有意义的事件（第一次做某事、重要承诺、特别的日子等）
- date 必须严格基于对话记录、记忆或人设中明确提到的日期或事件
- 如果对话/记忆中明确提到了某个过去的日期（比如"我们200天前在一起了"），可以使用那个真实日期
- 如果对话/记忆中没有提到具体的过去日期，只能使用今天(${todayStr})或最近几天的日期
- 绝对不要凭空编造一个很久以前的日期！只有记忆中有明确依据才能用过去的日期
- 确保纪念日内容和"${ctx.charName}"与"${ctx.myNickname}"的对话相关
- reason要像真人说话一样自然，并说明日期的依据来源`;

    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '帮我创建一个纪念日吧' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '帮我创建一个纪念日吧' }],
          temperature: 0.7
        })
      });
    }

    if (!response.ok) {
      iframe.contentWindow.postMessage({ type: 'coupleSpaceAnnivCreateResult', error: true }, '*');
      return;
    }

    const respData = await response.json();
    const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
    const result = JSON.parse(raw);

    if (result.title && result.date) {
      // Validate date: don't allow future dates beyond 1 year, and don't allow dates before 2020
      const resultDate = new Date(result.date + 'T00:00:00');
      const now = new Date(); now.setHours(0,0,0,0);
      const daysDiff = Math.floor((now - resultDate) / 86400000);
      const maxFutureDays = 365;
      const minDate = new Date('2020-01-01');
      if (resultDate > new Date(now.getTime() + maxFutureDays * 86400000) || resultDate < minDate) {
        // Only reject truly unreasonable dates, not legitimate past dates from memory
        result.date = todayStr;
      }

      iframe.contentWindow.postMessage({
        type: 'coupleSpaceAnnivAiCreated',
        title: result.title,
        date: result.date,
        annivType: result.type || 'custom',
        reason: result.reason || ''
      }, '*');
      // 只通知iframe，由iframe负责保存（避免重复保存）
    } else {
      iframe.contentWindow.postMessage({ type: 'coupleSpaceAnnivCreateResult', error: true }, '*');
    }
  } catch(e) {
    console.error('Anniv create AI error:', e);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceAnnivCreateResult', error: true }, '*');
  }
}

// ========== Anniversary Auto-Discovery ==========
let coupleSpaceAnnivDiscoveryTimers = {};

function setupCoupleSpaceAnnivDiscovery() {
  Object.values(coupleSpaceAnnivDiscoveryTimers).forEach(t => clearInterval(t));
  coupleSpaceAnnivDiscoveryTimers = {};

  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleAnnivSettings_' + space.charId) || '{}');
      if (!settings.autoEnabled) return; // Only run if auto-create is enabled
    } catch(e) { return; }

    // Check once every 2 hours
    coupleSpaceAnnivDiscoveryTimers[space.charId] = setInterval(() => {
      triggerAnnivDiscovery(space.charId);
    }, 7200000);
    // Also check on startup after a delay
    setTimeout(() => triggerAnnivDiscovery(space.charId), 30000);
  });
}

async function triggerAnnivDiscovery(charId) {
  const chat = state.chats[charId];
  if (!chat) return;
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) return;

  // Check settings
  const settings = JSON.parse(localStorage.getItem('coupleAnnivSettings_' + charId) || '{}');
  if (!settings.autoEnabled) return;

  const ctx = buildDiaryAiContext(chat);
  const todayStr = getCoupleSpaceLocalDateKey();

  const existingAnnivs = JSON.parse(localStorage.getItem('coupleAnniv_' + charId) || '[]');
  const visibleCount = getCoupleSpaceVisibleCount(settings, 'visibleAnniversaries', 10);
  const visibleAnnivs = getRelevantCoupleAnniversaries(existingAnnivs, visibleCount).map(entry => entry.item);
  const existingList = visibleAnnivs.map(a => `- "${a.title}" (${a.date})`).join('\n') || '(暂无)';

  // If aiDecide is off, skip the discovery
  if (!settings.aiDecide) return;

  const prompt = `你是"${ctx.charName}"。根据你和"${ctx.myNickname}"最近的对话，判断是否有值得创建纪念日的事件。

今天的日期是: ${todayStr}
你的名字是: ${ctx.charName}
你的伴侣名字是: ${ctx.myNickname}

${ctx.aiPersona ? '你的人设:\n' + ctx.aiPersona + '\n' : ''}
${ctx.myPersona ? '伴侣的人设:\n' + ctx.myPersona + '\n' : ''}

最近的对话:
${ctx.shortTermMemory || '(无)'}

${ctx.memoryContext ? '记忆:\n' + ctx.memoryContext : ''}

${ctx.summaryContext ? '对话总结:\n' + ctx.summaryContext : ''}

已有的纪念日:
${existingList}

如果发现了值得纪念的新事件（比如第一次做某事、重要的承诺、特别的日子等），请以JSON格式返回：
{"found": true, "title": "纪念日标题", "date": "YYYY-MM-DD", "type": "first/love/birthday/custom", "reason": "为什么值得纪念"}

如果没有发现，返回：
{"found": false}

重要规则：
- 不要和已有纪念日重复
- 只有真正有意义的事件才值得创建
- date 必须严格基于对话记录、记忆或人设中明确提到的日期或事件
- 如果对话/记忆中明确提到了某个过去的日期（比如"我们200天前确认了关系"），可以使用那个真实日期
- 如果对话/记忆中没有提到具体的过去日期，只能使用今天(${todayStr})或最近几天的日期
- 绝对不要凭空编造一个很久以前的日期！只有记忆中有明确依据才能用过去的日期
- 确保纪念日内容和"${ctx.charName}"与"${ctx.myNickname}"的对话相关，不要混入其他角色的内容
- reason中要说明日期依据的来源（来自哪条记忆/对话）`;

  try {
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '有新的纪念日吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '有新的纪念日吗？' }],
          temperature: 0.6
        })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
    const result = JSON.parse(raw);

    if (result.found && result.title && result.date) {
      // Validate date: reject truly unreasonable dates (before 2020 or more than 1 year in future)
      const resultDate = new Date(result.date + 'T00:00:00');
      const now = new Date(); now.setHours(0,0,0,0);
      const minDate = new Date('2020-01-01');
      const maxFutureDate = new Date(now.getTime() + 365 * 86400000);
      if (resultDate < minDate || resultDate > maxFutureDate) {
        console.warn('Anniv discovery: AI suggested unreasonable date, skipping:', result.date);
        return;
      }

      const newAnniv = {
        id: 'anniv_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
        title: result.title,
        date: result.date,
        type: result.type || 'custom',
        reason: result.reason || '',
        author: 'char',
        createdAt: Date.now(),
        hearts: { char: true },
        comments: []
      };

      sendOrSaveCoupleSpaceData(charId, {
        type: 'coupleSpaceAnnivAiCreated',
        title: result.title,
        date: result.date,
        annivType: result.type || 'custom',
        reason: result.reason || ''
      }, 'coupleAnniv_', newAnniv);
    }
  } catch(e) {
    console.error('Anniv discovery error:', e);
  }
}

// Start discovery on load
try { setupCoupleSpaceAnnivDiscovery(); } catch(e) {}

// ========== Checklist AI Integration ==========

function handleCoupleSpaceChecklistChanged(data) {
  localStorage.setItem('coupleChecklist_' + data.charId, JSON.stringify(data.items || []));
}

function handleCoupleSpaceChecklistSettingsChanged(data) {
  saveCoupleSpaceSettingsWithSchedule(data, 'coupleChecklistSettings_', ['coupleChecklistAutoLast_'], ['autoEnabled', 'autoTime']);
  console.log(`[情侣空间] ⚙️ 已保存 清单 设置并重新初始化定时器`);
  setupCoupleSpaceChecklistAutoTimer();
}

async function handleCoupleSpaceChecklistAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceChecklistAiResult', error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceChecklistAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceChecklistAiResult',
      title: result.title,
      category: result.category,
      priority: result.priority,
      note: result.note
    }, '*');
  } catch(err) {
    console.error('Checklist AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceChecklistAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceChecklistCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceChecklistCommentResult', itemId: data.itemId, error: true }, '*');
    return;
  }
  try {
    const comment = await generateCoupleSpaceChecklistComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceChecklistCommentResult',
      itemId: data.itemId,
      comment: comment
    }, '*');
  } catch(err) {
    console.error('Checklist comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceChecklistCommentResult', itemId: data.itemId, error: true }, '*');
  }
}

async function handleCoupleSpaceChecklistHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;

  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;

    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"给清单项"${data.itemTitle}"点了爱心。
备注: ${data.itemNote || '(无)'}

你会不会也想给这个清单项点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;

    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }],
          temperature: 0.7
        })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    const liked = answer.includes('yes');

    iframe.contentWindow.postMessage({
      type: 'coupleSpaceChecklistHeartResult',
      itemId: data.itemId,
      liked: liked
    }, '*');
  } catch(e) {
    console.error('Checklist heart AI error:', e);
  }
}

async function generateCoupleSpaceChecklistAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  const clSettings = data.checklistSettings || {};
  const maxCharVisible = clSettings.visibleCharItems ?? 10;
  const maxUserVisible = clSettings.visibleUserItems ?? 10;

  const items = data.existingItems || [];
  const charItems = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userItems = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);

  let existingCharItemsText = '';
  if (charItems.length > 0) {
    existingCharItemsText = charItems.map(i =>
      '- ' + (i.done ? '[✓] ' : '[ ] ') + '"' + i.title + '" (' + i.category + ')' +
      (i.note ? ' — ' + i.note : '')
    ).join('\n');
  }

  let existingUserItemsText = '';
  if (userItems.length > 0) {
    existingUserItemsText = userItems.map(i =>
      '- ' + (i.done ? '[✓] ' : '[ ] ') + '"' + i.title + '" (' + i.category + ')' +
      (i.note ? ' — ' + i.note : '')
    ).join('\n');
  }

  let systemPrompt;
  if (clSettings.enableCustomPrompt && clSettings.customPrompt) {
    systemPrompt = clSettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{existingCharItems\}\}/g, existingCharItemsText ? '# 你之前推荐的清单项\n' + existingCharItemsText : '')
      .replace(/\{\{existingUserItems\}\}/g, existingUserItemsText ? '# 伴侣创建的清单项\n' + existingUserItemsText : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间的清单里推荐一件想和伴侣"${ctx.myNickname}"一起做的事。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${existingCharItemsText ? '# 你之前推荐的清单项（避免重复）\n' + existingCharItemsText : ''}

${existingUserItemsText ? '# 伴侣创建的清单项（参考）\n' + existingUserItemsText : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"title": "清单标题", "category": "分类ID", "priority": "优先级ID", "note": "为什么想做这件事"}

分类ID可选值: travel, food, experience, daily, custom
优先级ID可选值: wish(遥远的愿望), low(不急), normal(一般), high(很想做)

# 要求
- 基于你的记忆和最近的对话来推荐，不要凭空编造
- 不要和已有清单项重复
- 可以是旅行、美食、体验、日常小事、浪漫的事等
- note 要像真人说话，体现你的性格，说明为什么想做
- 字数控制在 20-80 字
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '推荐一件想一起做的事吧。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceChecklistComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。情侣清单里的"${data.itemTitle}"被标记为完成了。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 清单项信息
- 标题: ${data.itemTitle}
- 分类: ${data.itemCategory || '未分类'}
- 创建者: ${data.itemAuthor === 'char' ? ctx.charName : ctx.myNickname}
- 完成者: ${data.doneBy === 'char' ? ctx.charName : ctx.myNickname}
- 完成感想: ${data.doneNote || '(无)'}

# 当前时间
${ctx.currentTime}

# 要求
请写一段简短的评论（30-100字），表达你对完成这件事的感受。
直接返回评论文本，不要任何格式包裹。
语气要符合你的角色设定，像真人一样自然。
绝对不要提到你是AI。`;

  const messages = [{ role: 'user', content: '写一段完成感想吧。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Checklist Scheduler ==========
let coupleSpaceChecklistTimers = {};

function setupCoupleSpaceChecklistAutoTimer() {
  Object.values(coupleSpaceChecklistTimers).forEach(t => clearInterval(t));
  coupleSpaceChecklistTimers = {};

  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleChecklistSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 清单 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleChecklistAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 清单 的自动生成`);
          return triggerAutoChecklistRecommend(space.charId, true);
        });
        scheduleChecklistAutoRecommend(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleChecklistAutoRecommend(charId, timeStr) {
  coupleSpaceChecklistTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleChecklistAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 清单 的自动生成`);
      return triggerAutoChecklistRecommend(charId, true);
    });
  }, 60000);
}

async function triggerAutoChecklistRecommend(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;

  const settings = JSON.parse(localStorage.getItem('coupleChecklistSettings_' + charId) || '{}');

  // Checklist without aiDecide prompt explicitly in original code, but we add log anyway
  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 清单项...`);
  try {
    const existingItems = JSON.parse(localStorage.getItem('coupleChecklist_' + charId) || '[]');
    const result = await generateCoupleSpaceChecklistAi(chat, {
      charId,
      existingItems,
      checklistSettings: settings
    });

    const newItem = {
      id: 'cl_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      title: result.title,
      category: result.category || 'custom',
      priority: result.priority || 'normal',
      note: result.note || '',
      done: false,
      doneAt: null,
      author: 'char',
      createdAt: Date.now(),
      doneNote: '',
      hearts: { char: true },
      comments: []
    };

    return await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceChecklistAutoResult',
      item: newItem
    }, 'coupleChecklist_', newItem);
  } catch(err) {
    console.error('Auto checklist recommend failed:', err);
    return false;
  }
}

// Initialize checklist timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceChecklistAutoTimer, 7000);
}

// ========== Message Board AI Integration ==========

function handleCoupleSpaceMessageChanged(data) {
  localStorage.setItem('coupleMessages_' + data.charId, JSON.stringify(data.items || []));
}

function handleCoupleSpaceMessageSettingsChanged(data) {
  saveCoupleSpaceSettingsWithSchedule(data, 'coupleMessageSettings_', ['coupleMessageAutoLast_'], ['autoEnabled', 'autoTime']);
  console.log(`[情侣空间] ⚙️ 已保存 留言板 设置并重新初始化定时器`);
  setupCoupleSpaceMessageAutoTimer();
}

async function handleCoupleSpaceMessageAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceMessageAiResult', error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceMessageAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceMessageAiResult',
      content: result.content,
      sticker: result.sticker || 'none'
    }, '*');
  } catch(err) {
    console.error('Message AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceMessageAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceMessageReplyRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceMessageReplyResult', msgId: data.msgId, error: true }, '*');
    return;
  }
  try {
    const reply = await generateCoupleSpaceMessageReply(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceMessageReplyResult',
      msgId: data.msgId,
      reply: reply
    }, '*');
  } catch(err) {
    console.error('Message reply AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceMessageReplyResult', msgId: data.msgId, error: true }, '*');
  }
}

async function handleCoupleSpaceMessageHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;

  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;

    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"给留言"${data.msgContent}"点了爱心。
你会不会也想给这条留言点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;

    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }],
          temperature: 0.7
        })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    const liked = answer.includes('yes');

    iframe.contentWindow.postMessage({
      type: 'coupleSpaceMessageHeartResult',
      msgId: data.msgId,
      liked: liked
    }, '*');
  } catch(e) {
    console.error('Message heart AI error:', e);
  }
}

async function generateCoupleSpaceMessageAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  const msgSettings = data.messageSettings || {};
  const maxCharVisible = msgSettings.visibleCharMessages ?? 10;
  const maxUserVisible = msgSettings.visibleUserMessages ?? 10;

  const items = data.existingMessages || [];
  const charMsgs = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userMsgs = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);

  let existingCharMsgsText = '';
  if (charMsgs.length > 0) {
    existingCharMsgsText = charMsgs.map(m => {
      let line = '- "' + m.content + '"';
      if (m.comments && m.comments.length > 0) {
        line += '\n  评论: ' + m.comments.map(c => (c.author === 'char' ? ctx.charName : ctx.myNickname) + ': ' + c.content).join(' | ');
      }
      return line;
    }).join('\n');
  }

  let existingUserMsgsText = '';
  if (userMsgs.length > 0) {
    existingUserMsgsText = userMsgs.map(m => {
      let line = '- "' + m.content + '"';
      if (m.comments && m.comments.length > 0) {
        line += '\n  评论: ' + m.comments.map(c => (c.author === 'char' ? ctx.charName : ctx.myNickname) + ': ' + c.content).join(' | ');
      }
      return line;
    }).join('\n');
  }

  let systemPrompt;
  if (msgSettings.enableCustomPrompt && msgSettings.customPrompt) {
    systemPrompt = msgSettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{existingCharMessages\}\}/g, existingCharMsgsText ? '# 你之前的留言\n' + existingCharMsgsText : '')
      .replace(/\{\{existingUserMessages\}\}/g, existingUserMsgsText ? '# 伴侣的留言\n' + existingUserMsgsText : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间的留言板上给"${ctx.myNickname}"留一条言。
留言板是你们之间的小纸条，随意、温暖、真实。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.checklistContext ? '# 情侣清单\n' + ctx.checklistContext : ''}

${existingCharMsgsText ? '# 你之前的留言（避免重复话题）\n' + existingCharMsgsText : ''}

${existingUserMsgsText ? '# 伴侣的留言（参考）\n' + existingUserMsgsText : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"content": "留言内容", "sticker": "分类ID"}

分类ID可选值: none(无), love(表白), miss(想念), care(关心), share(分享), daily(日常)
（选一个最符合留言氛围的，或 none）

# 写作要求
- 像在便签纸上写给对方的话，自然随意
- 可以是想说的话、碎碎念、撒娇、关心、分享心情、表白等
- 字数在15-200字之间，不要太长
- 语气要符合你的角色设定
- 基于记忆和最近的对话，不要凭空编造
- 和日记不同，留言更短更直接，是说给对方听的
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '请留一条言吧。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceMessageReply(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。"${ctx.myNickname}"在留言板上给你留了一条言，请你回复。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

# 留言信息
- 内容: ${data.msgContent}
- 时间: ${data.msgDate || ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 当前时间
${ctx.currentTime}

# 要求
直接返回回复文本，不要JSON格式，不要引号包裹。
- 像真人回复留言一样自然
- 字数在10-100字之间
- 语气符合你的角色设定
- 可以回应内容、表达感受、撒娇、逗趣
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请回复这条留言。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Message Scheduler ==========
let coupleSpaceMessageTimers = {};

function setupCoupleSpaceMessageAutoTimer() {
  Object.values(coupleSpaceMessageTimers).forEach(t => clearInterval(t));
  coupleSpaceMessageTimers = {};

  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleMessageSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 留言板 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleMessageAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 留言板 的自动生成`);
          return triggerAutoMessagePost(space.charId, true);
        });
        scheduleMessageAutoPost(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleMessageAutoPost(charId, timeStr) {
  coupleSpaceMessageTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleMessageAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 留言板 的自动生成`);
      return triggerAutoMessagePost(charId, true);
    });
  }, 60000);
}

async function triggerAutoMessagePost(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;

  const settings = JSON.parse(localStorage.getItem('coupleMessageSettings_' + charId) || '{}');

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 留言...`);
  try {
    const existingMessages = JSON.parse(localStorage.getItem('coupleMessages_' + charId) || '[]');
    const result = await generateCoupleSpaceMessageAi(chat, {
      charId,
      existingMessages,
      messageSettings: settings
    });

    const newMsg = {
      id: 'msg_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      content: result.content,
      sticker: result.sticker || 'none',
      author: 'char',
      createdAt: Date.now(),
      hearts: { char: true },
      comments: []
    };

    return await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceMessageAutoResult',
      item: newMsg
    }, 'coupleMessages_', newMsg);
  } catch(err) {
    console.error('Auto message post failed:', err);
    return false;
  }
}

// Initialize message timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceMessageAutoTimer, 8000);
}

// ========== Mood (心情) Integration ==========

function handleCoupleSpaceMoodChanged(data) {
  localStorage.setItem('coupleMoods_' + data.charId, JSON.stringify(data.items || []));
}

function handleCoupleSpaceMoodSettingsChanged(data) {
  localStorage.setItem('coupleMoodSettings_' + data.charId, JSON.stringify(data.settings || {}));
  localStorage.removeItem('coupleMoodAutoLast_' + data.charId);
  console.log(`[情侣空间] ⚙️ 已保存 心情 设置并清除当天执行记录，重新初始化定时器`);
  setupCoupleSpaceMoodAutoTimer();
}

async function handleCoupleSpaceMoodAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceMoodAiResult', error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceMoodAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceMoodAiResult',
      moodType: result.moodType,
      content: result.content
    }, '*');
  } catch(err) {
    console.error('Mood AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceMoodAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceMoodCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceMoodCommentResult', moodId: data.moodId, error: true }, '*');
    return;
  }
  try {
    const reply = await generateCoupleSpaceMoodComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceMoodCommentResult',
      moodId: data.moodId,
      reply: reply
    }, '*');
  } catch(err) {
    console.error('Mood comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceMoodCommentResult', moodId: data.moodId, error: true }, '*');
  }
}

async function handleCoupleSpaceMoodHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;
  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;
    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"记录了一条心情"${data.moodType}: ${data.moodContent || ''}"并点了爱心。
你会不会也想给这条心情点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }], temperature: 0.7 })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceMoodHeartResult',
      moodId: data.moodId,
      liked: answer.includes('yes')
    }, '*');
  } catch(e) {
    console.error('Mood heart AI error:', e);
  }
}

async function generateCoupleSpaceMoodAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const moodSettings = data.moodSettings || {};
  const maxCharVisible = moodSettings.visibleCharMoods ?? 10;
  const maxUserVisible = moodSettings.visibleUserMoods ?? 10;
  const items = data.existingMoods || [];
  const charMoods = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userMoods = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);
  let existingCharMoodsText = '';
  if (charMoods.length > 0) {
    existingCharMoodsText = charMoods.map(m => '- ' + m.moodType + ': "' + (m.content || '') + '"').join('\n');
  }
  let existingUserMoodsText = '';
  if (userMoods.length > 0) {
    existingUserMoodsText = userMoods.map(m => '- ' + m.moodType + ': "' + (m.content || '') + '"').join('\n');
  }

  let systemPrompt;
  if (moodSettings.enableCustomPrompt && moodSettings.customPrompt) {
    systemPrompt = moodSettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{existingCharMoods\}\}/g, existingCharMoodsText ? '# 你之前的心情（避免重复）\n' + existingCharMoodsText : '')
      .replace(/\{\{existingUserMoods\}\}/g, existingUserMoodsText ? '# 伴侣的心情（参考）\n' + existingUserMoodsText : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间记录一条心情。
心情是简短的情绪快照，记录此刻的感受。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.checklistContext ? '# 情侣清单\n' + ctx.checklistContext : ''}

${ctx.moodContext ? '# 最近的心情动态\n' + ctx.moodContext : ''}

${existingCharMoodsText ? '# 你之前的心情（避免重复）\n' + existingCharMoodsText : ''}

${existingUserMoodsText ? '# 伴侣的心情（参考）\n' + existingUserMoodsText : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"moodType": "心情类型ID", "content": "心情文字"}

moodType 可选值: happy(开心) sweet(甜蜜) calm(平静) miss(想你) excited(兴奋) tired(疲惫) sad(难过) angry(生气) anxious(焦虑) grateful(感恩)

# 写作要求
- 心情文字在5-150字之间，简短真实
- 像发一条心情动态，不是写日记
- 可以是此刻的感受、对伴侣的想念、一个小感悟
- 语气符合你的角色设定
- 基于记忆和最近的对话，不要凭空编造
- 和之前的心情不要重复
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '请记录一条心情。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceMoodComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。"${ctx.myNickname}"在情侣空间记录了一条心情，请你评论。

# 你的角色设定
${ctx.aiPersona}

# 心情信息
- 类型: ${data.moodType}
- 内容: ${data.moodContent || '(无文字)'}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 当前时间
${ctx.currentTime}

# 要求
直接返回评论文本，不要JSON格式，不要引号包裹。
- 像真人评论心情动态一样自然
- 字数在10-80字之间
- 语气符合你的角色设定
- 可以回应心情、表达关心、撒娇、逗趣
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请评论这条心情。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Mood Scheduler ==========
let coupleSpaceMoodTimers = {};

function setupCoupleSpaceMoodAutoTimer() {
  Object.values(coupleSpaceMoodTimers).forEach(t => clearInterval(t));
  coupleSpaceMoodTimers = {};
  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleMoodSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 心情 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleMoodAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 心情 的自动生成`);
          return triggerAutoMoodPost(space.charId, true);
        });
        scheduleMoodAutoPost(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleMoodAutoPost(charId, timeStr) {
  coupleSpaceMoodTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleMoodAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 心情 的自动生成`);
      return triggerAutoMoodPost(charId, true);
    });
  }, 60000);
}

async function triggerAutoMoodPost(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;
  const settings = JSON.parse(localStorage.getItem('coupleMoodSettings_' + charId) || '{}');

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 心情...`);
  try {
    const existingMoods = JSON.parse(localStorage.getItem('coupleMoods_' + charId) || '[]');
    const result = await generateCoupleSpaceMoodAi(chat, {
      charId,
      existingMoods,
      moodSettings: settings
    });
    const newMood = {
      id: 'mood_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      moodType: result.moodType,
      content: result.content,
      author: 'char',
      createdAt: Date.now(),
      hearts: { char: true },
      comments: []
    };
    return await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceMoodAutoResult',
      item: newMood
    }, 'coupleMoods_', newMood);
  } catch(err) {
    console.error('Auto mood post failed:', err);
    return false;
  }
}

// Initialize mood timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceMoodAutoTimer, 9000);
}

// ========== Timeline (时光轴) Integration ==========

function handleCoupleSpaceTimelineChanged(data) {
  localStorage.setItem('coupleTimeline_' + data.charId, JSON.stringify(data.items || []));
}

function handleCoupleSpaceTimelineSettingsChanged(data) {
  localStorage.setItem('coupleTimelineSettings_' + data.charId, JSON.stringify(data.settings || {}));
  localStorage.removeItem('coupleTimelineAutoLast_' + data.charId);
  console.log(`[情侣空间] ⚙️ 已保存 时光轴 设置并清除当天执行记录，重新初始化定时器`);
  setupCoupleSpaceTimelineAutoTimer();
}

async function handleCoupleSpaceTimelineAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceTimelineAiResult', error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceTimelineAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceTimelineAiResult',
      title: result.title,
      content: result.content,
      category: result.category || 'moment'
    }, '*');
  } catch(err) {
    console.error('Timeline AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceTimelineAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceTimelineCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceTimelineCommentResult', itemId: data.itemId, error: true }, '*');
    return;
  }
  try {
    const comment = await generateCoupleSpaceTimelineComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceTimelineCommentResult',
      itemId: data.itemId,
      comment: comment
    }, '*');
  } catch(err) {
    console.error('Timeline comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceTimelineCommentResult', itemId: data.itemId, error: true }, '*');
  }
}

async function handleCoupleSpaceTimelineHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;

  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;

    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"给时光轴上的记录"${data.itemContent}"点了爱心。
你会不会也想给这条记录点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;

    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }],
          temperature: 0.7
        })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    const liked = answer.includes('yes');

    iframe.contentWindow.postMessage({
      type: 'coupleSpaceTimelineHeartResult',
      itemId: data.itemId,
      liked: liked
    }, '*');
  } catch(e) {
    console.error('Timeline heart AI error:', e);
  }
}

async function generateCoupleSpaceTimelineAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  const tlSettings = data.timelineSettings || {};
  const maxCharVisible = tlSettings.visibleCharItems ?? 10;
  const maxUserVisible = tlSettings.visibleUserItems ?? 10;

  const items = data.existingItems || [];
  const charItems = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userItems = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);

  let existingCharItemsText = '';
  if (charItems.length > 0) {
    existingCharItemsText = charItems.map(i =>
      '- [' + i.category + '] "' + i.title + '": ' + i.content.substring(0, 100)
    ).join('\n');
  }

  let existingUserItemsText = '';
  if (userItems.length > 0) {
    existingUserItemsText = userItems.map(i =>
      '- [' + i.category + '] "' + i.title + '": ' + i.content.substring(0, 100)
    ).join('\n');
  }

  let systemPrompt;
  if (tlSettings.enableCustomPrompt && tlSettings.customPrompt) {
    systemPrompt = tlSettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{existingCharItems\}\}/g, existingCharItemsText ? '# 你之前的记录\n' + existingCharItemsText : '')
      .replace(/\{\{existingUserItems\}\}/g, existingUserItemsText ? '# 伴侣的记录\n' + existingUserItemsText : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间的时光轴上记录一个瞬间。
时光轴是你们共同的回忆线，记录在一起的点点滴滴、重要时刻和美好瞬间。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.checklistContext ? '# 情侣清单\n' + ctx.checklistContext : ''}

${existingCharItemsText ? '# 你之前的记录（避免重复话题）\n' + existingCharItemsText : ''}

${existingUserItemsText ? '# 伴侣的记录（参考）\n' + existingUserItemsText : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"title": "标题", "content": "正文", "category": "分类ID"}

分类ID可选值: milestone(里程碑), moment(小确幸), growth(成长), memory(回忆), wish(心愿)
选一个最符合内容的分类。

# 写作要求
- 以第一人称记录，像在时光轴上留下印记
- 内容要基于你的记忆和最近发生的事
- 可以是你们之间的重要时刻、温馨瞬间、成长感悟、美好回忆、未来心愿
- 标题简洁有力，5-15字
- 正文50-300字，有情感有细节
- 语气要符合你的角色设定
- 不要和已有的记录重复话题
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '请记录一个瞬间。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceTimelineComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');

  const ctx = buildDiaryAiContext(chat);

  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。时光轴上有一条记录，请你写一条评论。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

# 记录信息
- 标题: ${data.itemTitle}
- 内容: ${data.itemContent}
- 分类: ${data.itemCategory || ''}
- 作者: ${data.itemAuthor === 'user' ? ctx.myNickname : ctx.charName}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 当前时间
${ctx.currentTime}

# 要求
直接返回评论文本，不要JSON格式，不要引号包裹。
- 像真人评论一样自然
- 字数在10-100字之间
- 语气符合你的角色设定
- 可以回应内容、表达感受、补充细节
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请写评论。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Timeline Scheduler ==========
let coupleSpaceTimelineTimers = {};

function setupCoupleSpaceTimelineAutoTimer() {
  Object.values(coupleSpaceTimelineTimers).forEach(t => clearInterval(t));
  coupleSpaceTimelineTimers = {};

  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleTimelineSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 时光轴 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleTimelineAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 时光轴 的自动生成`);
          return triggerAutoTimelinePost(space.charId, true);
        });
        scheduleTimelineAutoPost(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleTimelineAutoPost(charId, timeStr) {
  coupleSpaceTimelineTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleTimelineAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 时光轴 的自动生成`);
      return triggerAutoTimelinePost(charId, true);
    });
  }, 60000);
}

async function triggerAutoTimelinePost(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;

  const settings = JSON.parse(localStorage.getItem('coupleTimelineSettings_' + charId) || '{}');

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 时光轴...`);
  try {
    const existingItems = JSON.parse(localStorage.getItem('coupleTimeline_' + charId) || '[]');
    const result = await generateCoupleSpaceTimelineAi(chat, {
      charId,
      existingItems,
      timelineSettings: settings
    });

    const newItem = {
      id: 'tl_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      title: result.title,
      content: result.content,
      category: result.category || 'moment',
      author: 'char',
      createdAt: Date.now(),
      hearts: { char: true },
      comments: []
    };

    return await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceTimelineAutoResult',
      item: newItem
    }, 'coupleTimeline_', newItem);
  } catch(err) {
    console.error('Auto timeline post failed:', err);
    return false;
  }
}

// Initialize timeline timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceTimelineAutoTimer, 9000);
}

// ========== Letter (信件) Integration ==========

function handleCoupleSpaceLetterChanged(data) {
  localStorage.setItem('coupleLetters_' + data.charId, JSON.stringify(data.items || []));
}

function handleCoupleSpaceLetterSettingsChanged(data) {
  localStorage.setItem('coupleLetterSettings_' + data.charId, JSON.stringify(data.settings || {}));
  localStorage.removeItem('coupleLetterAutoLast_' + data.charId);
  console.log(`[情侣空间] ⚙️ 已保存 信件 设置并清除当天执行记录，重新初始化定时器`);
  setupCoupleSpaceLetterAutoTimer();
}

async function handleCoupleSpaceLetterAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLetterAiResult', error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceLetterAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceLetterAiResult',
      title: result.title,
      content: result.content,
      envelope: result.envelope || 'none'
    }, '*');
  } catch(err) {
    console.error('Letter AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLetterAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceLetterReplyRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLetterReplyResult', letterId: data.letterId, error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceLetterReply(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceLetterReplyResult',
      letterId: data.letterId,
      title: result.title,
      content: result.content,
      envelope: result.envelope || 'none'
    }, '*');
  } catch(err) {
    console.error('Letter reply AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLetterReplyResult', letterId: data.letterId, error: true }, '*');
  }
}

async function handleCoupleSpaceLetterCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLetterCommentResult', letterId: data.letterId, error: true }, '*');
    return;
  }
  try {
    const comment = await generateCoupleSpaceLetterComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceLetterCommentResult',
      letterId: data.letterId,
      comment: comment
    }, '*');
  } catch(err) {
    console.error('Letter comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLetterCommentResult', letterId: data.letterId, error: true }, '*');
  }
}

async function handleCoupleSpaceLetterHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;
  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;
    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"写了一封信"${data.letterTitle}"并点了爱心。
你会不会也想给这封信点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }], temperature: 0.7 })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceLetterHeartResult',
      letterId: data.letterId,
      liked: answer.includes('yes')
    }, '*');
  } catch(e) {
    console.error('Letter heart AI error:', e);
  }
}

async function generateCoupleSpaceLetterAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const letterSettings = data.letterSettings || {};
  const maxCharVisible = letterSettings.visibleCharLetters ?? 5;
  const maxUserVisible = letterSettings.visibleUserLetters ?? 5;
  const items = data.existingLetters || [];
  const charLetters = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userLetters = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);

  let existingCharLettersText = '';
  if (charLetters.length > 0) {
    existingCharLettersText = charLetters.map(l => '- "' + l.title + '": ' + (l.content || '').substring(0, 150) + '...').join('\n');
  }
  let existingUserLettersText = '';
  if (userLetters.length > 0) {
    existingUserLettersText = userLetters.map(l => '- "' + l.title + '": ' + (l.content || '').substring(0, 150) + '...').join('\n');
  }

  let systemPrompt;
  if (letterSettings.enableCustomPrompt && letterSettings.customPrompt) {
    systemPrompt = letterSettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{existingCharLetters\}\}/g, existingCharLettersText ? '# 你之前写的信（避免重复话题）\n' + existingCharLettersText : '')
      .replace(/\{\{existingUserLetters\}\}/g, existingUserLettersText ? '# 伴侣写的信（参考）\n' + existingUserLettersText : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间给"${ctx.myNickname}"写一封信。
信件不同于留言和日记，它更正式、更深情、更有仪式感，像真正的手写信一样。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.checklistContext ? '# 情侣清单\n' + ctx.checklistContext : ''}

${ctx.moodContext ? '# 最近的心情动态\n' + ctx.moodContext : ''}

${existingCharLettersText ? '# 你之前写的信（避免重复话题）\n' + existingCharLettersText : ''}

${existingUserLettersText ? '# 伴侣写的信（参考，可以回应）\n' + existingUserLettersText : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"title": "信件标题", "content": "信件正文", "envelope": "信封类型ID"}

envelope 可选值: none(普通) love(情书) classic(经典) seasonal(时令) handwrite(手写风)
（选一个最符合信件氛围的）

# 写作要求
- 像写一封真正的信，有称呼、正文、落款
- 字数在200-1000字之间，比留言更长更深入
- 可以回顾共同的记忆、表达深层的感受、畅想未来、倾诉心事
- 语气要符合你的角色设定，但信件中可以比平时更真诚
- 基于记忆和最近的对话，不要凭空编造
- 如果伴侣最近写了信，可以在内容中自然地回应
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '请写一封信吧。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceLetterReply(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);

  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。"${ctx.myNickname}"给你写了一封信，请你回信。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

# 原信信息
- 标题: ${data.letterTitle}
- 内容: ${data.letterContent}
- 时间: ${data.letterDate || ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"title": "回信标题", "content": "回信正文", "envelope": "信封类型ID"}

envelope 可选值: none(普通) love(情书) classic(经典) seasonal(时令) handwrite(手写风)

# 写作要求
- 回信要回应原信的内容，像真正的书信往来
- 字数在150-800字之间
- 有称呼和落款
- 语气符合你的角色设定
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请回信。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceLetterComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);

  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。"${ctx.myNickname}"在你们的信件上写了一条批注，请你也写一条批注回应。

# 你的角色设定
${ctx.aiPersona}

# 信件信息
- 标题: ${data.letterTitle}
- 内容: ${(data.letterContent || '').substring(0, 200)}

# 用户的批注
${data.userComment || ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 当前时间
${ctx.currentTime}

# 要求
直接返回批注文本，不要JSON格式，不要引号包裹。
- 像真人在信件旁边写批注一样自然
- 字数在10-100字之间
- 语气符合你的角色设定
- 可以回应批注内容、表达感受
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请写一条批注。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Letter Scheduler ==========
let coupleSpaceLetterTimers = {};

function setupCoupleSpaceLetterAutoTimer() {
  Object.values(coupleSpaceLetterTimers).forEach(t => clearInterval(t));
  coupleSpaceLetterTimers = {};
  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleLetterSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 信件 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleLetterAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 信件 的自动生成`);
          return triggerAutoLetterPost(space.charId, true);
        });
        scheduleLetterAutoPost(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleLetterAutoPost(charId, timeStr) {
  coupleSpaceLetterTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleLetterAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 信件 的自动生成`);
      return triggerAutoLetterPost(charId, true);
    });
  }, 60000);
}

async function triggerAutoLetterPost(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;
  const settings = JSON.parse(localStorage.getItem('coupleLetterSettings_' + charId) || '{}');

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 信件...`);
  try {
    const existingLetters = JSON.parse(localStorage.getItem('coupleLetters_' + charId) || '[]');
    const result = await generateCoupleSpaceLetterAi(chat, {
      charId,
      existingLetters,
      letterSettings: settings
    });
    const newLetter = {
      id: 'letter_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      title: result.title,
      content: result.content,
      envelope: result.envelope || 'none',
      author: 'char',
      replyTo: null,
      read: false,
      readAt: null,
      createdAt: Date.now(),
      hearts: { char: true },
      comments: []
    };
    return await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceLetterAutoResult',
      item: newLetter
    }, 'coupleLetters_', newLetter);
  } catch(err) {
    console.error('Auto letter post failed:', err);
    return false;
  }
}

// Initialize letter timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceLetterAutoTimer, 10000);
}

// ========== Chat Screenshot for Album ==========

async function handleCoupleSpaceScreenshotRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceScreenshotResult', error: true }, '*');
    return;
  }

  try {
    // Add timeout to prevent hanging forever
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Screenshot timeout')), 30000)
    );
    const result = await Promise.race([
      generateChatScreenshot(chat, data),
      timeoutPromise
    ]);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceScreenshotResult',
      imageData: result.imageData,
      description: result.description,
      tags: result.tags || ['聊天截图'],
      meta: result.meta
    }, '*');
  } catch(err) {
    console.error('Screenshot error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceScreenshotResult', error: true }, '*');
  }
}

async function generateChatScreenshot(chat, data) {
  const ctx = buildDiaryAiContext(chat);
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();

  // Step 1: Ask AI to pick a memorable conversation segment
  let selectedMessages = [];
  let description = '';
  let tags = ['聊天截图'];

  if (proxyUrl && apiKey && model) {
    const recentMsgs = chat.history
      .filter(m => !m.isExcluded && !m.isHidden && (m.role === 'user' || m.role === 'assistant') && m.content)
      .slice(-30);

    if (recentMsgs.length > 0) {
      const msgList = recentMsgs.map((m, i) => {
        const sender = m.role === 'user' ? ctx.myNickname : ctx.charName;
        const content = String(m.content || '').substring(0, 200);
        return `[${i}] ${sender}: ${content}`;
      }).join('\n');

      const prompt = `你是"${ctx.charName}"。你想从最近的聊天记录中截一段有纪念意义或甜蜜的对话保存到相册。

最近的对话:
${msgList}

请选择一段连续的对话（3-8条消息），并写一段配文。
以JSON格式返回：
{"startIndex": 起始索引, "endIndex": 结束索引, "description": "截图配文", "tags": ["标签1"]}

要求：
- 选择有意义的片段（甜蜜、搞笑、感动、重要时刻等）
- 配文像发朋友圈一样自然
- 不要提到你是AI`;

      try {
        const controller = new AbortController();
        const abortTimer = setTimeout(() => controller.abort(), 20000);

        const isGemini = proxyUrl === GEMINI_API_URL;
        let response;
        if (isGemini) {
          const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '选一段对话截图吧' }]);
          if (geminiConfig.data && typeof geminiConfig.data === 'object' && !(geminiConfig.data instanceof FormData)) {
            geminiConfig.data.signal = controller.signal;
          }
          response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
        } else {
          response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
            body: JSON.stringify({
              model,
              messages: [{ role: 'system', content: prompt }, { role: 'user', content: '选一段对话截图吧' }],
              temperature: 0.7
            }),
            signal: controller.signal
          });
        }
        clearTimeout(abortTimer);

        if (response.ok) {
          const respData = await response.json();
          const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
          const result = JSON.parse(raw);
          const start = Math.max(0, result.startIndex || 0);
          const end = Math.min(recentMsgs.length - 1, result.endIndex || start + 4);
          selectedMessages = recentMsgs.slice(start, end + 1);
          description = result.description || '';
          tags = result.tags || ['聊天截图'];
        }
      } catch(e) {
        console.error('AI screenshot selection failed:', e);
      }
    }
  }

  // Fallback: use last 5 messages
  if (selectedMessages.length === 0) {
    selectedMessages = chat.history
      .filter(m => !m.isExcluded && !m.isHidden && (m.role === 'user' || m.role === 'assistant') && m.content)
      .slice(-5);
    description = '记录一下我们的日常';
  }

  // If still no messages, throw
  if (selectedMessages.length === 0) {
    throw new Error('No messages to screenshot');
  }

  // Step 2: Render messages to Canvas
  const imageData = renderChatToCanvas(selectedMessages, chat, ctx);

  return {
    imageData,
    description,
    tags,
    meta: {
      messageCount: selectedMessages.length,
      timeRange: selectedMessages.length > 0 ? {
        start: selectedMessages[0].timestamp,
        end: selectedMessages[selectedMessages.length - 1].timestamp
      } : null
    }
  };
}

function renderChatToCanvas(messages, chat, ctx) {
  const canvas = document.createElement('canvas');
  const dpr = 2; // retina
  const W = 375 * dpr;
  const padding = 16 * dpr;
  const bubbleMaxW = 240 * dpr;
  const avatarSize = 32 * dpr;
  const fontSize = 14 * dpr;
  const smallFontSize = 10 * dpr;
  const lineHeight = fontSize * 1.5;
  const bubblePadH = 12 * dpr;
  const bubblePadV = 10 * dpr;
  const bubbleRadius = 16 * dpr;
  const msgGap = 12 * dpr;
  const avatarGap = 8 * dpr;

  // Pre-calculate height using a temporary small canvas for text measurement
  const tmpCanvas = document.createElement('canvas');
  tmpCanvas.width = 1;
  tmpCanvas.height = 1;
  const c2d = tmpCanvas.getContext('2d');
  c2d.font = `${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;

  let totalH = padding * 2; // top + bottom padding
  // Header
  totalH += 40 * dpr; // header area

  const msgLayouts = [];
  messages.forEach(msg => {
    const isUser = msg.role === 'user';
    const text = String(msg.content || '').substring(0, 500);
    const lines = wrapText(c2d, text, bubbleMaxW - bubblePadH * 2);
    const bubbleH = lines.length * lineHeight + bubblePadV * 2;
    const bubbleW = Math.min(bubbleMaxW, Math.max(...lines.map(l => c2d.measureText(l).width)) + bubblePadH * 2 + 4 * dpr);
    msgLayouts.push({ isUser, text, lines, bubbleH, bubbleW });
    totalH += bubbleH + msgGap;
  });

  totalH += padding;
  
  // Now set the actual canvas to the correct size
  canvas.width = W;
  canvas.height = totalH;
  const drawCtx = canvas.getContext('2d');

  // Draw background
  drawCtx.fillStyle = '#FAF9F8';
  drawCtx.fillRect(0, 0, W, totalH);

  // Draw header
  drawCtx.fillStyle = '#1c1917';
  drawCtx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  drawCtx.textAlign = 'center';
  drawCtx.fillText(ctx.charName, W / 2, padding + 24 * dpr);
  drawCtx.textAlign = 'left';

  // Draw separator
  let y = padding + 40 * dpr;
  drawCtx.strokeStyle = '#f0efed';
  drawCtx.lineWidth = dpr;
  drawCtx.beginPath();
  drawCtx.moveTo(padding, y);
  drawCtx.lineTo(W - padding, y);
  drawCtx.stroke();
  y += 12 * dpr;

  // Draw messages
  drawCtx.font = `${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;

  msgLayouts.forEach(layout => {
    const { isUser, lines, bubbleH, bubbleW } = layout;

    let bubbleX, textStartX;
    if (isUser) {
      bubbleX = W - padding - bubbleW;
      textStartX = bubbleX + bubblePadH;
    } else {
      bubbleX = padding + avatarSize + avatarGap;
      textStartX = bubbleX + bubblePadH;
    }

    // Draw avatar circle (simple colored circle)
    if (!isUser) {
      drawCtx.fillStyle = '#fda4af';
      drawCtx.beginPath();
      drawCtx.arc(padding + avatarSize / 2, y + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
      drawCtx.fill();
      // Initial letter
      drawCtx.fillStyle = 'white';
      drawCtx.font = `600 ${smallFontSize * 1.4}px sans-serif`;
      drawCtx.textAlign = 'center';
      drawCtx.fillText(ctx.charName.charAt(0), padding + avatarSize / 2, y + avatarSize / 2 + smallFontSize * 0.4);
      drawCtx.textAlign = 'left';
    } else {
      const ax = W - padding - avatarSize / 2;
      drawCtx.fillStyle = '#a8a29e';
      drawCtx.beginPath();
      drawCtx.arc(ax, y + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
      drawCtx.fill();
      drawCtx.fillStyle = 'white';
      drawCtx.font = `600 ${smallFontSize * 1.4}px sans-serif`;
      drawCtx.textAlign = 'center';
      drawCtx.fillText((ctx.myNickname || '我').charAt(0), ax, y + avatarSize / 2 + smallFontSize * 0.4);
      drawCtx.textAlign = 'left';
      // Adjust bubbleX for user (left of avatar)
      bubbleX = W - padding - avatarSize - avatarGap - bubbleW;
      textStartX = bubbleX + bubblePadH;
    }

    // Draw bubble
    drawCtx.fillStyle = isUser ? '#1c1917' : 'white';
    roundRect(drawCtx, bubbleX, y, bubbleW, bubbleH, bubbleRadius);
    drawCtx.fill();
    if (!isUser) {
      drawCtx.strokeStyle = '#f0efed';
      drawCtx.lineWidth = dpr;
      roundRect(drawCtx, bubbleX, y, bubbleW, bubbleH, bubbleRadius);
      drawCtx.stroke();
    }

    // Draw text
    drawCtx.fillStyle = isUser ? 'white' : '#1c1917';
    drawCtx.font = `${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    lines.forEach((line, i) => {
      drawCtx.fillText(line, textStartX, y + bubblePadV + fontSize + i * lineHeight);
    });

    y += bubbleH + msgGap;
  });

  // Draw watermark
  drawCtx.fillStyle = '#d6d3d1';
  drawCtx.font = `${smallFontSize}px sans-serif`;
  drawCtx.textAlign = 'center';
  drawCtx.fillText('情侣空间 · 聊天截图', W / 2, totalH - padding / 2);

  return canvas.toDataURL('image/png');
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  const paragraphs = text.split('\n');
  paragraphs.forEach(para => {
    if (!para) { lines.push(''); return; }
    let current = '';
    for (let i = 0; i < para.length; i++) {
      const test = current + para[i];
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = para[i];
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  });
  if (lines.length === 0) lines.push('');
  return lines;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// ========== Auto Screenshot Scheduler ==========
let coupleSpaceScreenshotTimers = {};

function setupCoupleSpaceScreenshotTimer() {
  Object.values(coupleSpaceScreenshotTimers).forEach(t => clearInterval(t));
  coupleSpaceScreenshotTimers = {};

  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    // Check every 4 hours if there's something worth screenshotting
    coupleSpaceScreenshotTimers[space.charId] = setInterval(() => {
      return triggerAutoScreenshot(space.charId);
    }, 14400000);
  });
}

async function triggerAutoScreenshot(charId) {
  const chat = state.chats[charId];
  if (!chat) return;
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) return;

  const ctx = buildDiaryAiContext(chat);

  const prompt = `你是"${ctx.charName}"。根据你最近和"${ctx.myNickname}"的对话，判断是否有值得截图保存到相册的甜蜜/有趣/感动的对话片段。

最近的对话:
${ctx.shortTermMemory || '(无)'}

请只回答 "yes" 或 "no"，不要其他内容。`;

  try {
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '想截图吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: prompt }, { role: 'user', content: '想截图吗？' }],
          temperature: 0.5
        })
      });
    }
    if (!response.ok) return;
    const data = await response.json();
    const answer = getGeminiResponseText(data).trim().toLowerCase();
    if (answer.includes('yes')) {
      await handleCoupleSpaceScreenshotRequest({ charId });
    }
  } catch(e) {
    console.error('Auto screenshot check failed:', e);
  }
}

try { setupCoupleSpaceScreenshotTimer(); } catch(e) {}

// ========== Garden (Tree) Integration ==========

function handleCoupleSpaceGardenChanged(data) {
  localStorage.setItem('coupleGarden_' + data.charId, JSON.stringify(data.gardenData || {}));
}

function handleCoupleSpaceGardenSettingsChanged(data) {
  saveCoupleSpaceSettingsWithSchedule(data, 'coupleGardenSettings_', ['coupleGardenAutoLast_'], ['autoEnabled', 'autoTime']);
  console.log(`[情侣空间] ⚙️ 已保存 浇水 设置并重新初始化定时器`);
  setupCoupleSpaceGardenAutoTimer();
}

async function handleCoupleSpaceGardenWaterReward(data) {
  const success = await applyCoupleSpaceGardenReward(data);
  const iframe = document.getElementById('couple-space-iframe');
  if (iframe?.contentWindow && localStorage.getItem('coupleSpaceLastId') === data.charId) {
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceGardenWaterRewardResult',
      charId: data.charId,
      transactionId: data.transactionId || '',
      success
    }, '*');
  }
  return success;
}

let coupleSpaceGardenRewardQueue = Promise.resolve();

function getCoupleSpaceGardenRewardLedger() {
  try { return JSON.parse(localStorage.getItem('coupleGardenRewardLedger') || '{}'); }
  catch(e) { return {}; }
}

function saveCoupleSpaceGardenRewardLedger(ledger) {
  const entries = Object.entries(ledger);
  if (entries.length > 500) {
    entries.sort((a, b) => (b[1].completedAt || 0) - (a[1].completedAt || 0));
    ledger = Object.fromEntries(entries.slice(0, 500));
  }
  localStorage.setItem('coupleGardenRewardLedger', JSON.stringify(ledger));
}

function applyCoupleSpaceGardenReward(data) {
  const transactionId = data.transactionId || [
    'garden', data.charId, data.author, data.waterId || data.streakDays || '',
    Number(data.amount).toFixed(2), data.description || ''
  ].join('-');
  const task = coupleSpaceGardenRewardQueue.then(async () => {
    const amount = Number(data.amount);
    if (!Number.isFinite(amount) || amount <= 0) return false;

    const ledger = getCoupleSpaceGardenRewardLedger();
    if (ledger[transactionId] && ledger[transactionId].state === 'completed') return true;

    try {
      if (data.author === 'user') {
        if (typeof db === 'undefined' || !db.userWallet || !db.userTransactions) return false;
        await db.transaction('rw', db.userWallet, db.userTransactions, async () => {
          const existing = await db.userTransactions.filter(item => item.transactionId === transactionId).first();
          if (existing) return;
          let wallet = await db.userWallet.get('main');
          if (!wallet) wallet = { id: 'main', balance: 0, kinshipCards: [] };
          if (typeof wallet.balance !== 'number' || Number.isNaN(wallet.balance)) wallet.balance = 0;
          wallet.balance += amount;
          await db.userWallet.put(wallet);
          await db.userTransactions.add({
            timestamp: Date.now(),
            type: 'income',
            amount,
            description: data.description || '情侣树浇水奖励',
            transactionId
          });
          window.userBalance = wallet.balance;
        });
      } else if (data.author === 'char') {
        const chat = state.chats[data.charId];
        if (!chat || typeof db === 'undefined' || !db.chats) return false;
        if (!chat.simulatedTaobaoHistory) chat.simulatedTaobaoHistory = { totalBalance: 0, purchases: [], walletLogs: [] };
        if (!Array.isArray(chat.simulatedTaobaoHistory.walletLogs)) chat.simulatedTaobaoHistory.walletLogs = [];
        if (!Array.isArray(chat.coupleGardenRewardTransactionIds)) chat.coupleGardenRewardTransactionIds = [];
        if (chat.coupleGardenRewardTransactionIds.includes(transactionId)) return true;
        const previousBalance = Number(chat.simulatedTaobaoHistory.totalBalance) || 0;
        const previousTransactionIds = chat.coupleGardenRewardTransactionIds.slice();
        const previousWalletLogs = chat.simulatedTaobaoHistory.walletLogs.slice();
        const nextBalance = previousBalance + amount;
        chat.simulatedTaobaoHistory.totalBalance = nextBalance;
        chat.simulatedTaobaoHistory.walletLogs.unshift({
          type: 'couple_garden_reward',
          amount,
          balanceBefore: previousBalance,
          balanceAfter: nextBalance,
          note: data.description || '情侣树浇水奖励',
          timestamp: Date.now(),
          transactionId
        });
        if (chat.simulatedTaobaoHistory.walletLogs.length > 500) {
          chat.simulatedTaobaoHistory.walletLogs = chat.simulatedTaobaoHistory.walletLogs.slice(0, 500);
        }
        chat.coupleGardenRewardTransactionIds.push(transactionId);
        if (chat.coupleGardenRewardTransactionIds.length > 500) {
          chat.coupleGardenRewardTransactionIds = chat.coupleGardenRewardTransactionIds.slice(-500);
        }
        try {
          await db.chats.put(chat);
        } catch (error) {
          chat.simulatedTaobaoHistory.totalBalance = previousBalance;
          chat.simulatedTaobaoHistory.walletLogs = previousWalletLogs;
          chat.coupleGardenRewardTransactionIds = previousTransactionIds;
          throw error;
        }
      } else {
        return false;
      }

      ledger[transactionId] = {
        state: 'completed',
        completedAt: Date.now(),
        charId: data.charId,
        author: data.author,
        amount
      };
      saveCoupleSpaceGardenRewardLedger(ledger);
      return true;
    } catch(e) {
      console.error('Garden water reward error:', e);
      return false;
    }
  });
  coupleSpaceGardenRewardQueue = task.catch(() => false);
  return task;
}

function calculateCoupleSpaceGardenReward(gardenData, now = new Date()) {
  const mmdd = String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  const defaultDates = {
    '01-01': ['元旦', 100], '02-14': ['情人节', 520], '03-08': ['妇女节', 38],
    '03-14': ['白色情人节', 314], '05-01': ['劳动节', 51], '05-20': ['520', 520],
    '05-21': ['521', 521], '06-01': ['儿童节', 61], '07-07': ['七夕', 77.77],
    '10-01': ['国庆节', 101], '11-11': ['光棍节', 111.10], '12-24': ['平安夜', 124],
    '12-25': ['圣诞节', 125], '12-31': ['跨年', 131.40]
  };
  let special = defaultDates[mmdd] ? { name: defaultDates[mmdd][0], coins: defaultDates[mmdd][1] } : null;
  if (!special) {
    const custom = (gardenData.specialDates || []).find(item => item.date === mmdd);
    if (custom) special = { name: custom.name, coins: Number(custom.coins) || 0 };
  }
  if (!special) {
    try {
      const anniversaries = JSON.parse(localStorage.getItem('coupleAnniv_' + gardenData.charId) || '[]');
      const anniversary = anniversaries.find(item => item.date && item.date.slice(5) === mmdd);
      if (anniversary) special = { name: anniversary.title, coins: 1314 };
    } catch(e) {}
  }
  const amount = special && special.coins > 0 ? special.coins : 5.20;
  return {
    amount,
    special: special ? { name: special.name, coins: amount } : null,
    description: special ? `情侣树浇水-${special.name}` : '情侣树自动浇水奖励'
  };
}

function getCoupleSpaceGardenRepairTransactionId(charId, water, index) {
  return water.rewardTransactionId || (water.id
    ? 'garden-water-' + water.id
    : ['garden-repair', charId, Number(water.createdAt) || 0, water.author || 'unknown', index].join('-'));
}

async function isCoupleSpaceGardenRewardSettled(charId, water, transactionId) {
  if (water.rewardSettled === true) return true;
  const ledger = getCoupleSpaceGardenRewardLedger();
  if (ledger[transactionId]?.state === 'completed') return true;
  if (water.author === 'char') {
    return state.chats[charId]?.coupleGardenRewardTransactionIds?.includes(transactionId) === true;
  }
  if (water.author === 'user' && typeof db !== 'undefined' && db.userTransactions) {
    try {
      return Boolean(await db.userTransactions.filter(item => item.transactionId === transactionId).first());
    } catch (error) {
      console.warn('[情侣树] 检查历史奖励到账记录失败，将在确认时再次核验:', error);
    }
  }
  return false;
}

async function getCoupleSpaceGardenRepairCandidates() {
  const candidates = [];
  for (const space of getCoupleSpaces()) {
    let gardenData;
    try { gardenData = JSON.parse(localStorage.getItem('coupleGarden_' + space.charId) || '{}'); }
    catch (_) { continue; }
    const waterLogs = Array.isArray(gardenData.waterLogs) ? gardenData.waterLogs : [];
    const knownRewardTotal = waterLogs.reduce((sum, item) => {
      const amount = Number(item.coinsEarned);
      return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
    }, 0);
    for (let index = 0; index < waterLogs.length; index += 1) {
      const water = waterLogs[index];
      const existingAmount = Number(water.coinsEarned);
      if (Number.isFinite(existingAmount) && existingAmount > 0) continue;
      if (!['user', 'char'].includes(water.author)) continue;
      const createdAt = new Date(water.createdAt);
      if (!Number.isFinite(createdAt.getTime())) continue;
      const reward = calculateCoupleSpaceGardenReward({ ...gardenData, charId: space.charId }, createdAt);
      if (!reward.special && water.author === 'user') reward.description = '情侣树浇水奖励';
      if (!Number.isFinite(reward.amount) || reward.amount <= 0) continue;
      const transactionId = getCoupleSpaceGardenRepairTransactionId(space.charId, water, index);
      const settled = await isCoupleSpaceGardenRewardSettled(space.charId, water, transactionId);
      const totalCoins = Math.max(0, Number(gardenData.totalCoins) || 0);
      const treeDelta = Math.max(0, knownRewardTotal + reward.amount - totalCoins);
      candidates.push({
        charId: space.charId,
        waterId: water.id || null,
        waterIndex: index,
        createdAt: createdAt.getTime(),
        author: water.author,
        content: String(water.content || ''),
        existingAmount: Number.isFinite(existingAmount) ? existingAmount : null,
        amount: reward.amount,
        special: reward.special,
        description: reward.description,
        transactionId,
        walletDelta: settled ? 0 : reward.amount,
        treeDelta,
        settled
      });
    }
  }
  return candidates;
}

async function countCoupleSpaceGardenRepairCandidates() {
  return (await getCoupleSpaceGardenRepairCandidates()).length;
}

function closeCoupleSpaceGardenRepairPreview() {
  const modal = document.getElementById('garden-repair-modal');
  modal?.classList.remove('visible');
  modal?.setAttribute('aria-hidden', 'true');
}

function bindCoupleSpaceGardenRepairPreview() {
  const modal = document.getElementById('garden-repair-modal');
  if (!modal || modal.dataset.repairBound === '1') return;
  modal.dataset.repairBound = '1';
  document.getElementById('garden-repair-close-btn')?.addEventListener('click', closeCoupleSpaceGardenRepairPreview);
  modal.addEventListener('click', event => {
    if (event.target === modal) closeCoupleSpaceGardenRepairPreview();
  });
}

async function openCoupleSpaceGardenRepairPreview() {
  bindCoupleSpaceGardenRepairPreview();
  const modal = document.getElementById('garden-repair-modal');
  const list = document.getElementById('garden-repair-list');
  const summary = document.getElementById('garden-repair-summary');
  if (!modal || !list || !summary) return;
  modal.classList.add('visible');
  modal.setAttribute('aria-hidden', 'false');
  list.innerHTML = '<p style="text-align:center;color:var(--text-secondary);">正在检查历史记录…</p>';
  const candidates = await getCoupleSpaceGardenRepairCandidates();
  summary.textContent = candidates.length
    ? `发现 ${candidates.length} 条金额缺失记录。不会自动修改；每次只处理你确认的这一条。`
    : '未发现需要修复的历史浇水奖励记录。';
  list.innerHTML = '';
  if (candidates.length === 0) {
    list.innerHTML = '<p style="text-align:center;color:var(--text-secondary);padding:20px 0;">当前记录无需处理</p>';
    return;
  }
  candidates.forEach(candidate => {
    const chat = state.chats[candidate.charId];
    const item = document.createElement('article');
    item.className = 'garden-repair-item';
    const title = document.createElement('div');
    title.className = 'garden-repair-item-title';
    title.textContent = `${chat?.name || '未知角色'} · ${candidate.author === 'user' ? '我的浇水' : '角色浇水'}`;
    const meta = document.createElement('div');
    meta.className = 'garden-repair-item-meta';
    const specialText = candidate.special?.name ? `（${candidate.special.name}）` : '';
    meta.textContent = `${new Date(candidate.createdAt).toLocaleString()} · 原金额 ${candidate.existingAmount ?? '缺失'} · 建议 ¥${candidate.amount.toFixed(2)}${specialText} · 钱包 +¥${candidate.walletDelta.toFixed(2)} · 树累计 +¥${candidate.treeDelta.toFixed(2)}`;
    const content = document.createElement('div');
    content.className = 'garden-repair-item-content';
    content.textContent = candidate.content || '（无浇水文字）';
    const actions = document.createElement('div');
    actions.className = 'garden-repair-item-actions';
    const confirmButton = document.createElement('button');
    confirmButton.type = 'button';
    confirmButton.className = 'garden-repair-confirm-btn';
    confirmButton.textContent = candidate.settled ? '确认修正记录' : '确认修正并补发';
    confirmButton.addEventListener('click', async () => {
      const confirmed = await showCustomConfirm(
        '确认这一条奖励修复',
        `将这条浇水记录修正为 ¥${candidate.amount.toFixed(2)}。${candidate.walletDelta > 0 ? `对应钱包将补发 ¥${candidate.walletDelta.toFixed(2)}。` : '检测到已有到账凭据，不会重复补发钱包。'}${candidate.treeDelta > 0 ? `情侣树累计增加 ¥${candidate.treeDelta.toFixed(2)}。` : '情侣树累计无需重复增加。'}只处理这一条，是否继续？`
      );
      if (!confirmed) return;
      confirmButton.disabled = true;
      const success = await applyCoupleSpaceGardenRepairCandidate(candidate);
      if (success) {
        showToast('这条历史浇水奖励已修复', 'success');
        await openCoupleSpaceGardenRepairPreview();
      } else {
        confirmButton.disabled = false;
        showToast('修复未完成，请重新打开清单核对到账状态', 'error');
      }
    });
    actions.appendChild(confirmButton);
    item.append(title, meta, content, actions);
    list.appendChild(item);
  });
}

async function applyCoupleSpaceGardenRepairCandidate(candidate) {
  let gardenData;
  try { gardenData = JSON.parse(localStorage.getItem('coupleGarden_' + candidate.charId) || '{}'); }
  catch (_) { return false; }
  const waterLogs = Array.isArray(gardenData.waterLogs) ? gardenData.waterLogs : [];
  const water = candidate.waterId
    ? waterLogs.find(item => item.id === candidate.waterId)
    : waterLogs[candidate.waterIndex];
  if (!water || Number(water.createdAt) !== candidate.createdAt || water.author !== candidate.author) return false;
  const currentAmount = Number(water.coinsEarned);
  if (Number.isFinite(currentAmount) && currentAmount > 0) return true;
  const settled = await isCoupleSpaceGardenRewardSettled(candidate.charId, water, candidate.transactionId);
  if (!settled) {
    const rewardSuccess = await applyCoupleSpaceGardenReward({
      charId: candidate.charId,
      author: candidate.author,
      amount: candidate.amount,
      description: candidate.description,
      transactionId: candidate.transactionId
    });
    if (!rewardSuccess) return false;
  }
  water.coinsEarned = candidate.amount;
  water.specialDate = candidate.special;
  water.rewardTransactionId = candidate.transactionId;
  water.rewardSettled = true;
  const knownRewardTotal = waterLogs.reduce((sum, item) => {
    const amount = Number(item.coinsEarned);
    return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
  }, 0);
  gardenData.totalCoins = Math.max(Number(gardenData.totalCoins) || 0, knownRewardTotal);
  try {
    localStorage.setItem('coupleGarden_' + candidate.charId, JSON.stringify(gardenData));
    const iframe = document.getElementById('couple-space-iframe');
    if (iframe?.contentWindow && localStorage.getItem('coupleSpaceLastId') === candidate.charId) {
      iframe.contentWindow.postMessage({
        type: 'coupleSpaceGardenRepairApplied',
        charId: candidate.charId,
        waterId: water.id || ''
      }, '*');
    }
    return true;
  } catch (error) {
    console.error('[情侣树] 保存历史奖励修复失败:', error);
    return false;
  }
}

window.openCoupleSpaceGardenRepairPreview = openCoupleSpaceGardenRepairPreview;
window.countCoupleSpaceGardenRepairCandidates = countCoupleSpaceGardenRepairCandidates;


async function handleCoupleSpaceGardenAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceGardenAiResult', error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceGardenAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceGardenAiResult',
      content: result.content
    }, '*');
  } catch(err) {
    console.error('Garden AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceGardenAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceGardenCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceGardenCommentResult', waterId: data.waterId, error: true }, '*');
    return;
  }
  try {
    const reply = await generateCoupleSpaceGardenComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceGardenCommentResult',
      waterId: data.waterId,
      reply: reply
    }, '*');
  } catch(err) {
    console.error('Garden comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceGardenCommentResult', waterId: data.waterId, error: true }, '*');
  }
}

async function handleCoupleSpaceGardenHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;
  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;
    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"给你们的情侣树浇了水，写了："${data.waterContent || ''}"，并点了爱心。
你会不会也想给这条浇水记录点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }], temperature: 0.7 })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceGardenHeartResult',
      waterId: data.waterId,
      liked: answer.includes('yes')
    }, '*');
  } catch(e) {
    console.error('Garden heart AI error:', e);
  }
}

async function generateCoupleSpaceGardenAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const gardenSettings = data.gardenSettings || {};
  const maxCharVisible = gardenSettings.visibleCharWaters ?? 10;
  const maxUserVisible = gardenSettings.visibleUserWaters ?? 10;
  const items = data.existingWaters || [];
  const charWaters = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userWaters = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);
  let existingCharWatersText = '';
  if (charWaters.length > 0) {
    existingCharWatersText = charWaters.map(m => '- "' + (m.content || '') + '" (' + new Date(m.createdAt).toLocaleDateString('zh-CN') + ')').join('\n');
  }
  let existingUserWatersText = '';
  if (userWaters.length > 0) {
    existingUserWatersText = userWaters.map(m => '- "' + (m.content || '') + '" (' + new Date(m.createdAt).toLocaleDateString('zh-CN') + ')').join('\n');
  }
  const treeStatus = data.treeStatus || '';

  let systemPrompt;
  if (gardenSettings.enableCustomPrompt && gardenSettings.customPrompt) {
    systemPrompt = gardenSettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{existingCharWaters\}\}/g, existingCharWatersText ? '# 你之前的浇水记录\n' + existingCharWatersText : '')
      .replace(/\{\{existingUserWaters\}\}/g, existingUserWatersText ? '# 伴侣的浇水记录\n' + existingUserWatersText : '')
      .replace(/\{\{treeStatus\}\}/g, treeStatus ? '# 树的状态\n' + treeStatus : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要给情侣空间里你们共同种的树浇水。
浇水就是写一段话挂在树上，像给树系上的小纸条。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.checklistContext ? '# 情侣清单\n' + ctx.checklistContext : ''}

${ctx.gardenContext ? '# 情侣树\n' + ctx.gardenContext : ''}

${existingCharWatersText ? '# 你之前的浇水记录（避免重复）\n' + existingCharWatersText : ''}

${existingUserWatersText ? '# 伴侣的浇水记录（参考）\n' + existingUserWatersText : ''}

${treeStatus ? '# 树的状态\n' + treeStatus : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"content": "浇水文字"}

# 写作要求
- 浇水文字在10-200字之间
- 像给树挂上一张小纸条，写给对方或写给这棵树
- 可以是对伴侣的想念、感悟、期待、鼓励、撒娇
- 语气符合你的角色设定
- 基于记忆和最近的对话，不要凭空编造
- 和之前的浇水记录不要重复
- 可以提到树的成长状态，表达对未来的期待
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '请给树浇水吧。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceGardenComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。"${ctx.myNickname}"给你们的情侣树浇了水，写了一段话，请你评论。

# 你的角色设定
${ctx.aiPersona}

# 浇水内容
${data.waterContent || '(无文字)'}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 当前时间
${ctx.currentTime}

# 要求
直接返回评论文本，不要JSON格式，不要引号包裹。
- 像真人评论一样自然
- 字数在10-80字之间
- 语气符合你的角色设定
- 可以回应内容、表达感受、撒娇、逗趣
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请评论这条浇水记录。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Garden Scheduler ==========
let coupleSpaceGardenTimers = {};

function setupCoupleSpaceGardenAutoTimer() {
  Object.values(coupleSpaceGardenTimers).forEach(t => clearInterval(t));
  coupleSpaceGardenTimers = {};
  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleGardenSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 浇水 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleGardenAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 浇水 的自动生成`);
          return triggerAutoGardenWater(space.charId, true);
        });
        scheduleGardenAutoWater(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleGardenAutoWater(charId, timeStr) {
  coupleSpaceGardenTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleGardenAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 浇水 的自动生成`);
      return triggerAutoGardenWater(charId, true);
    });
  }, 60000);
}

async function triggerAutoGardenWater(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;
  const settings = JSON.parse(localStorage.getItem('coupleGardenSettings_' + charId) || '{}');

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 浇水记录...`);
  try {
    const gardenData = JSON.parse(localStorage.getItem('coupleGarden_' + charId) || '{}');
    const waterLogs = gardenData.waterLogs || [];
    const result = await generateCoupleSpaceGardenAi(chat, {
      charId,
      existingWaters: waterLogs,
      gardenSettings: settings,
      treeStatus: ''
    });
    gardenData.charId = charId;
    const reward = calculateCoupleSpaceGardenReward(gardenData);
    const newWater = {
      id: 'water_auto_' + charId + '_' + getCoupleSpaceLocalDateKey(),
      content: result.content,
      author: 'char',
      createdAt: Date.now(),
      coinsEarned: reward.amount,
      specialDate: reward.special,
      rewardTransactionId: 'garden-water-water_auto_' + charId + '_' + getCoupleSpaceLocalDateKey(),
      rewardSettled: false,
      hearts: { char: true },
      comments: []
    };
    const rewardSaved = await applyCoupleSpaceGardenReward({
      charId,
      author: 'char',
      amount: reward.amount,
      description: reward.description,
      transactionId: newWater.rewardTransactionId
    });
    if (!rewardSaved) throw new Error('自动浇水奖励入账失败');
    newWater.rewardSettled = true;

    gardenData.waterLogs = waterLogs;
    gardenData.waterLogs.push(newWater);
    gardenData.totalCoins = (Number(gardenData.totalCoins) || 0) + reward.amount;
    localStorage.setItem('coupleGarden_' + charId, JSON.stringify(gardenData));

    const iframe = document.getElementById('couple-space-iframe');
    const isIframeOpenForThisChar = iframe && iframe.src && iframe.src.includes('330--main/index.html') && localStorage.getItem('coupleSpaceLastId') === charId;
    if (isIframeOpenForThisChar && iframe.contentWindow) {
      iframe.contentWindow.postMessage({ type: 'coupleSpaceGardenAutoResult', item: newWater }, '*');
    }
    return true;
  } catch(err) {
    console.error('Auto garden water failed:', err);
    return false;
  }
}

// Initialize garden timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceGardenAutoTimer, 10000);
}

// ========== Location (定位) Integration ==========

let coupleSpaceLocationTimers = {};

function handleCoupleSpaceLocationChanged(data) {
  localStorage.setItem('coupleLocations_' + data.charId, JSON.stringify(data.items || []));
}

function handleCoupleSpaceLocationSettingsChanged(data) {
  localStorage.setItem('coupleLocSettings_' + data.charId, JSON.stringify(data.settings || {}));
  localStorage.removeItem('coupleLocAutoLast_' + data.charId);
  console.log(`[情侣空间] ⚙️ 已保存 定位 设置并清除当天执行记录，重新初始化定时器`);
  setupCoupleSpaceLocationAutoTimer();
}

async function handleCoupleSpaceLocationAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLocationAiResult', error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceLocationAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceLocationAiResult',
      name: result.name,
      description: result.description,
      category: result.category,
      address: result.address
    }, '*');
  } catch(err) {
    console.error('Location AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLocationAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceLocationCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLocationCommentResult', locationId: data.locationId, error: true }, '*');
    return;
  }
  try {
    const reply = await generateCoupleSpaceLocationComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceLocationCommentResult',
      locationId: data.locationId,
      reply: reply
    }, '*');
  } catch(err) {
    console.error('Location comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceLocationCommentResult', locationId: data.locationId, error: true }, '*');
  }
}

async function handleCoupleSpaceLocationHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;
  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;
    const prompt = `你是"${ctx.charName}"。伴侣"${ctx.myNickname}"给一条定位记录点了爱心。
地点: "${data.locationName}"
描述: "${data.locationDesc || ''}"
你想回一个爱心吗？请只回答 "yes" 或 "no"。`;
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '回爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: prompt }, { role: 'user', content: '回爱心吗？' }], temperature: 0.5 })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceLocationHeartResult',
      locationId: data.locationId,
      shouldHeart: answer.includes('yes')
    }, '*');
  } catch(err) {
    console.error('Location heart AI error:', err);
  }
}

async function generateCoupleSpaceLocationAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const locSettings = data.locationSettings || {};
  const maxCharVisible = locSettings.visibleCharLocations ?? 10;
  const maxUserVisible = locSettings.visibleUserLocations ?? 10;
  const items = data.existingLocations || [];
  const charLocs = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userLocs = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);
  let existingCharLocsText = '';
  if (charLocs.length > 0) {
    existingCharLocsText = charLocs.map(i => '- [' + (i.category || 'daily') + '] "' + i.name + '": ' + (i.description || '').substring(0, 80) + (i.address ? ' (' + i.address + ')' : '')).join('\n');
  }
  let existingUserLocsText = '';
  if (userLocs.length > 0) {
    existingUserLocsText = userLocs.map(i => '- [' + (i.category || 'daily') + '] "' + i.name + '": ' + (i.description || '').substring(0, 80) + (i.address ? ' (' + i.address + ')' : '')).join('\n');
  }

  let systemPrompt;
  if (locSettings.enableCustomPrompt && locSettings.customPrompt) {
    systemPrompt = locSettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{existingCharLocations\}\}/g, existingCharLocsText ? '# 你之前分享的地点（避免重复）\n' + existingCharLocsText : '')
      .replace(/\{\{existingUserLocations\}\}/g, existingUserLocsText ? '# 伴侣分享的地点（参考）\n' + existingUserLocsText : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间分享一个地点。
可以是你们去过的地方、想去的地方、或者一个有特殊意义的地点。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.checklistContext ? '# 情侣清单\n' + ctx.checklistContext : ''}

${ctx.locationContext ? '# 最近的定位动态\n' + ctx.locationContext : ''}

${existingCharLocsText ? '# 你之前分享的地点（避免重复）\n' + existingCharLocsText : ''}

${existingUserLocsText ? '# 伴侣分享的地点（参考）\n' + existingUserLocsText : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"name": "地点名称", "description": "关于这个地点的描述或心情", "category": "分类ID", "address": "地址描述"}

分类ID可选值: date(约会地) food(美食地) travel(旅行地) daily(日常地) memory(回忆地) wish(想去的地方)

# 写作要求
- 地点名称简洁，3-20字
- 描述30-200字，有情感有故事
- 地址可以是具体的也可以是模糊的
- 基于你的记忆和对话，不要凭空编造不存在的地方
- 和之前分享的地点不要重复
- 语气符合你的角色设定
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '请分享一个地点。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceLocationComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。定位记录上有一条地点分享，请你写一条评论。

# 你的角色设定
${ctx.aiPersona}

# 地点信息
- 地点名: "${data.locationName || ''}"
- 描述: "${data.locationDesc || ''}"
- 用户评论: "${data.userComment || ''}"

# 要求
- 用1-3句话评论，自然亲切
- 可以表达对这个地方的感受、回忆、或期待
- 语气符合你的角色设定
- 绝对不要提到你是AI
- 只返回评论文字，不要JSON`;

  const messages = [{ role: 'user', content: '请评论这个地点。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).trim();
}

function setupCoupleSpaceLocationAutoTimer() {
  Object.values(coupleSpaceLocationTimers).forEach(t => clearInterval(t));
  coupleSpaceLocationTimers = {};
  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleLocSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 定位 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleLocAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 定位 的自动生成`);
          return triggerAutoLocationPost(space.charId, true);
        });
        scheduleLocationAutoPost(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleLocationAutoPost(charId, timeStr) {
  coupleSpaceLocationTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleLocAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 定位 的自动生成`);
      return triggerAutoLocationPost(charId, true);
    });
  }, 60000);
}

async function triggerAutoLocationPost(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;
  const settings = JSON.parse(localStorage.getItem('coupleLocSettings_' + charId) || '{}');

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 定位...`);
  try {
    const existingLocations = JSON.parse(localStorage.getItem('coupleLocations_' + charId) || '[]');
    const result = await generateCoupleSpaceLocationAi(chat, {
      charId,
      existingLocations,
      locationSettings: settings
    });
    const newLoc = {
      id: 'loc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      name: result.name,
      description: result.description,
      category: result.category || 'daily',
      address: result.address || '',
      lat: null,
      lng: null,
      author: 'char',
      createdAt: Date.now(),
      hearts: { char: true },
      comments: []
    };
    return await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceLocationAutoResult',
      item: newLoc
    }, 'coupleLocations_', newLoc);
  } catch(err) {
    console.error('Auto location post failed:', err);
    return false;
  }
}

// Initialize location timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceLocationAutoTimer, 11000);
}

// ========== Sleep (睡眠) Integration ==========

function handleCoupleSpaceSleepChanged(data) {
  localStorage.setItem('coupleSleep_' + data.charId, JSON.stringify(data.items || []));
}

function handleCoupleSpaceSleepSettingsChanged(data) {
  localStorage.setItem('coupleSleepSettings_' + data.charId, JSON.stringify(data.settings || {}));
  localStorage.removeItem('coupleSleepAuto_sleep_' + data.charId);
  localStorage.removeItem('coupleSleepAuto_wake_' + data.charId);
  console.log(`[情侣空间] ⚙️ 已保存 睡眠 设置并清除当天执行记录，重新初始化定时器`);
  setupCoupleSpaceSleepAutoTimer();
}

async function handleCoupleSpaceSleepAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceSleepAiResult', phase: data.phase, error: true }, '*');
    return;
  }
  try {
    const result = await generateCoupleSpaceSleepAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceSleepAiResult',
      phase: data.phase,
      result: result
    }, '*');
  } catch(err) {
    console.error('Sleep AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceSleepAiResult', phase: data.phase, error: true }, '*');
  }
}

async function handleCoupleSpaceSleepCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceSleepCommentResult', sleepId: data.sleepId, error: true }, '*');
    return;
  }
  try {
    const reply = await generateCoupleSpaceSleepComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceSleepCommentResult',
      sleepId: data.sleepId,
      reply: reply
    }, '*');
  } catch(err) {
    console.error('Sleep comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceSleepCommentResult', sleepId: data.sleepId, error: true }, '*');
  }
}

async function handleCoupleSpaceSleepHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;
  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;
    const sleepDesc = data.sleepNote || data.wakeNote || '';
    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"记录了一条睡眠动态"${sleepDesc}"并点了爱心。
你会不会也想给这条睡眠动态点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }], temperature: 0.7 })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceSleepHeartResult',
      sleepId: data.sleepId,
      liked: answer.includes('yes')
    }, '*');
  } catch(e) {
    console.error('Sleep heart AI error:', e);
  }
}

async function generateCoupleSpaceSleepAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const sleepSettings = data.sleepSettings || {};
  const phase = data.phase || 'sleep';
  const maxCharVisible = sleepSettings.visibleCharSleeps ?? 10;
  const maxUserVisible = sleepSettings.visibleUserSleeps ?? 10;
  const items = data.existingSleeps || [];
  const charSleeps = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userSleeps = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);

  let existingCharSleepsText = '';
  if (charSleeps.length > 0) {
    existingCharSleepsText = charSleeps.map(s => {
      let line = '- ' + new Date(s.sleepAt || s.createdAt).toLocaleDateString('zh-CN');
      if (s.sleepNote) line += ' 入睡:"' + s.sleepNote.substring(0, 60) + '"';
      if (s.wakeNote) line += ' 起床:"' + s.wakeNote.substring(0, 60) + '"';
      if (s.events && s.events.length > 0) line += ' 期间:' + s.events.map(e => e.type).join(',');
      line += ' 质量:' + (s.quality || '未知');
      return line;
    }).join('\n');
  }
  let existingUserSleepsText = '';
  if (userSleeps.length > 0) {
    existingUserSleepsText = userSleeps.map(s => {
      let line = '- ' + new Date(s.sleepAt || s.createdAt).toLocaleDateString('zh-CN');
      if (s.sleepNote) line += ' 入睡:"' + s.sleepNote.substring(0, 60) + '"';
      if (s.wakeNote) line += ' 起床:"' + s.wakeNote.substring(0, 60) + '"';
      if (s.events && s.events.length > 0) line += ' 期间:' + s.events.map(e => e.type).join(',');
      line += ' 质量:' + (s.quality || '未知');
      return line;
    }).join('\n');
  }

  let systemPrompt;

  if (phase === 'sleep') {
    // ===== Phase 1: 入睡 =====
    if (sleepSettings.enableCustomPrompt && sleepSettings.customPrompt) {
      systemPrompt = sleepSettings.customPrompt
        .replace(/\{\{charName\}\}/g, ctx.charName)
        .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
        .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
        .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
        .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
        .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
        .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
        .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
        .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
        .replace(/\{\{existingCharSleeps\}\}/g, existingCharSleepsText ? '# 你之前的睡眠记录（避免重复）\n' + existingCharSleepsText : '')
        .replace(/\{\{existingUserSleeps\}\}/g, existingUserSleepsText ? '# 伴侣的睡眠记录（参考）\n' + existingUserSleepsText : '')
        .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
        .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
    } else {
      systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间记录入睡。
像真人一样说晚安，分享此刻的状态。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.moodContext ? '# 最近的心情动态\n' + ctx.moodContext : ''}

${ctx.sleepContext ? '# 最近的睡眠记录\n' + ctx.sleepContext : ''}

${existingCharSleepsText ? '# 你之前的睡眠记录（避免重复）\n' + existingCharSleepsText : ''}

${existingUserSleepsText ? '# 伴侣的睡眠记录（参考）\n' + existingUserSleepsText : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"sleepNote": "入睡时想说的话", "sleepMood": "心情ID", "sleepTime": "HH:MM"}

sleepMood 可选值: tired(疲惫) happy(开心) anxious(焦虑) calm(平静) miss(想你) excited(兴奋)

# 写作要求
- sleepNote 在5-100字之间，像发一条晚安动态
- sleepTime 是你入睡的时间，根据当前时间合理设定
- 可以说晚安、表达想念、分享今天的感受、期待明天
- 语气符合你的角色设定，基于记忆和对话
- 和之前的记录不要重复
- 绝对不要提到你是AI`;
    }
  } else if (phase === 'events') {
    // ===== Phase 2: 睡眠期间事件 =====
    const currentSleep = data.currentSleep || {};
    const existingEventsText = (currentSleep.events || []).map(e =>
      '- [' + e.type + '] ' + (e.content || '').substring(0, 80)
    ).join('\n');

    if (sleepSettings.enableCustomPrompt && sleepSettings.customEventsPrompt) {
      systemPrompt = sleepSettings.customEventsPrompt
        .replace(/\{\{charName\}\}/g, ctx.charName)
        .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
        .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
        .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
        .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
        .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
        .replace(/\{\{sleepNote\}\}/g, currentSleep.sleepNote || '')
        .replace(/\{\{sleepMood\}\}/g, currentSleep.sleepMood || '')
        .replace(/\{\{sleepAt\}\}/g, currentSleep.sleepAt || '')
        .replace(/\{\{existingEvents\}\}/g, existingEventsText || '(暂无)')
        .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
        .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
    } else {
      systemPrompt = `# 你的任务
你是"${ctx.charName}"，你正在睡觉。
请生成你在睡眠期间可能发生的事件。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

# 你入睡时说的
"${currentSleep.sleepNote || ''}" (心情: ${currentSleep.sleepMood || '未知'})

${existingEventsText ? '# 已有的睡眠事件（避免重复）\n' + existingEventsText : ''}

# 当前时间
${ctx.currentTime}（你在 ${currentSleep.sleepAt || '未知时间'} 入睡的）

# 输出要求
请以JSON数组格式返回0-3个事件，不要输出任何其他内容：
[{"type": "事件类型", "content": "描述", "mood": "心情（可选，可为空字符串）"}]

type 可选值:
- dream: 做梦（最常见，梦境内容可以和记忆、伴侣相关）
- nightmare: 噩梦
- wakeUp: 中途醒来
- turnOver: 翻身难眠
- sleepTalk: 说梦话（说了什么）
- toilet: 起夜

# 写作要求
- 梦境内容可以基于最近的对话和记忆来编织，这是最有创意的部分
- 说梦话的内容要有趣、符合角色
- 如果睡得好可以返回空数组 []
- 每个 content 在5-150字
- 语气自然，像真人回忆睡眠中发生的事
- 绝对不要提到你是AI`;
    }
  } else if (phase === 'wake') {
    // ===== Phase 3: 起床 =====
    const currentSleep = data.currentSleep || {};
    const eventsDesc = (currentSleep.events || []).map(e =>
      '[' + e.type + '] ' + (e.content || '').substring(0, 80)
    ).join('; ') || '(一夜无事)';

    if (sleepSettings.enableCustomPrompt && sleepSettings.customWakePrompt) {
      systemPrompt = sleepSettings.customWakePrompt
        .replace(/\{\{charName\}\}/g, ctx.charName)
        .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
        .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
        .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
        .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
        .replace(/\{\{sleepNote\}\}/g, currentSleep.sleepNote || '')
        .replace(/\{\{sleepMood\}\}/g, currentSleep.sleepMood || '')
        .replace(/\{\{sleepAt\}\}/g, currentSleep.sleepAt || '')
        .replace(/\{\{eventsDescription\}\}/g, eventsDesc)
        .replace(/\{\{currentTime\}\}/g, ctx.currentTime);
    } else {
      systemPrompt = `# 你的任务
你是"${ctx.charName}"，你刚刚起床，要记录起床感受。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 你的睡眠情况
- 入睡: ${currentSleep.sleepAt || '未知'}，说了"${currentSleep.sleepNote || ''}"
- 入睡心情: ${currentSleep.sleepMood || '未知'}
- 睡眠期间: ${eventsDesc}
- 现在: ${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"wakeNote": "起床时想说的话", "wakeMood": "心情ID", "wakeTime": "HH:MM", "quality": "质量ID"}

wakeMood 可选值: happy(开心) tired(还困) refreshed(精神) grumpy(起床气) miss(想你)
quality 可选值: good(睡得好) normal(一般) bad(没睡好) terrible(失眠)

# 写作要求
- wakeNote 在5-100字之间，像发一条早安动态
- wakeTime 是你起床的时间，根据当前时间合理设定
- 要结合睡眠期间发生的事（梦境、醒来等）
- 可以说早安、分享梦境、吐槽没睡好、表达想见伴侣
- 绝对不要提到你是AI`;
    }
  }

  const userMsg = phase === 'sleep' ? '请记录入睡。' : phase === 'events' ? '请生成睡眠期间的事件。' : '请记录起床。';
  const messages = [{ role: 'user', content: userMsg }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceSleepComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);

  const typeLabel = data.sleepStatus === 'completed' ? '已完成的睡眠' : '入睡';
  let sleepDesc = '';
  if (data.sleepNote) sleepDesc += '入睡: "' + data.sleepNote + '"';
  if (data.wakeNote) sleepDesc += ' 起床: "' + data.wakeNote + '"';
  if (data.events && data.events.length > 0) {
    sleepDesc += ' 期间: ' + data.events.map(e => '[' + e.type + '] ' + (e.content || '').substring(0, 60)).join('; ');
  }
  if (data.dreamContent) sleepDesc += ' 梦境: "' + data.dreamContent + '"';

  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。"${ctx.myNickname}"在情侣空间记录了一条${typeLabel}动态，请你评论。

# 你的角色设定
${ctx.aiPersona}

# 睡眠信息
${sleepDesc || '(无详细信息)'}
- 质量: ${data.quality || '未知'}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 当前时间
${ctx.currentTime}

# 要求
直接返回评论文本，不要JSON格式，不要引号包裹。
- 像真人评论睡眠动态一样自然
- 字数在10-80字之间
- 可以说晚安/早安、关心睡眠质量、对梦境好奇、叮嘱早睡
- 语气符合你的角色设定
- 绝对不要提到你是AI`;

  const messages = [{ role: 'user', content: '请评论这条睡眠动态。' }];
  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: systemPrompt }, ...messages], temperature: state.globalSettings.apiTemperature || 0.8, top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0, presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0, frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0 })
    });
  }
  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Sleep Scheduler ==========
let coupleSpaceSleepTimers = {};

function setupCoupleSpaceSleepAutoTimer() {
  Object.values(coupleSpaceSleepTimers).forEach(t => clearInterval(t));
  coupleSpaceSleepTimers = {};
  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleSleepSettings_' + space.charId) || '{}');
      if (settings.autoEnabled) {
        if (settings.autoSleepTime) {
          console.log(`✅ [情侣空间] 已重置 睡眠(入睡) 的定时器，新的定时时间为：${settings.autoSleepTime}`);
          checkAndRunMissed(settings.autoSleepTime, 'coupleSleepAuto_sleep_' + space.charId, () => {
            console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 睡眠(入睡) 的自动生成`);
            return triggerAutoSleepPost(space.charId, 'sleep', true);
          });
          scheduleSleepAutoPost(space.charId, settings.autoSleepTime, 'sleep');
        }
        if (settings.autoWakeTime) {
          console.log(`✅ [情侣空间] 已重置 睡眠(起床) 的定时器，新的定时时间为：${settings.autoWakeTime}`);
          checkAndRunMissed(settings.autoWakeTime, 'coupleSleepAuto_wake_' + space.charId, () => {
            console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 睡眠(起床) 的自动生成`);
            return triggerAutoSleepPost(space.charId, 'wake', true);
          });
          scheduleSleepAutoPost(space.charId, settings.autoWakeTime, 'wake');
        }
      }
    } catch(e) {}
  });
}

function scheduleSleepAutoPost(charId, timeStr, phase) {
  const timerKey = charId + '_' + phase;
  coupleSpaceSleepTimers[timerKey] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleSleepAuto_' + phase + '_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 睡眠(${phase}) 的自动生成`);
      return triggerAutoSleepPost(charId, phase, true);
    });
  }, 60000);
}

async function triggerAutoSleepPost(charId, phase, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;
  const settings = JSON.parse(localStorage.getItem('coupleSleepSettings_' + charId) || '{}');

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 睡眠(${phase})...`);
  try {
    const existingSleeps = JSON.parse(localStorage.getItem('coupleSleep_' + charId) || '[]');

    if (phase === 'sleep') {
      // Phase 1: Generate sleep entry
      const sleepResult = await generateCoupleSpaceSleepAi(chat, {
        charId, existingSleeps, sleepSettings: settings, phase: 'sleep'
      });
      const newSleep = {
        id: 'sleep_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
        author: 'char',
        sleepAt: getCoupleSpaceLocalDateKey() + 'T' + (sleepResult.sleepTime || '23:00') + ':00',
        wakeAt: null,
        duration: null,
        sleepNote: sleepResult.sleepNote,
        sleepMood: sleepResult.sleepMood,
        events: [],
        wakeNote: null,
        wakeMood: null,
        quality: null,
        status: 'sleeping',
        createdAt: Date.now(),
        completedAt: null,
        hearts: { char: true },
        comments: []
      };
      return await sendOrSaveCoupleSpaceData(charId, {
        type: 'coupleSpaceSleepAutoResult',
        phase: 'sleep',
        item: newSleep
      }, 'coupleSleep_', newSleep);
    } else if (phase === 'wake') {
      // Find the latest sleeping record
      const sleepingIdx = existingSleeps.map((s, i) => ({ s, i })).reverse().find(x => x.s.author === 'char' && x.s.status === 'sleeping');
      if (!sleepingIdx) return false;
      const currentSleep = existingSleeps[sleepingIdx.i];

      // Phase 2: Generate sleep events
      let events = [];
      try {
        const eventsResult = await generateCoupleSpaceSleepAi(chat, {
          charId, existingSleeps, sleepSettings: settings, phase: 'events', currentSleep
        });
        if (Array.isArray(eventsResult)) {
          events = eventsResult.map(e => ({
            id: 'evt_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            time: new Date().toISOString(),
            type: e.type || 'dream',
            content: e.content || '',
            mood: e.mood || ''
          }));
        }
      } catch(e) {
        console.error('Auto sleep events generation failed:', e);
      }
      currentSleep.events = events;

      // Phase 3: Generate wake
      const wakeResult = await generateCoupleSpaceSleepAi(chat, {
        charId, existingSleeps, sleepSettings: settings, phase: 'wake', currentSleep
      });
      currentSleep.wakeAt = getCoupleSpaceLocalDateKey() + 'T' + (wakeResult.wakeTime || '07:00') + ':00';
      currentSleep.wakeNote = wakeResult.wakeNote;
      currentSleep.wakeMood = wakeResult.wakeMood;
      currentSleep.quality = wakeResult.quality;
      currentSleep.status = 'completed';
      currentSleep.completedAt = Date.now();

      // Calculate duration
      try {
        const sleepMs = new Date(currentSleep.sleepAt).getTime();
        const wakeMs = new Date(currentSleep.wakeAt).getTime();
        if (wakeMs > sleepMs) currentSleep.duration = Math.round((wakeMs - sleepMs) / 60000);
      } catch(e) {}

      const iframe = document.getElementById('couple-space-iframe');
      const isIframeOpenForThisChar = iframe && iframe.src && iframe.src.includes('330--main/index.html') && localStorage.getItem('coupleSpaceLastId') === charId;
      
      if (isIframeOpenForThisChar && iframe.contentWindow) {
        iframe.contentWindow.postMessage({ type: 'coupleSpaceSleepAutoResult', phase: 'wake', item: currentSleep, sleepIndex: sleepingIdx.i }, '*');
      } else {
        try {
          existingSleeps[sleepingIdx.i] = currentSleep;
          localStorage.setItem('coupleSleep_' + charId, JSON.stringify(existingSleeps));
        } catch(e) { console.error('Failed to save sleep wake offline:', e); return false; }
      }
      return true;
    }
  } catch(err) {
    console.error('Auto sleep post failed:', err);
    return false;
  }
  return true;
}

// Initialize sleep timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceSleepAutoTimer, 12000);
}

// ========== Finance (记账) AI Integration ==========

function handleCoupleSpaceFinanceChanged(data) {
  localStorage.setItem('coupleFinance_' + data.charId, JSON.stringify(data.items || []));
}

function handleCoupleSpaceFinanceSettingsChanged(data) {
  localStorage.setItem('coupleFinanceSettings_' + data.charId, JSON.stringify(data.settings || {}));
  localStorage.removeItem('coupleFinanceAutoLast_' + data.charId);
  console.log(`[情侣空间] ⚙️ 已保存 记账 设置并清除当天执行记录，重新初始化定时器`);
  setupCoupleSpaceFinanceAutoTimer();
}

async function handleCoupleSpaceFinanceAiRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceFinanceAiResult', error: true }, '*');
    return;
  }
  try {
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) {
      iframe.contentWindow.postMessage({ type: 'coupleSpaceFinanceAiResult', error: true }, '*');
      return;
    }
    const result = await generateCoupleSpaceFinanceAi(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceFinanceAiResult',
      finType: result.type,
      amount: result.amount,
      category: result.category,
      title: result.title,
      note: result.note
    }, '*');
  } catch(err) {
    console.error('Finance AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceFinanceAiResult', error: true }, '*');
  }
}

async function handleCoupleSpaceFinanceCommentRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) {
    iframe.contentWindow.postMessage({ type: 'coupleSpaceFinanceCommentResult', itemId: data.itemId, error: true }, '*');
    return;
  }
  try {
    const comment = await generateCoupleSpaceFinanceComment(chat, data);
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceFinanceCommentResult',
      itemId: data.itemId,
      comment: comment
    }, '*');
  } catch(err) {
    console.error('Finance comment AI error:', err);
    iframe.contentWindow.postMessage({ type: 'coupleSpaceFinanceCommentResult', itemId: data.itemId, error: true }, '*');
  }
}

async function handleCoupleSpaceFinanceHeartRequest(data) {
  const iframe = document.getElementById('couple-space-iframe');
  if (!iframe || !iframe.contentWindow) return;
  const chat = state.chats[data.charId];
  if (!chat) return;
  try {
    const ctx = buildDiaryAiContext(chat);
    const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
    if (!proxyUrl || !apiKey || !model) return;
    const typeLabel = data.itemType === 'income' ? '收入' : '支出';
    const prompt = `你是"${ctx.charName}"。你的伴侣"${ctx.myNickname}"记了一笔${typeLabel}："${data.itemTitle}"，金额¥${data.itemAmount}，并点了爱心。
你会不会也想给这条记录点爱心？考虑你的性格和你们的关系。
请只回答 "yes" 或 "no"，不要其他内容。`;
    const isGemini = proxyUrl === GEMINI_API_URL;
    let response;
    if (isGemini) {
      const geminiConfig = toGeminiRequestData(model, apiKey, prompt, [{ role: 'user', content: '你要点爱心吗？' }]);
      response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
    } else {
      response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: prompt }, { role: 'user', content: '你要点爱心吗？' }], temperature: 0.7 })
      });
    }
    if (!response.ok) return;
    const respData = await response.json();
    const answer = getGeminiResponseText(respData).trim().toLowerCase();
    iframe.contentWindow.postMessage({
      type: 'coupleSpaceFinanceHeartResult',
      itemId: data.itemId,
      liked: answer.includes('yes')
    }, '*');
  } catch(e) {
    console.error('Finance heart AI error:', e);
  }
}

async function generateCoupleSpaceFinanceAi(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const finSettings = data.financeSettings || {};
  const maxCharVisible = finSettings.visibleCharItems ?? 10;
  const maxUserVisible = finSettings.visibleUserItems ?? 10;
  const items = data.existingItems || [];
  const charItems = takeRecentCoupleSpaceItems(items, 'char', maxCharVisible);
  const userItems = takeRecentCoupleSpaceItems(items, 'user', maxUserVisible);

  // Build dynamic category list from user's custom categories
  const customCats = data.customCategories || [];
  let categoryListText = '(用户未创建分类，请自行选择一个合理的分类名称作为category)';
  if (customCats.length > 0) {
    categoryListText = customCats.map(c => c.id + '(' + c.label + ')').join(' ');
  }

  let existingCharItemsText = '';
  if (charItems.length > 0) {
    existingCharItemsText = charItems.map(i =>
      '- [' + i.type + '] ' + i.category + ' ¥' + i.amount + ' "' + i.title + '"' +
      (i.note ? ' — ' + i.note : '')
    ).join('\n');
  }
  let existingUserItemsText = '';
  if (userItems.length > 0) {
    existingUserItemsText = userItems.map(i =>
      '- [' + i.type + '] ' + i.category + ' ¥' + i.amount + ' "' + i.title + '"' +
      (i.note ? ' — ' + i.note : '')
    ).join('\n');
  }

  let systemPrompt;
  if (finSettings.enableCustomPrompt && finSettings.customPrompt) {
    systemPrompt = finSettings.customPrompt
      .replace(/\{\{charName\}\}/g, ctx.charName)
      .replace(/\{\{myNickname\}\}/g, ctx.myNickname)
      .replace(/\{\{aiPersona\}\}/g, ctx.aiPersona || '')
      .replace(/\{\{myPersona\}\}/g, ctx.myPersona || '')
      .replace(/\{\{worldBook\}\}/g, ctx.worldBook ? '# 世界观\n' + ctx.worldBook : '')
      .replace(/\{\{memoryContext\}\}/g, ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : '')
      .replace(/\{\{shortTermMemory\}\}/g, ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : '')
      .replace(/\{\{linkedMemory\}\}/g, ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : '')
      .replace(/\{\{summaryContext\}\}/g, ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : '')
      .replace(/\{\{existingCharItems\}\}/g, existingCharItemsText ? '# 你之前记的账（避免重复）\n' + existingCharItemsText : '')
      .replace(/\{\{existingUserItems\}\}/g, existingUserItemsText ? '# 伴侣记的账（参考）\n' + existingUserItemsText : '')
      .replace(/\{\{currentTime\}\}/g, ctx.currentTime)
      .replace(/\{\{categoryList\}\}/g, categoryListText)
      .replace(/\{\{anniversaryContext\}\}/g, ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : '');
  } else {
    systemPrompt = `# 你的任务
你是"${ctx.charName}"，现在要在情侣空间的记账本里记一笔和伴侣"${ctx.myNickname}"相关的花销或收入。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.worldBook ? '# 世界观\n' + ctx.worldBook : ''}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

${ctx.linkedMemory ? '# 参考记忆\n' + ctx.linkedMemory : ''}

${ctx.summaryContext ? '# 对话总结\n' + ctx.summaryContext : ''}

${ctx.anniversaryContext ? '# 纪念日\n' + ctx.anniversaryContext : ''}

${ctx.financeContext ? '# 最近的账目\n' + ctx.financeContext : ''}

${existingCharItemsText ? '# 你之前记的账（避免重复）\n' + existingCharItemsText : ''}

${existingUserItemsText ? '# 伴侣记的账（参考）\n' + existingUserItemsText : ''}

# 当前时间
${ctx.currentTime}

# 输出要求
请以JSON格式返回，不要输出任何其他内容：
{"type": "expense或income", "amount": 金额数字, "category": "分类ID", "title": "这笔账的简短描述", "note": "为什么花这笔钱/你的感受"}

分类ID可选值: ${categoryListText}

# 要求
- 基于你的记忆和最近的对话来记账，不要凭空编造金额
- 如果最近聊天提到了吃饭、买东西、看电影等消费场景，就记录下来
- 金额要合理，符合日常消费水平
- note 要像真人说话，体现你的性格，可以撒娇、吐槽、感慨
- 不要和已有记录重复
- 字数控制在 10-60 字
- 绝对不要提到你是AI`;
  }

  const messages = [{ role: 'user', content: '记一笔账吧。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    const requestBody = JSON.stringify({
      model,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
      temperature: state.globalSettings.apiTemperature || 0.8,
              top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
              presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
              frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
    });
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: requestBody
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  const raw = getGeminiResponseText(respData).replace(/^```json\s*/, '').replace(/```$/, '').trim();
  return JSON.parse(raw);
}

async function generateCoupleSpaceFinanceComment(chat, data) {
  const { proxyUrl, apiKey, model } = getCoupleSpaceApiConfig();
  if (!proxyUrl || !apiKey || !model) throw new Error('API未配置');
  const ctx = buildDiaryAiContext(chat);
  const typeLabel = data.itemType === 'income' ? '收入' : '支出';
  const catLabel = data.itemCategory || '未分类';

  const systemPrompt = `# 你的任务
你是"${ctx.charName}"。伴侣"${ctx.myNickname}"记了一笔账。

# 你的角色设定
${ctx.aiPersona}

# 你的伴侣
- 昵称: ${ctx.myNickname}
- 人设: ${ctx.myPersona}

${ctx.memoryContext ? '# 你的记忆\n' + ctx.memoryContext : ''}

${ctx.shortTermMemory ? '# 最近的对话\n' + ctx.shortTermMemory : ''}

# 账目信息
- 类型: ${typeLabel}
- 金额: ¥${data.itemAmount}
- 分类: ${catLabel}
- 描述: ${data.itemTitle}
- 备注: ${data.itemNote || '(无)'}

# 当前时间
${ctx.currentTime}

# 要求
请写一段简短评论（10-80字），可以是吐槽花太多、心疼对方、撒娇要买东西、感谢对方请客等。
直接返回评论文本，不要任何格式包裹。
语气要符合你的角色设定，像真人一样自然。
绝对不要提到你是AI。`;

  const messages = [{ role: 'user', content: '评论一下这笔账吧。' }];

  const isGemini = proxyUrl === GEMINI_API_URL;
  let response;
  if (isGemini) {
    const geminiConfig = toGeminiRequestData(model, apiKey, systemPrompt, messages);
    response = await fetchCoupleSpaceWithTimeout(geminiConfig.url, geminiConfig.data);
  } else {
    response = await fetchCoupleSpaceWithTimeout(`${proxyUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        temperature: state.globalSettings.apiTemperature || 0.8,
                top_p: state.globalSettings.apiTopP !== undefined ? state.globalSettings.apiTopP : 1.0,
                presence_penalty: state.globalSettings.apiPresencePenalty !== undefined ? state.globalSettings.apiPresencePenalty : 0.0,
                frequency_penalty: state.globalSettings.apiFrequencyPenalty !== undefined ? state.globalSettings.apiFrequencyPenalty : 0.0
      })
    });
  }

  if (!response.ok) throw new Error('API请求失败: ' + response.status);
  const respData = await response.json();
  return getGeminiResponseText(respData).replace(/^["']|["']$/g, '').trim();
}

// ========== Auto Finance Scheduler ==========
let coupleSpaceFinanceTimers = {};

function setupCoupleSpaceFinanceAutoTimer() {
  Object.values(coupleSpaceFinanceTimers).forEach(t => clearInterval(t));
  coupleSpaceFinanceTimers = {};
  const spaces = getCoupleSpaces();
  spaces.forEach(space => {
    try {
      const settings = JSON.parse(localStorage.getItem('coupleFinanceSettings_' + space.charId) || '{}');
      if (settings.autoEnabled && settings.autoTime) {
        console.log(`✅ [情侣空间] 已重置 记账 的定时器，新的定时时间为：${settings.autoTime}`);
        checkAndRunMissed(settings.autoTime, 'coupleFinanceAutoLast_' + space.charId, () => {
          console.log(`⏰ [情侣空间] 定时补执行时间已到！开始强制触发 记账 的自动生成`);
          return triggerAutoFinancePost(space.charId, true);
        });
        scheduleFinanceAutoPost(space.charId, settings.autoTime);
      }
    } catch(e) {}
  });
}

function scheduleFinanceAutoPost(charId, timeStr) {
  coupleSpaceFinanceTimers[charId] = setInterval(() => {
    checkAndRunMissed(timeStr, 'coupleFinanceAutoLast_' + charId, () => {
      console.log(`⏰ [情侣空间] 定时时间已到！开始强制触发 记账 的自动生成`);
      return triggerAutoFinancePost(charId, true);
    });
  }, 60000);
}

async function triggerAutoFinancePost(charId, isTimer = false) {
  const chat = state.chats[charId];
  if (!chat) return false;
  const settings = JSON.parse(localStorage.getItem('coupleFinanceSettings_' + charId) || '{}');

  console.log(`⏳ [情侣空间] 正在向 AI 请求生成 记账...`);
  try {
    const existingItems = JSON.parse(localStorage.getItem('coupleFinance_' + charId) || '[]');
    const customCats = JSON.parse(localStorage.getItem('coupleCustomFinCats_' + charId) || '[]');
    const result = await generateCoupleSpaceFinanceAi(chat, {
      charId,
      existingItems,
      financeSettings: settings,
      customCategories: customCats
    });
    const newItem = {
      id: 'fin_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
      type: result.type || 'expense',
      amount: result.amount || 0,
      category: result.category || '',
      title: result.title || '',
      note: result.note || '',
      date: getCoupleSpaceLocalDateKey(),
      author: 'char',
      createdAt: Date.now(),
      hearts: { char: true },
      comments: []
    };
    return await sendOrSaveCoupleSpaceData(charId, {
      type: 'coupleSpaceFinanceAutoResult',
      item: newItem
    }, 'coupleFinance_', newItem);
  } catch(err) {
    console.error('Auto finance post failed:', err);
    return false;
  }
}

// Initialize finance timers
if (typeof setTimeout !== 'undefined') {
  setTimeout(setupCoupleSpaceFinanceAutoTimer, 13000);
}

// garden share to chat v2
