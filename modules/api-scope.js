// Central API scope resolver.
// chat: role override -> main
// groupChat: group override -> main
// background: role override (if opted in) -> background -> main
// other: secondary -> optional main fallback
// memorySummary: summary -> legacy secondary -> main
// mcpBackground: dedicated MCP API -> main
(function () {
  'use strict';

  const config = () => window.state?.apiConfig || {};
  const complete = value => !!(value && value.proxyUrl && value.apiKey && value.model);

  function main() {
    const c = config();
    return { proxyUrl: c.proxyUrl || '', apiKey: c.apiKey || '', model: c.model || '' };
  }

  function fromOverride(chat) {
    const override = chat?.apiOverride;
    if (override?.enabled && (override.proxyUrl || override.apiKey || override.model)) {
      return {
        proxyUrl: override.proxyUrl || config().proxyUrl || '',
        apiKey: override.apiKey || config().apiKey || '',
        model: override.model || config().model || ''
      };
    }
    return main();
  }

  function chat(chat) {
    return fromOverride(chat);
  }

  function groupChat(group) {
    return fromOverride(group);
  }

  function background(chatInfo) {
    const c = config();
    if (chatInfo?.isGroup && chatInfo?.apiOverride?.enabled) return fromOverride(chatInfo);
    const useRole = chatInfo?.apiOverride?.enabled && chatInfo?.apiOverride?.backgroundUseRoleApi === true;
    if (useRole) return fromOverride(chatInfo);
    if (c.backgroundProxyUrl && c.backgroundApiKey && c.backgroundModel) {
      return { proxyUrl: c.backgroundProxyUrl, apiKey: c.backgroundApiKey, model: c.backgroundModel };
    }
    return main();
  }

  function other() {
    const c = config();
    if (c.secondaryProxyUrl && c.secondaryApiKey && c.secondaryModel) {
      return { proxyUrl: c.secondaryProxyUrl, apiKey: c.secondaryApiKey, model: c.secondaryModel };
    }
    if (c.allowSecondaryFallbackToMain === true) return main();
    throw new Error('其他活动 API 未配置。请在“API 设置 → 其他活动 API”中配置，或开启“未配置时允许回退主 API”。');
  }

  function memorySummary() {
    const c = config();
    if (c.summaryProxyUrl && c.summaryApiKey && c.summaryModel) {
      return { proxyUrl: c.summaryProxyUrl, apiKey: c.summaryApiKey, model: c.summaryModel };
    }
    // Compatibility: old secondary used for memory summaries.
    if (c.secondaryProxyUrl && c.secondaryApiKey && c.secondaryModel) {
      return { proxyUrl: c.secondaryProxyUrl, apiKey: c.secondaryApiKey, model: c.secondaryModel };
    }
    return main();
  }

  function mcpBackground() {
    const c = config();
    if (c.mcpBackgroundProxyUrl && c.mcpBackgroundApiKey && c.mcpBackgroundModel) {
      return {
        proxyUrl: c.mcpBackgroundProxyUrl,
        apiKey: c.mcpBackgroundApiKey,
        model: c.mcpBackgroundModel,
        supportsTools: c.mcpSupportsTools !== false,
        supportsPrefill: c.mcpSupportsPrefill === true,
        supportsSampling: c.mcpSupportsSampling !== false
      };
    }
    return main();
  }

  window.EPhoneApi = {
    main, chat, groupChat, background, other, memorySummary, mcpBackground,
    isComplete: complete
  };
})();
