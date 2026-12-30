import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { formatUnifiedRunDuration } from './UnifiedRunOutcomeCell'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the default text is used here
const t = ((_key: string, words: string) => words) as unknown as Translate

describe('how long a run took', () => {
  it.each([
    [400, '<1s', '<1\u79d2'],
    [8_000, '8s', '8\u79d2'],
    [255_000, '4m 15s', '4\u5206\u949f 15\u79d2'],
    [240_000, '4m', '4\u5206\u949f'],
    [3_600_000, '1h', '1\u5c0f\u65f6'],
    [5_400_000, '1h 30m', '1\u5c0f\u65f6 30\u5206\u949f']
  ])('%i ms', (ms, en, zh) => {
    expect(formatUnifiedRunDuration(ms, t, 'en')).toBe(en)
    expect(formatUnifiedRunDuration(ms, t, 'zh-CN')).toBe(zh)
  })
  it('has no time for a run that did not start', () => {
    expect(formatUnifiedRunDuration(null, t, 'en')).toBe('\u2014')
  })
})
