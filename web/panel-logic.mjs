export const DEFAULT_CODEX_USER_AGENT =
  'codex-tui/0.146.0 (Mac OS 26.5.0; arm64) iTerm.app/3.6.10 (codex-tui; 0.146.0)';

const DEFAULT_CLAUDE_VERSION = '2.1.354';

const quotaKeyPattern = /^x-codex-(?:(.+)-)?(primary|secondary)-used-percent$/;

const scalar = (value) => (Array.isArray(value) ? value[0] : value);

function firstText(...values) {
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (text) return text;
  }
  return '';
}

export function accountProvider(account) {
  return firstText(account?.provider, account?.type).toLowerCase();
}

export function shouldInvalidateAccountCache(account, cached) {
  return Boolean(cached)
    && firstText(account?.email).toLowerCase() !== firstText(cached.accountEmail).toLowerCase();
}

export function shouldRefreshClaudeProfile(profile, fetchedAt, now = Date.now()) {
  return !profile || !Number.isFinite(fetchedAt) || now - fetchedAt >= 24 * 60 * 60 * 1000;
}

export function selectQuotaAccounts(payload) {
  if (!Array.isArray(payload?.files)) throw new Error('账号列表响应格式无效');
  const files = payload.files;
  return files.filter((file) => {
    const provider = accountProvider(file);
    return ['codex', 'claude'].includes(provider) && String(file?.auth_index ?? '').trim() !== '';
  }).sort((a, b) => Number(accountProvider(b) === 'claude') - Number(accountProvider(a) === 'claude'));
}

export function accountPage(accounts, requestedPage) {
  const pageSize = 30;
  const totalPages = Math.max(1, Math.ceil(accounts.length / pageSize));
  const page = Math.min(Math.max(1, Math.trunc(requestedPage) || 1), totalPages);
  const start = (page - 1) * pageSize;
  return { items: accounts.slice(start, start + pageSize), page, totalPages };
}

export function quotaTone(remaining) {
  if (remaining >= 70) return 'high';
  if (remaining >= 30) return 'medium';
  return 'low';
}

export function accountTitle(account) {
  return firstText(account?.label, account?.email, account?.name) || `${accountProvider(account) === 'claude' ? 'Claude' : 'Codex'} 账号`;
}

export function planInfo(value) {
  const raw = String(value ?? '').trim();
  const plan = raw || 'FREE';
  const lower = plan.toLowerCase();
  if (lower.startsWith('max')) return { label: plan, tone: 'pro' };
  if (lower.includes('team')) return { label: plan.toUpperCase(), tone: 'team' };
  if (lower.includes('pro')) return { label: plan.toUpperCase(), tone: 'pro' };
  if (lower.includes('plus')) return { label: plan.toUpperCase(), tone: 'plus' };
  return { label: plan.toUpperCase(), tone: 'neutral' };
}

export function accountPlan(account) {
  const tokenPlan = firstText(account?.id_token?.plan_type, account?.id_token?.planType);
  if (tokenPlan) return tokenPlan;
  return normalizedSignals(account?.quota?.signals).get('x-codex-plan-type') ?? '';
}

export function accountSubscriptionActiveUntil(account) {
  return first(
    account?.id_token,
    'chatgpt_subscription_active_until',
    'chatgptSubscriptionActiveUntil',
  );
}

export function buildQuotaSnapshot(account, quota) {
  return {
    ...quota,
    subscriptionActiveUntil: accountSubscriptionActiveUntil(account),
  };
}

export function parseClaudeProfile(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || !payload.account || typeof payload.account !== 'object' || Array.isArray(payload.account)
    || !payload.organization || typeof payload.organization !== 'object' || Array.isArray(payload.organization)) {
    throw new Error('Claude 资料响应格式无效');
  }
  const account = payload.account;
  const organization = payload.organization;
  const organizationType = firstText(organization.organization_type).toLowerCase();
  const subscriptionStatus = firstText(organization.subscription_status).toLowerCase();
  let planType = '';
  if (organizationType === 'claude_team' && subscriptionStatus === 'active') planType = 'Team';
  else if (account.has_claude_max === true) {
    planType = organization.rate_limit_tier === 'default_claude_max_5x' ? 'Max 5x'
      : organization.rate_limit_tier === 'default_claude_max_20x' ? 'Max 20x' : 'Max';
  } else if (account.has_claude_pro === true) planType = 'Pro';
  else if ((!organizationType || organizationType === 'claude_free')
    && account.has_claude_max === false && account.has_claude_pro === false) planType = 'Free';
  return {
    planType,
    subscriptionCreatedAt: dateLikeTimestamp(organization.subscription_created_at),
  };
}

export function accountStatus(account) {
  const message = String(account?.status_message ?? '').trim();
  const status = String(account?.status ?? '').trim().toLowerCase();
  const healthyMessage = ['ok', 'healthy', 'ready', 'success', 'available'].includes(message.toLowerCase());
  const unhealthyMessage = healthyMessage ? '' : message;
  if (account?.disabled) return { kind: 'waiting', label: '已停用', message: unhealthyMessage };
  if (account?.unavailable || status === 'error' || status === 'unavailable') {
    return { kind: 'error', label: '异常', message: unhealthyMessage || 'CPA 未提供异常说明' };
  }
  if (message && !healthyMessage) {
    return { kind: 'error', label: '异常', message };
  }
  if (!account?.quota?.observed_at) return { kind: 'waiting', label: '等待额度', message: '' };
  return { kind: 'normal', label: '正常', message: '' };
}

export function buildStatusToggleRequest(account) {
  const name = String(account?.name ?? '').trim();
  const authIndex = String(account?.auth_index ?? '').trim();
  if (!name) throw new Error('账号缺少凭证文件名');
  if (!authIndex) throw new Error('账号缺少 auth_index');
  return { name, auth_index: authIndex, disabled: !Boolean(account?.disabled) };
}

function normalizedSignals(signals) {
  const result = new Map();
  for (const [key, value] of Object.entries(signals ?? {})) {
    result.set(key.toLowerCase(), String(scalar(value) ?? '').trim());
  }
  return result;
}

function windowLabel(namespace, kind, minutes) {
  const duration = Number(minutes);
  let label;
  if (duration === 300) label = '5 小时窗口';
  else if (duration === 10080) label = '7 天窗口';
  else if (duration > 0 && duration % 1440 === 0) label = `${duration / 1440} 天窗口`;
  else if (duration > 0 && duration % 60 === 0) label = `${duration / 60} 小时窗口`;
  else if (duration > 0) label = `${duration} 分钟窗口`;
  else label = kind === 'primary' ? '主窗口' : '次窗口';

  if (!namespace) return label;
  if (namespace === 'code-review') return `Code Review · ${label}`;
  return `${namespace} · ${label}`;
}

function resetTime(resetAt, resetAfter, observedAt) {
  const absoluteRaw = firstText(resetAt);
  const absolute = Number(absoluteRaw);
  if (absoluteRaw && Number.isFinite(absolute) && absolute > 0) {
    return absolute < 1e12 ? absolute * 1000 : absolute;
  }
  const relativeRaw = firstText(resetAfter);
  const relative = Number(relativeRaw);
  const observed = Date.parse(observedAt ?? '');
  return relativeRaw && Number.isFinite(relative) && relative >= 0 && Number.isFinite(observed)
    ? observed + relative * 1000
    : null;
}

function quotaWindow(key, label, used, resetAt, allowOverage = false) {
  const raw = used === null || used === undefined ? '' : String(used).trim();
  const number = Number(raw);
  const valid = raw !== '' && Number.isFinite(number) && number >= 0 && (allowOverage || number <= 100);
  return {
    key,
    label,
    remaining: valid ? Math.max(0, 100 - number) : null,
    invalidPercent: !valid,
    resetAt,
  };
}

export function parsePassiveQuota(account) {
  const signals = normalizedSignals(account?.quota?.signals);
  const windows = [];
  if (accountProvider(account) === 'claude') {
    for (const [signal, key, label] of [
      ['5h', 'five_hour', '5 小时窗口'], ['7d', 'seven_day', '7 天窗口'],
      ['7d_oi', 'seven_day_fable', 'Fable 5 · 7 天窗口'],
    ]) {
      const prefix = `anthropic-ratelimit-unified-${signal}-`;
      const used = signals.get(`${prefix}utilization`);
      if (used === undefined) continue;
      windows.push(quotaWindow(key, label, used === '' ? null : Number(used) * 100,
        resetTime(signals.get(`${prefix}reset`), null, account?.quota?.observed_at), true));
    }
    return { planType: '', observedAt: account?.quota?.observed_at ?? null, windows };
  }
  for (const [key, used] of signals) {
    const match = key.match(quotaKeyPattern);
    if (!match) continue;
    const namespace = match[1] ?? '';
    const kind = match[2];
    const prefix = key.slice(0, -'used-percent'.length);
    const displayName = signals.get(`${prefix}limit-name`) || namespace;
    const minutes = signals.get(`${prefix}window-minutes`);
    windows.push(quotaWindow(
      `${namespace || 'root'}-${kind}`,
      windowLabel(displayName.toLowerCase() === 'code-review' ? 'code-review' : displayName, kind, minutes),
      used,
      resetTime(signals.get(`${prefix}reset-at`), signals.get(`${prefix}reset-after-seconds`), account?.quota?.observed_at),
    ));
  }
  const order = (window) => window.key.startsWith('root-') ? 0 : window.key.startsWith('code-review-') ? 1 : 2;
  windows.sort((a, b) => order(a) - order(b) || a.label.localeCompare(b.label, 'zh-CN'));
  return { planType: accountPlan(account), observedAt: account?.quota?.observed_at ?? null, windows };
}

const previousClaudeWindowKeys = {
  '5h': 'five_hour', '7d': 'seven_day', '7d_oi': 'seven_day_fable', iguana_necktie: 'seven_day_fable',
};

function shouldUpdateClaudeWindow(window, observedAt, previous, cachedAt) {
  if (!previous) return true;
  if (window.invalidPercent) return false;
  const previousAt = previous.observedAt ?? cachedAt;
  return previous.invalidPercent || !previousAt || Date.parse(observedAt) > Date.parse(previousAt);
}

export function shouldInvalidateActiveQuota(account, active) {
  if (!account) return true;
  if (account.disabled) return false;
  const passive = parsePassiveQuota(account);
  if (!passive.windows.some((window) => !window.invalidPercent)) return false;
  const cachedAt = active?.quota?.observedAt;
  if (!passive.observedAt) return false;
  if (accountProvider(account) === 'claude') {
    const cachedWindows = new Map((active?.quota?.windows ?? []).map((window) =>
      [previousClaudeWindowKeys[window.key] ?? window.key, window]));
    return passive.windows.some((window) => !window.invalidPercent
      && shouldUpdateClaudeWindow(window, passive.observedAt, cachedWindows.get(window.key), cachedAt));
  }
  return !cachedAt || Date.parse(passive.observedAt) > Date.parse(cachedAt);
}

export function mergePassiveQuota(account, cached) {
  const passive = parsePassiveQuota(account);
  return accountProvider(account) === 'claude' ? mergeClaudeQuota(passive, cached) : passive;
}

export function sortClaudeQuotaWindows(windows) {
  const order = { five_hour: 0, seven_day: 1, seven_day_fable: 2 };
  return [...windows].sort((a, b) => (order[a.key] ?? 3) - (order[b.key] ?? 3));
}

export function mergeClaudeQuota(quota, cached) {
  if (!cached) return quota;
  const windows = new Map(cached.windows.map((window) => {
    const key = previousClaudeWindowKeys[window.key] ?? window.key;
    return [key, { ...window, key,
      label: key === 'seven_day_fable' ? 'Fable 5 · 7 天窗口' : window.label,
      observedAt: window.observedAt ?? cached.observedAt,
    }];
  }));
  for (const window of quota.windows) {
    if (shouldUpdateClaudeWindow(window, quota.observedAt, windows.get(window.key), cached.observedAt)) {
      windows.set(window.key, window);
    }
  }
  return { ...cached, ...quota, windows: sortClaudeQuotaWindows(windows.values()) };
}

function first(object, ...keys) {
  for (const key of keys) {
    if (object?.[key] !== undefined && object[key] !== null) return object[key];
  }
  return null;
}

function activeReset(window) {
  return resetTime(first(window, 'reset_at', 'resetAt'), first(window, 'reset_after_seconds', 'resetAfterSeconds'), new Date().toISOString());
}

function activeMinutes(window) {
  const minutes = Number(first(window, 'window_minutes', 'windowMinutes'));
  if (Number.isFinite(minutes) && minutes > 0) return minutes;
  const seconds = Number(first(window, 'limit_window_seconds', 'limitWindowSeconds'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds / 60 : null;
}

function appendActiveWindows(result, limit, namespace, displayName) {
  if (!limit || typeof limit !== 'object') return;
  for (const kind of ['primary', 'secondary']) {
    const window = first(limit, `${kind}_window`, `${kind}Window`, kind);
    if (!window || typeof window !== 'object') continue;
    const used = first(window, 'used_percent', 'usedPercent');
    result.push(quotaWindow(
      `${namespace || 'root'}-${kind}`,
      windowLabel(displayName, kind, activeMinutes(window)),
      used,
      activeReset(window),
    ));
  }
}

export function parseActiveQuota(payload, provider = 'codex') {
  if (!payload || typeof payload !== 'object') throw new Error('额度响应格式无效');
  const windows = [];
  if (provider === 'claude') {
    const limits = Array.isArray(payload.limits) ? payload.limits : [];
    const fable = limits.filter((limit) =>
      limit?.kind === 'weekly_scoped' && ['fable', 'fable 5', 'fable 5.1', 'fable 5.2'].includes(String(limit?.scope?.model?.display_name ?? '').toLowerCase())
      && limit.percent !== null && limit.percent !== undefined);
    for (const [key, label, kind] of [
      ['five_hour', '5 小时窗口', 'session'], ['seven_day', '7 天窗口', 'weekly_all'],
      ['seven_day_oauth_apps', 'OAuth 应用 · 7 天窗口'], ['seven_day_opus', 'Opus · 7 天窗口'],
      ['seven_day_sonnet', 'Sonnet · 7 天窗口'], ['seven_day_cowork', 'Cowork · 7 天窗口'],
      ['cinder_cove', 'Claude Code / Cowork 共享额度'],
      ['wattle_ember', firstText(payload.wattle_ember?.label) || '可用额度'],
    ]) {
      const window = payload[key];
      if (window) {
        windows.push(quotaWindow(key, label, window.utilization, dateLikeTimestamp(window.resets_at), true));
      } else if (kind) {
        const candidates = limits.filter((limit) => limit?.kind === kind);
        const limit = candidates.find((item) => item.is_active === true) ?? candidates[0];
        if (limit) windows.push(quotaWindow(key, label, limit.percent, dateLikeTimestamp(limit.resets_at), true));
      }
    }
    const legacy = payload.iguana_necktie;
    const isCreditPool = ['limit_dollars', 'used_dollars', 'remaining_dollars'].some((key) => legacy?.[key] != null);
    const fableLimit = fable.find((limit) => limit.is_active === true) ?? fable[0];
    const fableWindow = fableLimit ?? payload.seven_day_overage_included ?? (isCreditPool ? null : legacy);
    if (fableWindow) {
      windows.push(quotaWindow('seven_day_fable', 'Fable 5 · 7 天窗口',
        fableLimit ? fableLimit.percent : fableWindow.utilization, dateLikeTimestamp(fableWindow.resets_at), true));
    }
    if (isCreditPool) {
      windows.push(quotaWindow('cloud_session_credits', '云端会话额度', legacy.utilization, dateLikeTimestamp(legacy.resets_at), true));
    }
    if (payload.extra_usage?.is_enabled) {
      windows.push(quotaWindow('extra_usage', '额外用量', payload.extra_usage.utilization, null, true));
    }
    return { planType: '', observedAt: new Date().toISOString(), windows };
  }
  appendActiveWindows(windows, first(payload, 'rate_limit', 'rateLimit', 'rate_limits', 'rateLimits'), '', '');
  appendActiveWindows(windows, first(payload, 'code_review_rate_limit', 'codeReviewRateLimit', 'code_review_rate_limits', 'codeReviewRateLimits'), 'code-review', 'code-review');

  const additional = first(payload, 'additional_rate_limits', 'additionalRateLimits');
  if (Array.isArray(additional)) {
    additional.forEach((item, index) => {
      const name = String(first(item, 'limit_name', 'limitName', 'metered_feature', 'meteredFeature', 'name') ?? `额外额度 ${index + 1}`);
      appendActiveWindows(windows, first(item, 'rate_limit', 'rateLimit') ?? item, `additional-${index}`, name);
    });
  } else if (additional && typeof additional === 'object') {
    Object.entries(additional).forEach(([name, item], index) => {
      appendActiveWindows(windows, first(item, 'rate_limit', 'rateLimit') ?? item, `additional-${index}`, name);
    });
  }
  return {
    planType: first(payload, 'plan_type', 'planType') ?? '',
    observedAt: new Date().toISOString(),
    resetCreditsAvailableCount: parseResetCreditsAvailableCount(
      first(payload, 'rate_limit_reset_credits', 'rateLimitResetCredits'),
    ),
    windows,
  };
}

export function parseResetCreditsAvailableCount(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const raw = first(payload, 'available_count', 'availableCount');
  const count = Number(raw);
  if (raw !== null && raw !== '' && Number.isFinite(count) && count >= 0) return count;
  if (!Array.isArray(payload.credits)) return null;
  return payload.credits.filter((credit) => {
    if (!credit || typeof credit !== 'object') return false;
    const type = firstText(credit.reset_type, credit.resetType);
    const status = firstText(credit.status);
    return type === 'codex_rate_limits' && status === 'available';
  }).length;
}

export function resolveRefreshUserAgent(pluginConfig, cpaConfig) {
  const configured = String(pluginConfig?.refresh_user_agent ?? '').trim();
  if (configured) return { value: configured, source: '插件设置' };
  const inherited = String(cpaConfig?.oauth?.providers?.codex?.['header-defaults']?.['user-agent'] ?? '').trim();
  if (inherited) return { value: inherited, source: 'CPA 配置' };
  return { value: DEFAULT_CODEX_USER_AGENT, source: 'CPA 默认值' };
}

export function resolveClaudeUserAgents(pluginConfig) {
  const configured = String(pluginConfig?.claude_client_version ?? '').trim();
  const version = configured || DEFAULT_CLAUDE_VERSION;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Claude 版本号格式应为 ${DEFAULT_CLAUDE_VERSION}`);
  return {
    version,
    usage: `claude-cli/${version} (external, cli)`,
    profile: `claude-code/${version}`,
    source: configured ? '插件设置' : '内置默认值',
  };
}

export function validateUserAgent(value) {
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error('User-Agent 不能包含控制字符');
  if (value.length > 1024) throw new Error('User-Agent 不能超过 1024 个字符');
}

export function buildRefreshRequest(account, userAgent) {
  const authIndex = String(account?.auth_index ?? '').trim();
  if (!authIndex) throw new Error('账号缺少 auth_index');
  validateUserAgent(userAgent);
  if (accountProvider(account) === 'claude') {
    return {
      auth_index: authIndex,
      method: 'GET',
      url: 'https://api.anthropic.com/api/oauth/usage',
      header: {
        Authorization: 'Bearer $TOKEN$',
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        'User-Agent': userAgent,
        'anthropic-beta': 'oauth-2025-04-20',
      },
    };
  }
  const header = {
    Authorization: 'Bearer $TOKEN$',
    'Content-Type': 'application/json',
    'User-Agent': userAgent,
  };
  const accountID = String(account?.id_token?.chatgpt_account_id ?? account?.id_token?.chatgptAccountId ?? '').trim();
  if (accountID) header['Chatgpt-Account-Id'] = accountID;
  return {
    auth_index: authIndex,
    method: 'GET',
    url: 'https://chatgpt.com/backend-api/wham/usage',
    header,
  };
}

export function buildResetCreditsRequest(account, userAgent) {
  const request = buildRefreshRequest(account, userAgent);
  return {
    ...request,
    url: 'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits',
    header: {
      ...request.header,
      Accept: 'application/json',
      'OpenAI-Beta': 'codex-1',
      Originator: 'Codex Desktop',
    },
  };
}

export function buildClaudeProfileRequest(account, userAgent) {
  const request = buildRefreshRequest(account, userAgent);
  request.url = 'https://api.anthropic.com/api/oauth/profile';
  delete request.header['anthropic-beta'];
  request.header['Cache-Control'] = 'no-cache';
  return request;
}

export function safeUpstreamError(response) {
  const status = Number(response?.status_code);
  let body = response?.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const message = typeof body?.error === 'string' ? body.error
    : typeof body?.error?.message === 'string' ? body.error.message
      : typeof body?.message === 'string' ? body.message : '';
  return message ? `上游返回 ${status || '错误'}：${message}` : `上游返回 HTTP ${status || '错误'}`;
}

export function formatReset(value) {
  if (!Number.isFinite(value)) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value));
}

function dateLikeTimestamp(value) {
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '' || raw === null || raw === undefined || typeof raw === 'boolean') return null;
  const numeric = Number(raw);
  const instant = Number.isFinite(numeric)
    ? numeric > 0 ? new Date(numeric < 1e11 ? numeric * 1000 : numeric) : null
    : new Date(raw);
  return instant && Number.isFinite(instant.getTime()) ? instant.getTime() : null;
}

export function formatUTC8DateTime(value) {
  const timestamp = dateLikeTimestamp(value);
  if (timestamp === null) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(timestamp).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

const relativeDateTimeFormatter = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'always' });

export function formatRelativeDateTime(value, now = Date.now()) {
  const timestamp = dateLikeTimestamp(value);
  if (timestamp === null) return '';
  const delta = timestamp - now;
  const sign = delta < 0 ? -1 : 1;
  const absolute = Math.abs(delta);
  const day = 24 * 60 * 60 * 1000;
  const hour = 60 * 60 * 1000;
  const minute = 60 * 1000;
  let unit;
  let amount;
  if (absolute >= day) {
    unit = 'day';
    amount = Math.floor(absolute / day);
  } else if (absolute >= hour) {
    unit = 'hour';
    amount = Math.floor(absolute / hour);
  } else {
    unit = 'minute';
    amount = Math.max(1, Math.floor(absolute / minute));
  }
  return relativeDateTimeFormatter.format(sign * amount, unit);
}

export function dateTimeTone(value, now = Date.now()) {
  const timestamp = dateLikeTimestamp(value);
  if (timestamp === null) return '';
  const remaining = timestamp - now;
  if (remaining <= 0) return 'expired';
  return remaining <= 24 * 60 * 60 * 1000 ? 'soon' : 'valid';
}

export function claudeAuthorizationExpiry(value, now = Date.now()) {
  const timestamp = dateLikeTimestamp(value);
  if (timestamp === null) return { text: '未记录', tone: '' };
  const remaining = timestamp - now;
  return {
    text: remaining <= 0 ? '已到期' : formatUTC8DateTime(timestamp),
    tone: remaining <= 24 * 60 * 60 * 1000 ? 'expired'
      : remaining <= 72 * 60 * 60 * 1000 ? 'soon' : 'valid',
  };
}
