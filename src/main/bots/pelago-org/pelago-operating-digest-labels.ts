// Localized host-side labels and fallback notices for Pelago Operating Digests (`en` / `zh` / `zh-Hant`).
import type { PelagoDigestLabels } from '../../../shared/ztc-bots/pelago-operating-digest'
import type {
  PelagoDigestFallbackReason,
  PelagoDigestLocale
} from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { PelagoOperatingDigestMode } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'

export function normalizeHostDigestLocale(raw: string | null | undefined): PelagoDigestLocale {
  const normalized = (raw ?? '').trim().toLowerCase()
  if (normalized.startsWith('zh')) {
    return normalized.includes('hant') ||
      normalized.includes('tw') ||
      normalized.includes('hk') ||
      normalized.includes('mo')
      ? 'zh-Hant'
      : 'zh'
  }
  return 'en'
}

/** Electron-free unified locale resolver shared by Desktop Briefing, IM Bridge, and Combat Memory. */
export function resolveHostDigestLocale(runtime: unknown): PelagoDigestLocale {
  const systemFallback = () => {
    try {
      const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale
      if (intlLocale) { return normalizeHostDigestLocale(intlLocale) }
    } catch { /* ignore */ }
    return normalizeHostDigestLocale(process.env.LC_ALL || process.env.LANG || 'en')
  }
  try {
    const rt = runtime as {
      store?: { getSettings?: () => { uiLanguage?: string } }
      requireStore?: () => { getSettings?: () => { uiLanguage?: string } }
    }
    const raw = (rt.store?.getSettings?.() ?? rt.requireStore?.()?.getSettings?.())?.uiLanguage
    if (!raw || raw === 'system') {
      return systemFallback()
    }
    return normalizeHostDigestLocale(raw)
  } catch {
    return systemFallback()
  }
}

export function resolveSubtitleModeLabel(
  locale: PelagoDigestLocale,
  modeUsed: PelagoOperatingDigestMode,
  authorName: string | null
): string {
  if (modeUsed === 'ai') {
    const prefix =
      locale === 'zh'
        ? 'AI 经营研判'
        : locale === 'zh-Hant'
          ? 'AI 經營研判'
          : 'AI Executive Briefing'
    return authorName ? `${prefix} · ${authorName}` : prefix
  }
  return locale === 'zh'
    ? '零 Token 快速快照'
    : locale === 'zh-Hant'
      ? '零 Token 快速快照'
      : 'Zero-token snapshot'
}

export function getLocalizedHostDigestLabels(locale: PelagoDigestLocale): Partial<PelagoDigestLabels> {
  if (locale === 'zh') {
    return {
      dailyTitle: '每日经营简报',
      weeklyTitle: '每周经营复盘',
      dailyWindow: '近 24 小时',
      weeklyWindow: '近 7 天',
      subtitlePrefix: '快速快照',
      emptyWindowNote: '本时段暂无运行记录，所有指标保持真实零值；可先试跑一条入门流水线或向总助派发目标。',
      eventsTruncatedNote: (limit) => `注：已统计最近 ${limit} 条主机事件，更早事件未计入。`,
      metricTeam: '在岗员工',
      metricTeamDelta: (paused) => (paused > 0 ? `${paused} 已暂停` : '全员就绪'),
      metricDelegations: '已完成委派',
      metricDelegationsDelta: (active, stalled) =>
        stalled > 0 ? `${active} 进行中 · ${stalled} 停滞` : `${active} 进行中`,
      metricDelegationsFailed: (failed) => `${failed} 失败`,
      metricApprovals: '待拍板审批',
      metricApprovalsDelta: (pending) => (pending > 0 ? '待老板决策' : '已清空'),
      metricEvents: '事件记录',
      metricEventsDelta: (failures) => (failures > 0 ? `${failures} 异常` : '0 异常'),
      metricRules: '活跃规则',
      metricRulesDelta: (broken) => (broken > 0 ? `${broken} 已熔断` : '运行正常'),
      metricFinopsCalls: '模型调用',
      finopsMeasuredLabel: '实测',
      finopsEstimatedLabel: '估算',
      finopsUnmeteredLabel: '原生账号不计费',
      finopsQuotaLabel: '额度单位',
      finopsFailoversLabel: '故障切换',
      tierLabel: { economy: '经济档', balanced: '均衡档', frontier: '旗舰档' },
      failuresTableTitle: '近期异常事件',
      colEventType: '事件',
      colSubject: '对象',
      colTime: '时间 (UTC)',
      chiefPromptLead: '请结合以下真实经营简报，给出具体下一步行动建议：'
    }
  }
  if (locale === 'zh-Hant') {
    return {
      dailyTitle: '每日經營簡報',
      weeklyTitle: '每週經營復盤',
      dailyWindow: '近 24 小時',
      weeklyWindow: '近 7 天',
      subtitlePrefix: '快速快照',
      emptyWindowNote: '本時段尚無執行紀錄，所有指標保持真實零值；可先試跑一條入門流程或向總助派發目標。',
      eventsTruncatedNote: (limit) => `註：已統計最近 ${limit} 筆主機事件，更早事件未計入。`,
      metricTeam: '在崗員工',
      metricTeamDelta: (paused) => (paused > 0 ? `${paused} 已暫停` : '全員就緒'),
      metricDelegations: '已完成委派',
      metricDelegationsDelta: (active, stalled) =>
        stalled > 0 ? `${active} 進行中 · ${stalled} 停滯` : `${active} 進行中`,
      metricDelegationsFailed: (failed) => `${failed} 失敗`,
      metricApprovals: '待拍板審批',
      metricApprovalsDelta: (pending) => (pending > 0 ? '待老闆決策' : '已清空'),
      metricEvents: '事件紀錄',
      metricEventsDelta: (failures) => (failures > 0 ? `${failures} 異常` : '0 異常'),
      metricRules: '活躍規則',
      metricRulesDelta: (broken) => (broken > 0 ? `${broken} 已熔斷` : '運行正常'),
      metricFinopsCalls: '模型呼叫',
      finopsMeasuredLabel: '實測',
      finopsEstimatedLabel: '估算',
      finopsUnmeteredLabel: '原生帳號不計費',
      finopsQuotaLabel: '額度單位',
      finopsFailoversLabel: '故障切換',
      tierLabel: { economy: '經濟檔', balanced: '均衡檔', frontier: '旗艦檔' },
      failuresTableTitle: '近期異常事件',
      colEventType: '事件',
      colSubject: '對象',
      colTime: '時間 (UTC)',
      chiefPromptLead: '請結合以下真實經營簡報，給出具體下一步行動建議：'
    }
  }
  return {}
}

export function formatDigestFallbackNote(
  locale: PelagoDigestLocale,
  reason: PelagoDigestFallbackReason
): string {
  const map: Record<PelagoDigestLocale, Record<PelagoDigestFallbackReason, string>> = {
    en: {
      no_model:
        '> AI executive summary skipped (no Model Routing Center provider ready yet) — showing verified zero-token counts.',
      chief_paused:
        '> AI executive summary skipped (Chief of Staff or all employees are currently paused) — showing verified zero-token counts.',
      budget_locked:
        '> AI executive summary skipped (budget hard limit reached) — showing verified zero-token counts.',
      timeout: '> AI executive summary timed out — showing verified zero-token counts.',
      llm_error:
        '> AI executive summary temporarily unavailable — showing verified zero-token counts.'
    },
    zh: {
      no_model: '> 当前尚未配置可用的模型路由中心服务，已自动降级为零 Token 快速计数快照。',
      chief_paused: '> 总助或全部员工当前处于暂停状态，已自动降级为零 Token 快速计数快照。',
      budget_locked: '> 已触发预算上限保护，已自动降级为零 Token 快速计数快照。',
      timeout: '> AI 经营研判生成超时，已自动回退为零 Token 快速计数快照。',
      llm_error: '> AI 经营研判暂时不可用，已自动回退为零 Token 快速计数快照。'
    },
    'zh-Hant': {
      no_model: '> 目前尚未設定可用的模型路由中心服務，已自動降級為零 Token 快速計數快照。',
      chief_paused: '> 總助或全部員工目前處於暫停狀態，已自動降級為零 Token 快速計數快照。',
      budget_locked: '> 已觸發預算上限保護，已自動降級為零 Token 快速計數快照。',
      timeout: '> AI 經營研判產生逾時，已自動回退為零 Token 快速計數快照。',
      llm_error: '> AI 經營研判暫時無法使用，已自動回退為零 Token 快速計數快照。'
    }
  }
  return map[locale][reason]
}
