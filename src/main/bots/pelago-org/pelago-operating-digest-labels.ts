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
    ? '仅数字汇总'
    : locale === 'zh-Hant'
      ? '僅數字彙總'
      : 'Numbers only'
}

export function getLocalizedHostDigestLabels(locale: PelagoDigestLocale): Partial<PelagoDigestLabels> {
  if (locale === 'zh') {
    return {
      dailyTitle: '每日经营简报',
      weeklyTitle: '每周经营复盘',
      dailyWindow: '近 24 小时',
      weeklyWindow: '近 7 天',
      subtitlePrefix: '快速快照',
      emptyWindowNote: '本时段暂无运行记录，所有指标保持真实零值；可以先试一个现成的工作流程，或给总裁助理安排一件事。',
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
      emptyWindowNote: '本時段尚無執行紀錄，所有指標保持真實零值；可以先試一個現成的工作流程，或給總裁助理安排一件事。',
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
        '> The AI summary was skipped because no AI model is connected yet. The numbers below are complete.',
      chief_paused:
        '> The AI summary was skipped because the Chief of Staff or all employees are paused. The numbers below are complete.',
      budget_locked:
        '> The AI summary was skipped because the spending limit is reached. The numbers below are complete.',
      timeout: '> The AI summary took too long and was left out. The numbers below are complete.',
      llm_error: '> The AI summary could not be written this time. The numbers below are complete.'
    },
    zh: {
      no_model: '> 还没有接入可用的 AI 模型，所以这次没有 AI 总结。下面的数字是完整的。',
      chief_paused: '> 总助或全部员工已暂停，所以这次没有 AI 总结。下面的数字是完整的。',
      budget_locked: '> 已达到花费上限，所以这次没有 AI 总结。下面的数字是完整的。',
      timeout: '> AI 总结用时过长，这次没有写出来。下面的数字是完整的。',
      llm_error: '> AI 总结这次没有写成。下面的数字是完整的。'
    },
    'zh-Hant': {
      no_model: '> 還沒有接入可用的 AI 模型，所以這次沒有 AI 總結。下面的數字是完整的。',
      chief_paused: '> 總助或全部員工已暫停，所以這次沒有 AI 總結。下面的數字是完整的。',
      budget_locked: '> 已達到花費上限，所以這次沒有 AI 總結。下面的數字是完整的。',
      timeout: '> AI 總結用時過長，這次沒有寫出來。下面的數字是完整的。',
      llm_error: '> AI 總結這次沒有寫成。下面的數字是完整的。'
    }
  }
  return map[locale][reason]
}
