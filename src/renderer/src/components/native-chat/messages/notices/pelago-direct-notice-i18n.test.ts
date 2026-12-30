// Unit tests for Pelago Direct turn-notice localization, including W0-01 "(N tools available)" compact mode notices.
import { describe, expect, it } from 'vitest'
import enOverlay from '../../../../../../shared/i18n/pelago-en.json'
import zhOverlay from '../../../../../../shared/i18n/pelago-zh.json'
import zhHantOverlay from '../../../../../../shared/i18n/pelago-zh-Hant.json'
import { describeApprovalWaitNotice } from './pelago-approval-wait-notice-i18n'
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

  it('localizes oversized file no-undo warning across all three locales', () => {
    const text = 'This file is too large to back up; changing it cannot be undone.'
    expect(localizePelagoDirectTurnNotice(text, makeTranslator(enOverlay) as never)).toBe(
      enOverlay.ztc.org.proposals.impactFileTooLargeNoUndo
    )
    expect(localizePelagoDirectTurnNotice(text, makeTranslator(zhOverlay) as never)).toBe(
      '\u8fd9\u4e2a\u6587\u4ef6\u592a\u5927\uff0c\u6539\u4e86\u4e0d\u80fd\u64a4\u9500\u3002'
    )
    expect(localizePelagoDirectTurnNotice(text, makeTranslator(zhHantOverlay) as never)).toBe(
      zhHantOverlay.ztc.org.proposals.impactFileTooLargeNoUndo
    )
  })

  it('localizes "(37 tools available)" compact mode notices into zh, zh-Hant, and en', () => {
    const rawNotice =
      'Compact tool mode enabled for group/gm (37 tools available): loaded 9 core tools with on-demand expansion.'

    expect(localizePelagoDirectTurnNotice(rawNotice, makeTranslator(zhOverlay) as never)).toBe(
      '工具共有 37 个，先给 group/gm 最常用的 9 个，需要时再加。'
    )
    expect(localizePelagoDirectTurnNotice(rawNotice, makeTranslator(zhHantOverlay) as never)).toBe(
      '工具共有 37 個，先給 group/gm 最常用的 9 個，需要時再加。'
    )
    expect(localizePelagoDirectTurnNotice(rawNotice, makeTranslator(enOverlay) as never)).toBe(
      'There are 37 tools, so group/gm starts with the 9 most used ones and gets others when needed.'
    )
  })

  it('continues localizing "(16K context)" compact mode notices across zh, zh-Hant, and en', () => {
    const rawContextNotice =
      'Compact tool mode enabled for bad-502-model (16K context): loaded 9 core tools with on-demand expansion.'

    expect(
      localizePelagoDirectTurnNotice(rawContextNotice, makeTranslator(zhOverlay) as never)
    ).toBe(
      'bad-502-model 一次能读的内容较少（16K），先给它最常用的 9 个工具，需要时再加。'
    )
    expect(
      localizePelagoDirectTurnNotice(rawContextNotice, makeTranslator(zhHantOverlay) as never)
    ).toBe(
      'bad-502-model 一次能讀的內容較少（16K），先給它最常用的 9 個工具，需要時再加。'
    )
    expect(
      localizePelagoDirectTurnNotice(rawContextNotice, makeTranslator(enOverlay) as never)
    ).toBe(
      'bad-502-model can only read 16K at a time, so it starts with its 9 most used tools and gets others when needed.'
    )
  })

  it('localizes W1-04 background-promotion turn notices and W1-02 runaway_tool_args across zh, zh-Hant, and en', () => {
    const promoted =
      'Promoted run_shell(pnpm test) to background job bg_440d55ab to handle your new steering message.'
    expect(localizePelagoDirectTurnNotice(promoted, makeTranslator(zhOverlay) as never)).toBe(
      '“pnpm test”转到后台继续运行，先回应你的新消息。'
    )
    expect(localizePelagoDirectTurnNotice(promoted, makeTranslator(zhHantOverlay) as never)).toBe(
      '「pnpm test」轉到背景繼續執行，先回應你的新訊息。'
    )
    expect(localizePelagoDirectTurnNotice(promoted, makeTranslator(enOverlay) as never)).toBe(
      '\u201cpnpm test\u201d goes on in the background, so your new message can be answered.'
    )

    const completed = 'Background job bg_440d55ab (run_shell(pnpm test)) completed.'
    expect(localizePelagoDirectTurnNotice(completed, makeTranslator(zhOverlay) as never)).toBe(
      '后台运行的“pnpm test”已完成。'
    )
    expect(localizePelagoDirectTurnNotice(completed, makeTranslator(zhHantOverlay) as never)).toBe(
      '背景執行的「pnpm test」已完成。'
    )
    expect(localizePelagoDirectTurnNotice(completed, makeTranslator(enOverlay) as never)).toBe(
      '\u201cpnpm test\u201d finished in the background.'
    )

    const failed = 'Background job bg_99aabbcc (web_fetch(https://example.com)) failed.'
    expect(localizePelagoDirectTurnNotice(failed, makeTranslator(zhOverlay) as never)).toBe(
      '后台运行的“https://example.com”失败了。'
    )
    expect(localizePelagoDirectTurnNotice(failed, makeTranslator(zhHantOverlay) as never)).toBe(
      '背景執行的「https://example.com」失敗了。'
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
      '已清理 6 条旧的工具结果（占用从约 14.5k 减到 7.1k，省下 51%）。'
    )
    expect(
      localizePelagoDirectTurnNotice(manualTools, makeTranslator(zhHantOverlay) as never)
    ).toBe('已清理 6 筆舊的工具結果（占用從約 14.5k 減到 7.1k，省下 51%）。')

    const inTurnTools = 'Cleared 4 earlier tool output(s) to stay within context limits.'
    expect(
      formatCompactionDividerLabel(inTurnTools, '上下文已压缩', makeTranslator(zhOverlay) as never)
    ).toBe('上下文已压缩 · 已清理 4 条旧工具输出')
    expect(localizePelagoDirectTurnNotice(inTurnTools, makeTranslator(zhOverlay) as never)).toBe(
      '对话太长，已自动清理较早的 4 条工具结果。'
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
      '整理对话没有保存成功，原来的对话内容都还在。'
    )
    expect(localizePelagoDirectTurnNotice(failed, makeTranslator(zhHantOverlay) as never)).toBe(
      '整理對話沒有儲存成功，原來的對話內容都還在。'
    )
  })
})

describe('approval wait notice', () => {
  const wait = (action: string, summary: string): string =>
    `Waiting for Founder approval (${action}): ${summary}.`
  const suffix = '。'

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

  it('renders approved and rejected notices once decided, including optional approver name', () => {
    const rawWait = wait('exec.shell', 'Run terminal command: npm test')
    const rawManagerWait =
      'Waiting for manager "测试主管" to approve (exec.shell): Run terminal command: npm test.'

    // Pending stays unchanged.
    expect(
      localizePelagoDirectTurnNotice(rawWait, makeNestedTranslator(zhOverlay) as never, {
        state: 'waiting'
      })
    ).toBe('这一步需要你批准：执行终端命令 · npm test。')
    expect(
      localizePelagoDirectTurnNotice(rawManagerWait, makeNestedTranslator(zhOverlay) as never, {
        state: 'waiting'
      })
    ).toBe('已请 测试主管 审批这一步：执行终端命令 · npm test。')

    // Approved / rejected by owner (even if originally asked a manager).
    expect(
      localizePelagoDirectTurnNotice(rawWait, makeNestedTranslator(zhOverlay) as never, {
        state: 'approved'
      })
    ).toBe('已批准：执行终端命令 · npm test。')
    expect(
      localizePelagoDirectTurnNotice(rawManagerWait, makeNestedTranslator(zhOverlay) as never, {
        state: 'rejected'
      })
    ).toBe('已拒绝：执行终端命令 · npm test。')
    expect(
      localizePelagoDirectTurnNotice(rawWait, makeNestedTranslator(zhHantOverlay) as never, {
        state: 'rejected'
      })
    ).toBe('已拒絕：執行終端命令 · npm test。')
    expect(
      localizePelagoDirectTurnNotice(rawWait, makeNestedTranslator(enOverlay) as never, {
        state: 'approved'
      })
    ).toBe('Approved: Run Terminal Command · npm test.')

    // Approved / rejected by named manager.
    expect(
      localizePelagoDirectTurnNotice(rawManagerWait, makeNestedTranslator(zhOverlay) as never, {
        state: 'approved',
        deciderName: '测试主管'
      })
    ).toBe('测试主管已批准：执行终端命令 · npm test。')
    expect(
      localizePelagoDirectTurnNotice(rawManagerWait, makeNestedTranslator(zhHantOverlay) as never, {
        state: 'rejected',
        deciderName: '測試主管'
      })
    ).toBe('測試主管已拒絕：執行終端命令 · npm test。')
    expect(
      localizePelagoDirectTurnNotice(rawManagerWait, makeNestedTranslator(enOverlay) as never, {
        state: 'approved',
        deciderName: 'Lead'
      })
    ).toBe('Lead approved: Run Terminal Command · npm test.')

    // Standalone appended outcome fallback text also localizes cleanly.
    expect(
      localizePelagoDirectTurnNotice(
        'Approved by "测试主管" (exec.shell): Run terminal command: npm test.',
        makeNestedTranslator(zhOverlay) as never
      )
    ).toBe('测试主管已批准：执行终端命令 · npm test。')

    // A2A approval wait notice turns into approved/rejected once decided.
    const a2aWait =
      'Waiting for Founder approval before delegating to external A2A peer "Partner" (sync). Check Home Briefing, Org Governance, or IM.'
    expect(
      localizePelagoDirectTurnNotice(a2aWait, makeNestedTranslator(zhOverlay) as never, {
        state: 'approved'
      })
    ).toBe('已批准：把工作交给外部团队 · Partner (sync)。')
  })

  it('shows purpose instead of raw shell command when provided, and exposes the command separately for hover/expand', () => {
    const rawWait = wait('exec.shell', 'Run terminal command: python -c "import zipfile, sys"')
    const rawMgrWait =
      'Waiting for manager "测试主管" to approve (exec.shell): Run terminal command: python -c "import zipfile, sys".'
    const rawStandaloneApproved =
      'Approved (exec.shell): Run terminal command: python -c "import zipfile, sys".'
    const zhT = makeNestedTranslator(zhOverlay) as never
    const hantT = makeNestedTranslator(zhHantOverlay) as never
    const enT = makeNestedTranslator(enOverlay) as never

    expect(
      describeApprovalWaitNotice(rawWait, zhT, {
        state: 'waiting',
        purpose: '检查表格里的合计对不对。'
      })
    ).toEqual({
      text: '这一步需要你批准：检查表格里的合计对不对。',
      command: 'python -c "import zipfile, sys"'
    })

    expect(
      localizePelagoDirectTurnNotice(rawMgrWait, zhT, {
        state: 'waiting',
        purpose: '检查表格里的合计对不对'
      })
    ).toBe('已请 测试主管 审批这一步：检查表格里的合计对不对。')

    expect(
      localizePelagoDirectTurnNotice(rawWait, zhT, {
        state: 'approved',
        purpose: '检查表格里的合计对不对'
      })
    ).toBe('已批准：检查表格里的合计对不对。')

    expect(
      localizePelagoDirectTurnNotice(rawWait, hantT, {
        state: 'rejected',
        purpose: '檢查表格裡的合計對不對'
      })
    ).toBe('已拒絕：檢查表格裡的合計對不對。')

    expect(
      localizePelagoDirectTurnNotice(rawMgrWait, enT, {
        state: 'approved',
        deciderName: 'Lead',
        purpose: 'Check that the totals in your table are right.'
      })
    ).toBe('Lead approved: Check that the totals in your table are right.')

    expect(
      describeApprovalWaitNotice(rawStandaloneApproved, zhT, {
        state: 'approved',
        purpose: '检查表格里的合计对不对'
      })
    ).toEqual({
      text: '已批准：检查表格里的合计对不对。',
      command: 'python -c "import zipfile, sys"'
    })

    // Without purpose, existing display is preserved and no hidden command is extracted.
    expect(describeApprovalWaitNotice(rawWait, zhT, { state: 'waiting' })).toEqual({
      text: '这一步需要你批准：执行终端命令 · python -c "import zipfile, sys"。'
    })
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

describe('a turn that went in circles', () => {
  it('says why it was stopped in the chat language', () => {
    expect(
      localizePelagoDirectTurnNotice(
        'Stopped: the same thing was asked for again and again, and nothing new came of it.',
        makeTranslator(zhOverlay) as never
      )
    ).toBe('已停下：一直在重复查同一样东西，没有得到新内容。')
  })
})

describe('cut answer notice', () => {
  it('says in the chat language that the answer goes on', () => {
    expect(
      localizePelagoDirectTurnNotice(
        'Model connection dropped in the middle of the reply; trying again (1/2).',
        makeTranslator(zhOverlay) as never
      )
    ).toBe('模型连接在回复中途断开，正在接着往下说（1/2）。')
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
      '你选的模型 mine/big 现在用不了，这个聊天先改用 other/group/small。可以在「模型路由中心」检查它的连接。'
    )
  })

  it('says that no model is left in the chat language', () => {
    expect(
      localizePelagoDirectTurnNotice(
        'The chosen model mine/big is switched off or has no key, and no other model can take over.',
        makeTranslator(zhOverlay) as never
      )
    ).toBe(
      '你选的模型 mine/big 已停用或没有密钥，也没有别的模型能接替。请在「模型路由中心」启用它，或给这个员工换一个模型。'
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

describe('vision capability probe notices', () => {
  it('localizes checking and unsupported notices across en, zh, and zh-Hant', () => {
    const checking = 'Checking if this model can read images...'
    expect(localizePelagoDirectTurnNotice(checking, makeTranslator(enOverlay) as never)).toBe(
      enOverlay.pelago.direct.visionProbeChecking
    )
    expect(localizePelagoDirectTurnNotice(checking, makeTranslator(zhOverlay) as never)).toBe(
      zhOverlay.pelago.direct.visionProbeChecking
    )
    expect(localizePelagoDirectTurnNotice(checking, makeTranslator(zhHantOverlay) as never)).toBe(
      zhHantOverlay.pelago.direct.visionProbeChecking
    )

    const unsupported =
      'This model cannot read images, so a text description was used instead. You can switch to a model that supports images.'
    expect(localizePelagoDirectTurnNotice(unsupported, makeTranslator(enOverlay) as never)).toBe(
      enOverlay.pelago.direct.visionProbeUnsupported
    )
    expect(localizePelagoDirectTurnNotice(unsupported, makeTranslator(zhOverlay) as never)).toBe(
      zhOverlay.pelago.direct.visionProbeUnsupported
    )
    expect(localizePelagoDirectTurnNotice(unsupported, makeTranslator(zhHantOverlay) as never)).toBe(
      zhHantOverlay.pelago.direct.visionProbeUnsupported
    )
  })
})
