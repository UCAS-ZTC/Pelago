import { describe, expect, it } from 'vitest'
import enOverlay from '../../../shared/i18n/pelago-en.json'
import zhHantOverlay from '../../../shared/i18n/pelago-zh-Hant.json'
import zhOverlay from '../../../shared/i18n/pelago-zh.json'
import type { FinopsTierShare } from '@/components/pelago-org/use-pelago-finops-preview'
import {
  formatEmployeeFinopsMixLine,
  formatEmployeeFinopsTierLabel
} from './pelago-employee-finops-copy'

function makeTranslator(overlay: Record<string, unknown>) {
  return (key: string, defaultValueOrOptions?: unknown, maybeVars?: Record<string, unknown>) => {
    const vars =
      typeof defaultValueOrOptions === 'object' && defaultValueOrOptions !== null
        ? (defaultValueOrOptions as Record<string, unknown>)
        : maybeVars
    const fallback = typeof defaultValueOrOptions === 'string' ? defaultValueOrOptions : key
    let cursor: unknown = overlay
    for (const part of key.split('.')) {
      cursor =
        cursor && typeof cursor === 'object' && part in cursor
          ? (cursor as Record<string, unknown>)[part]
          : undefined
    }
    const template = typeof cursor === 'string' ? cursor : fallback
    if (!vars) {
      return template
    }
    return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
      vars[name] === undefined ? '' : String(vars[name])
    )
  }
}

const share = (tier: FinopsTierShare['tier'], calls: number, pct: number, label = `${pct}%`): FinopsTierShare => ({
  tier,
  calls,
  pct,
  label
})

describe('formatEmployeeFinopsMixLine', () => {
  it('returns null when there is no tier usage data', () => {
    const t = makeTranslator(zhOverlay) as never
    expect(formatEmployeeFinopsMixLine([], t)).toBeNull()
    expect(
      formatEmployeeFinopsMixLine([share('economy', 0, 0), share('balanced', 0, 0)], t)
    ).toBeNull()
  })

  it('uses plain language for 100% cost-saving models across en, zh, and zh-Hant', () => {
    const shares = [share('economy', 10, 100), share('balanced', 0, 0), share('frontier', 0, 0)]
    expect(formatEmployeeFinopsMixLine(shares, makeTranslator(enOverlay) as never)).toBe(
      'All on cost-saving models'
    )
    expect(formatEmployeeFinopsMixLine(shares, makeTranslator(zhOverlay) as never)).toBe(
      '全部用的是省钱的模型'
    )
    expect(formatEmployeeFinopsMixLine(shares, makeTranslator(zhHantOverlay) as never)).toBe(
      '全部用的是省錢的模型'
    )
  })

  it('uses plain language for mixed shares including <1% economy and non-economy mixes', () => {
    const eightyEco = [share('economy', 8, 80), share('balanced', 2, 20), share('frontier', 0, 0)]
    expect(formatEmployeeFinopsMixLine(eightyEco, makeTranslator(enOverlay) as never)).toBe(
      'About 80% on cost-saving models'
    )
    expect(formatEmployeeFinopsMixLine(eightyEco, makeTranslator(zhOverlay) as never)).toBe(
      '约 80% 用的是省钱的模型'
    )
    expect(formatEmployeeFinopsMixLine(eightyEco, makeTranslator(zhHantOverlay) as never)).toBe(
      '約 80% 用的是省錢的模型'
    )

    const tinyEco = [share('economy', 1, 0, '<1%'), share('frontier', 200, 100)]
    expect(formatEmployeeFinopsMixLine(tinyEco, makeTranslator(zhOverlay) as never)).toBe(
      '不到 1% 用的是省钱的模型'
    )
    expect(formatEmployeeFinopsMixLine(tinyEco, makeTranslator(enOverlay) as never)).toBe(
      'Under 1% on cost-saving models'
    )

    const allFrontier = [share('economy', 0, 0), share('balanced', 0, 0), share('frontier', 5, 100)]
    expect(formatEmployeeFinopsMixLine(allFrontier, makeTranslator(zhOverlay) as never)).toBe(
      '全部用的是更强的模型'
    )

    const balAndFront = [share('economy', 0, 0), share('balanced', 7, 70), share('frontier', 3, 30)]
    expect(formatEmployeeFinopsMixLine(balAndFront, makeTranslator(zhOverlay) as never)).toBe(
      '约 70% 用的是均衡的模型'
    )
  })

  it('localizes plain tier labels without jargon or 便宜', () => {
    const zh = makeTranslator(zhOverlay) as never
    for (const tier of ['economy', 'balanced', 'frontier'] as const) {
      const label = formatEmployeeFinopsTierLabel(tier, zh)
      expect(label).not.toContain('便宜')
      expect(label).not.toContain('经济档')
    }
  })
})
