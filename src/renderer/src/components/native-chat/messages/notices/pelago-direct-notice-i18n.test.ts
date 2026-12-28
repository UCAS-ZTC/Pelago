// Unit tests for Pelago Direct turn-notice localization, including W0-01 "(N tools available)" compact mode notices.
import { describe, expect, it } from 'vitest'
import enOverlay from '../../../../../../shared/i18n/pelago-en.json'
import zhOverlay from '../../../../../../shared/i18n/pelago-zh.json'
import zhHantOverlay from '../../../../../../shared/i18n/pelago-zh-Hant.json'
import { formatCompactionDividerLabel } from './pelago-direct-compaction-notice-i18n'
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
  it('explains a nonfatal automatic checkpoint failure in all three locales', () => {
    const text = 'The automatic summary could not be saved. This turn can continue, but later turns may need to summarize again.'
    for (const overlay of [enOverlay, zhOverlay, zhHantOverlay]) {
      expect(localizePelagoDirectTurnNotice(text, makeTranslator(overlay) as never))
        .toBe(overlay.pelago.direct.autoSummarySaveFailed)
    }
  })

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
      'AI 一直在重复同样的内容，Pelago 已停止这次回复。请重试，或换一个模型。'
    )
    expect(localizePelagoDirectTurnNotice(runaway, makeTranslator(zhHantOverlay) as never)).toBe(
      'AI 一直在重複同樣的內容，Pelago 已停止這次回覆。請重試，或換一個模型。'
    )
    expect(localizePelagoDirectTurnNotice(runaway, makeTranslator(enOverlay) as never)).toBe(
      'The AI kept repeating itself, so Pelago stopped this reply. Try again or choose another model.'
    )
  })

  it('localizes manual compaction metrics, L1 tool-clearing, compaction-skipped, and persistence-failure notices across en, zh, and zh-Hant', () => {
    const manualMsgs = 'Compacted 14 earlier message(s) (18.2k -> 6.4k tokens, -65%).'
    expect(
      formatCompactionDividerLabel(manualMsgs, '上下文已压缩', makeTranslator(zhOverlay) as never)
    ).toBe('上下文已压缩 · 已压缩 14 条历史消息（18.2k → 6.4k，节省 65%）')
    expect(
      formatCompactionDividerLabel(
        manualMsgs,
        '上下文已壓縮',
        makeTranslator(zhHantOverlay) as never
      )
    ).toBe('上下文已壓縮 · 已壓縮 14 則歷史訊息（18.2k → 6.4k，節省 65%）')
    expect(
      formatCompactionDividerLabel(
        manualMsgs,
        'Context compacted',
        makeTranslator(enOverlay) as never
      )
    ).toBe('Context compacted · 14 earlier messages (18.2k → 6.4k, -65%)')

    const manualTools = 'Cleared 6 earlier tool output(s) (14.5k -> 7.1k tokens, -51%).'
    expect(
      formatCompactionDividerLabel(manualTools, '上下文已压缩', makeTranslator(zhOverlay) as never)
    ).toBe('上下文已压缩 · 已清理 6 条旧工具输出（14.5k → 7.1k，节省 51%）')
    expect(localizePelagoDirectTurnNotice(manualTools, makeTranslator(zhOverlay) as never)).toBe(
      '已清理 6 条旧工具输出（约 14.5k → 7.1k tokens，节省 51%）。'
    )
    expect(
      localizePelagoDirectTurnNotice(manualTools, makeTranslator(zhHantOverlay) as never)
    ).toBe('已清理 6 筆舊工具輸出（約 14.5k → 7.1k tokens，節省 51%）。')

    const inTurnTools = 'Cleared 4 earlier tool output(s) to stay within context limits.'
    expect(
      formatCompactionDividerLabel(inTurnTools, '上下文已压缩', makeTranslator(zhOverlay) as never)
    ).toBe('上下文已压缩 · 已清理 4 条旧工具输出')
    expect(localizePelagoDirectTurnNotice(inTurnTools, makeTranslator(zhOverlay) as never)).toBe(
      '本轮已自动清理更早的 4 条工具输出，以保持在上下文窗口范围内。'
    )

    const skipped = 'Nothing to compact yet — conversation history is already concise.'
    expect(localizePelagoDirectTurnNotice(skipped, makeTranslator(zhOverlay) as never)).toBe(
      '当前对话已足够精简，无需压缩。'
    )
    expect(localizePelagoDirectTurnNotice(skipped, makeTranslator(zhHantOverlay) as never)).toBe(
      '目前對話已足夠精簡，無需壓縮。'
    )

    const failed =
      'Manual compaction could not be persisted; keeping existing conversation context.'
    expect(localizePelagoDirectTurnNotice(failed, makeTranslator(zhOverlay) as never)).toBe(
      '手动压缩结果保存失败，已保留当前对话上下文。'
    )
    expect(localizePelagoDirectTurnNotice(failed, makeTranslator(zhHantOverlay) as never)).toBe(
      '手動壓縮結果儲存失敗，已保留目前對話上下文。'
    )
  })
})

describe('approval wait notice', () => {
  const wait = (action: string, summary: string): string =>
    `Waiting for Founder approval (${action}): ${summary}.`
  const suffix = '。可以在这里的输入框上方直接处理，也可以到首页简报处理。'

  it.each([
    ['exec.vault_proxy', 'Read sensitive credential file .env', '读取受保护的文件 · .env'],
    ['exec.shell', 'Run terminal command: npm install\nnpm test', '执行终端命令 · npm install npm test'],
    ['exec.file_delete', 'Delete file old notes.txt', ' · old notes.txt'],
    ['exec.mcp_tool', 'Send file "a.pdf" via IM (feishu)', '发送文件到 IM · a.pdf'],
    ['exec.shell', 'Start isolated code worker in "app": Fix login', '启动编码任务 · app']
  ])('names a %s request in Chinese', (action, summary, expected) => {
    const text = localizePelagoDirectTurnNotice(
      wait(action, summary),
      makeNestedTranslator(zhOverlay) as never
    )
    expect(text).toContain(`${expected}${suffix}`)
    expect(text).not.toMatch(/Run terminal|Read sensitive|Delete file|Send file|Start isolated/)
  })

  it('keeps only the label when the summary has no known shape', () => {
    expect(
      localizePelagoDirectTurnNotice(
        wait('exec.git_commit', 'Commit code changes in isolated branch'),
        makeNestedTranslator(zhOverlay) as never
      )
    ).not.toContain('Commit code')
  })
})

/** Action labels are stored under dotted leaf keys (`ztc.org.actions` -> `exec.shell`). */
function makeNestedTranslator(overlay: Record<string, unknown>) {
  const actions = (overlay as { ztc: { org: { actions: Record<string, string> } } }).ztc.org.actions
  const base = makeTranslator(overlay)
  return (key: string, fallback?: unknown, vars?: Record<string, unknown>) =>
    key.startsWith('ztc.org.actions.')
      ? (actions[key.slice('ztc.org.actions.'.length)] ?? key)
      : base(key, fallback, vars)
}

describe('busy model service retry notice', () => {
  it('is shown in the chat language', () => {
    expect(
      localizePelagoDirectTurnNotice(
        'The model service is busy (HTTP 502); trying again (1/2).',
        makeTranslator(zhOverlay) as never
      )
    ).toBe('模型服务繁忙（HTTP 502），正在自动重试（1/2）。')
  })
})

describe('model stand-in notice', () => {
  it('names both models in the chat language', () => {
    expect(
      localizePelagoDirectTurnNotice(
        'The chosen model mine/big is not available right now; this chat uses other/group/small instead.',
        makeTranslator(zhOverlay) as never
      )
    ).toBe(
      '指定的模型 mine/big 当前不可用，本对话改用 other/group/small。请到模型路由中心检查它的网关。'
    )
  })
})

describe('dropped connection retry notice', () => {
  it('is shown in the chat language', () => {
    expect(
      localizePelagoDirectTurnNotice(
        'Model connection dropped before a reply arrived; trying again (1/2).',
        makeTranslator(zhOverlay) as never
      )
    ).toBe('模型连接在回复之前断开，正在自动重试（1/2）。')
  })
})
