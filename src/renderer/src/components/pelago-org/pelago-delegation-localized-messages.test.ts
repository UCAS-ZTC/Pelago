import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { formatLocalizedDelegationNote } from './pelago-delegation-localized-messages'

function createZhTranslate(): Translate {
  const map: Record<string, string> = {
    'ztc.org.delegation.systemError.botPaused': '{{bot}} 已被暂停。',
    'ztc.org.delegation.systemError.stalled': '已超过 {{elapsed}} 分钟无进展（超时阈值 {{timeout}} 分钟）。',
    'ztc.org.delegation.systemError.failFastCanceled': '同批任务（{{triggerId}}）触发快速熔断取消：{{reason}}'
  }
  return ((key: string, fallback?: string, opts?: Record<string, unknown>) =>
    (map[key] ?? fallback ?? key).replace(/\{\{(\w+)\}\}/g, (_m, k: string) =>
      String(opts?.[k] ?? '')
    )) as Translate
}

describe('V22-06: formatLocalizedDelegationNote', () => {
  it('localizes paused, stalled, and fail-fast canceled system messages while preserving custom errors', () => {
    const t = createZhTranslate()
    expect(formatLocalizedDelegationNote(t, '慢速调研员 was paused.')).toBe('慢速调研员 已被暂停。')
    expect(formatLocalizedDelegationNote(t, 'Subordinate 质量验证工程师 was paused.')).toBe(
      '质量验证工程师 已被暂停。'
    )
    expect(formatLocalizedDelegationNote(t, 'No progress for 1 minutes (timeout 1m).')).toBe(
      '已超过 1 分钟无进展（超时阈值 1 分钟）。'
    )
    expect(
      formatLocalizedDelegationNote(
        t,
        'Batch fail-fast circuit-breaker triggered by D-119a708a: FAILFAST_CANARY_R1'
      )
    ).toBe('同批任务（D-119a708a）触发快速熔断取消：FAILFAST_CANARY_R1')
    expect(formatLocalizedDelegationNote(t, '上游数据缺失')).toBe('上游数据缺失')
  })
})
