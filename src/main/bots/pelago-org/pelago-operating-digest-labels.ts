// The language of the host's briefings, and why a briefing has no AI summary.
import type {
  PelagoDigestFallbackReason,
  PelagoDigestLocale
} from '../../../shared/ztc-bots/pelago-operating-digest-rpc'

export function normalizeHostDigestLocale(raw: string | null | undefined): PelagoDigestLocale {
  const normalized = (raw ?? '').trim().toLowerCase()
  if (normalized.startsWith('zh')) {
    if (normalized.includes('hans')) {
      return 'zh'
    }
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

export function formatDigestFallbackNote(
  locale: PelagoDigestLocale,
  reason: PelagoDigestFallbackReason
): string {
  const map: Record<PelagoDigestLocale, Record<PelagoDigestFallbackReason, string>> = {
    en: {
      no_model:
        '> The AI summary was skipped because no AI model is connected yet. The numbers are complete.',
      chief_paused:
        '> The AI summary was skipped because the Chief of Staff or all employees are paused. The numbers are complete.',
      budget_locked:
        '> The AI summary was skipped because the spending limit is reached. The numbers are complete.',
      timeout: '> The AI summary took too long and was left out. The numbers are complete.',
      llm_error: '> The AI summary could not be written this time. The numbers are complete.'
    },
    zh: {
      no_model: '> 还没有接入可用的 AI 模型，所以这次没有 AI 总结。数字是完整的。',
      chief_paused: '> 总助或全部员工已暂停，所以这次没有 AI 总结。数字是完整的。',
      budget_locked: '> 已达到成本上限，所以这次没有 AI 总结。数字是完整的。',
      timeout: '> AI 总结用时过长，这次没有写出来。数字是完整的。',
      llm_error: '> AI 总结这次没有写成。数字是完整的。'
    },
    'zh-Hant': {
      no_model: '> 還沒有接入可用的 AI 模型，所以這次沒有 AI 總結。數字是完整的。',
      chief_paused: '> 總助或全部員工已暫停，所以這次沒有 AI 總結。數字是完整的。',
      budget_locked: '> 已達到成本上限，所以這次沒有 AI 總結。數字是完整的。',
      timeout: '> AI 總結用時過長，這次沒有寫出來。數字是完整的。',
      llm_error: '> AI 總結這次沒有寫成。數字是完整的。'
    }
  }
  return map[locale][reason]
}
