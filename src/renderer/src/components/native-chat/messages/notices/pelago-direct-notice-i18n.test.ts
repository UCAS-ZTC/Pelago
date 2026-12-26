// Unit tests for Pelago Direct turn-notice localization, including W0-01 "(N tools available)" compact mode notices.
import { describe, expect, it } from 'vitest'
import enOverlay from '../../../../../../shared/i18n/pelago-en.json'
import zhOverlay from '../../../../../../shared/i18n/pelago-zh.json'
import zhHantOverlay from '../../../../../../shared/i18n/pelago-zh-Hant.json'
import { localizePelagoDirectTurnNotice } from './pelago-direct-notice-i18n'

function makeTranslator(overlay: Record<string, unknown>) {
  return (key: string, defaultValueOrOptions?: unknown, maybeVars?: Record<string, unknown>) => {
    const vars =
      typeof defaultValueOrOptions === 'object' && defaultValueOrOptions !== null
        ? (defaultValueOrOptions as Record<string, unknown>)
        : maybeVars
    const fallback = typeof defaultValueOrOptions === 'string' ? defaultValueOrOptions : key
    const parts = key.split('.')
    let cursor: unknown = overlay
    for (const part of parts) {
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

describe('localizePelagoDirectTurnNotice (W0-01 compact tools count localization)', () => {
  it('localizes "(37 tools available)" compact mode notices into zh, zh-Hant, and en', () => {
    const rawNotice =
      'Compact tool mode enabled for group/gm (37 tools available): loaded 9 core tools with on-demand expansion.'

    expect(localizePelagoDirectTurnNotice(rawNotice, makeTranslator(zhOverlay) as never)).toBe(
      '已为 group/gm（共 37 个可用工具）启用精简工具模式：首轮加载 9 个核心工具，其余能力按需动态展开。'
    )
    expect(localizePelagoDirectTurnNotice(rawNotice, makeTranslator(zhHantOverlay) as never)).toBe(
      '已為 group/gm（共 37 個可用工具）啟用精簡工具模式：首輪載入 9 個核心工具，其餘能力按需動態展開。'
    )
    expect(localizePelagoDirectTurnNotice(rawNotice, makeTranslator(enOverlay) as never)).toBe(
      rawNotice
    )
  })

  it('continues localizing "(16K context)" compact mode notices across zh, zh-Hant, and en', () => {
    const rawContextNotice =
      'Compact tool mode enabled for bad-502-model (16K context): loaded 9 core tools with on-demand expansion.'

    expect(
      localizePelagoDirectTurnNotice(rawContextNotice, makeTranslator(zhOverlay) as never)
    ).toBe(
      '已为 bad-502-model（16K 上下文）启用精简工具模式：首轮加载 9 个核心工具，其余能力按需动态展开。'
    )
    expect(
      localizePelagoDirectTurnNotice(rawContextNotice, makeTranslator(zhHantOverlay) as never)
    ).toBe(
      '已為 bad-502-model（16K 上下文）啟用精簡工具模式：首輪載入 9 個核心工具，其餘能力按需動態展開。'
    )
    expect(
      localizePelagoDirectTurnNotice(rawContextNotice, makeTranslator(enOverlay) as never)
    ).toBe(rawContextNotice)
  })
})
