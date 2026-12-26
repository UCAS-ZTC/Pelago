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

  it('localizes W1-04 background-promotion turn notices and W1-02 runaway_tool_args across zh, zh-Hant, and en', () => {
    const promoted =
      'Promoted run_shell(pnpm test) to background job bg_440d55ab to handle your new steering message.'
    expect(localizePelagoDirectTurnNotice(promoted, makeTranslator(zhOverlay) as never)).toBe(
      '已将 run_shell(pnpm test) 转为后台任务 bg_440d55ab 继续运行，优先响应你的新指令。'
    )
    expect(localizePelagoDirectTurnNotice(promoted, makeTranslator(zhHantOverlay) as never)).toBe(
      '已將 run_shell(pnpm test) 轉為背景任務 bg_440d55ab 繼續執行，優先回應你的新指令。'
    )
    expect(localizePelagoDirectTurnNotice(promoted, makeTranslator(enOverlay) as never)).toBe(
      promoted
    )

    const completed = 'Background job bg_440d55ab (run_shell(pnpm test)) completed.'
    expect(localizePelagoDirectTurnNotice(completed, makeTranslator(zhOverlay) as never)).toBe(
      '后台任务 bg_440d55ab（run_shell(pnpm test)）已完成。'
    )
    expect(localizePelagoDirectTurnNotice(completed, makeTranslator(zhHantOverlay) as never)).toBe(
      '背景任務 bg_440d55ab（run_shell(pnpm test)）已完成。'
    )
    expect(localizePelagoDirectTurnNotice(completed, makeTranslator(enOverlay) as never)).toBe(
      completed
    )

    const failed = 'Background job bg_99aabbcc (web_fetch(https://example.com)) failed.'
    expect(localizePelagoDirectTurnNotice(failed, makeTranslator(zhOverlay) as never)).toBe(
      '后台任务 bg_99aabbcc（web_fetch(https://example.com)）执行失败。'
    )
    expect(localizePelagoDirectTurnNotice(failed, makeTranslator(zhHantOverlay) as never)).toBe(
      '背景任務 bg_99aabbcc（web_fetch(https://example.com)）執行失敗。'
    )

    const runaway =
      'runaway_tool_args: Tool call "write_file" arguments degenerated into "loop " repeated across 16384 characters; stream aborted by runaway circuit breaker.'
    expect(localizePelagoDirectTurnNotice(runaway, makeTranslator(zhOverlay) as never)).toBe(
      '工具调用参数陷入重复循环，已自动熔断中止 — 请重试或切换模型。'
    )
    expect(localizePelagoDirectTurnNotice(runaway, makeTranslator(zhHantOverlay) as never)).toBe(
      '工具呼叫參數陷入重複迴圈，已自動熔斷中止 — 請重試或切換模型。'
    )
    expect(localizePelagoDirectTurnNotice(runaway, makeTranslator(enOverlay) as never)).toBe(
      'Tool arguments degenerated into a repetitive loop and were stopped automatically — please retry.'
    )
  })
})
