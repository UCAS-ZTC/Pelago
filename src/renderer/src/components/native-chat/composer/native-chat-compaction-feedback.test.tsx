// @vitest-environment happy-dom
// Unit tests for manual compaction live settlement observation, result toasts across harnesses, and session-switch/timeout cleanup.
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION } from '../../../../../shared/agent-session/conversation-context/agent-session-compaction'
import type { StructuredAgentContextUsage } from '../../../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import enOverlay from '../../../../../shared/i18n/pelago-en.json'
import zhOverlay from '../../../../../shared/i18n/pelago-zh.json'
import zhHantOverlay from '../../../../../shared/i18n/pelago-zh-Hant.json'
import {
  detectCompactionSettlement,
  formatCompactionResultToast
} from './native-chat-compaction-feedback'
import { useNativeChatComposerLoopClosure } from './use-native-chat-composer-loop-closure'
import type { NativeChatStructuredComposerTransport } from './submit/native-chat-structured-composer-transport'

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    loading: vi.fn(() => 'toast-compact-1'),
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn()
  }
}))

vi.mock('sonner', () => ({ toast: toastMock }))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => makeTranslator(zhOverlay)
}))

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

function makeStatusItem(
  sequence: number,
  body: Record<string, unknown>,
  itemId = `status-${sequence}`,
  turnScope?: AgentJournalRenderItem['turnScope']
): AgentJournalRenderItem {
  return {
    itemId,
    revision: 1,
    sequence,
    observedAt: 1000 + sequence,
    ...(turnScope ? { turnScope } : {}),
    body: { kind: 'status', ...body } as never
  }
}

function makeTurnItem(
  sequence: number,
  body: Record<string, unknown>,
  itemId = `turn-${sequence}`
): AgentJournalRenderItem {
  return {
    itemId,
    revision: 1,
    sequence,
    observedAt: 1000 + sequence,
    body: { kind: 'turn', ...body } as never
  }
}

function makeTransport(
  overrides: Partial<NativeChatStructuredComposerTransport> = {}
): NativeChatStructuredComposerTransport {
  return {
    sessionId: 'sess-1',
    runtime: 'local',
    runtimeEnvironmentId: null,
    conversationCommands: ['compact'],
    dispatchCommand: vi.fn(async () => ({ handled: true, accepted: true, error: null })),
    capturePresentation: vi.fn(),
    send: vi.fn(() => true),
    optionsSurface: {} as never,
    optionSnapshot: [],
    onError: vi.fn(),
    liveJournalItems: [],
    contextUsage: null,
    ...overrides
  }
}

describe('native-chat-compaction-feedback (detection & 3-locale toast formatting)', () => {
  it('formats Pelago Direct message & tool-clearing metrics and external CLI usage across en, zh, and zh-Hant', () => {
    const msgSettlement = detectCompactionSettlement(
      [
        makeStatusItem(5, {
          text: 'Compacted 14 earlier message(s) (18.2k -> 6.4k tokens, -65%).',
          tone: 'neutral',
          presentation: 'compaction'
        })
      ],
      4
    )
    expect(msgSettlement?.kind).toBe('compacted')
    expect(
      formatCompactionResultToast(msgSettlement!, null, makeTranslator(zhOverlay) as never)
    ).toEqual({
      variant: 'success',
      message: '上下文压缩完成：已压缩 14 条历史消息（约 18.2k → 6.4k tokens，节省 65%）'
    })
    expect(
      formatCompactionResultToast(msgSettlement!, null, makeTranslator(zhHantOverlay) as never)
    ).toEqual({
      variant: 'success',
      message: '上下文壓縮完成：已壓縮 14 則歷史訊息（約 18.2k → 6.4k tokens，節省 65%）'
    })
    expect(
      formatCompactionResultToast(msgSettlement!, null, makeTranslator(enOverlay) as never)
    ).toEqual({
      variant: 'success',
      message: 'Context compacted: 14 earlier message(s) (~18.2k → 6.4k tokens, -65%).'
    })

    const toolSettlement = detectCompactionSettlement(
      [
        makeStatusItem(6, {
          text: 'Cleared 6 earlier tool output(s) (14.5k -> 7.1k tokens, -51%).',
          tone: 'neutral',
          presentation: 'compaction'
        })
      ],
      5
    )
    expect(
      formatCompactionResultToast(toolSettlement!, null, makeTranslator(zhOverlay) as never)
    ).toEqual({
      variant: 'success',
      message: '上下文压缩完成：已清理 6 条旧工具输出（约 14.5k → 7.1k tokens，节省 51%）'
    })

    // External CLI (Claude/Codex/Antigravity) without detailed metrics, with & without contextUsage.
    const extSettlement = detectCompactionSettlement(
      [makeStatusItem(7, { text: 'Context compacted', presentation: 'compaction' })],
      6
    )
    const usage: StructuredAgentContextUsage = {
      usedTokens: 24_500,
      windowTokens: 200_000,
      percentage: 12,
      estimated: true,
      categories: []
    }
    expect(
      formatCompactionResultToast(extSettlement!, usage, makeTranslator(zhOverlay) as never)
    ).toEqual({
      variant: 'success',
      message: '上下文压缩完成（当前约 24.5k / 200k，12%）。'
    })
    expect(
      formatCompactionResultToast(extSettlement!, null, makeTranslator(zhOverlay) as never)
    ).toEqual({
      variant: 'success',
      message: '上下文压缩完成。'
    })
  })

  it('detects skipped and failed settlements without false-positive triggers from older rows', () => {
    const oldCompaction = makeStatusItem(2, {
      text: 'Context compacted',
      presentation: 'compaction'
    })
    expect(detectCompactionSettlement([oldCompaction], 2)).toBeNull()

    const skipped = detectCompactionSettlement(
      [
        oldCompaction,
        makeStatusItem(3, {
          text: 'Nothing to compact yet — conversation history is already concise.',
          tone: 'warning',
          presentation: AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION
        })
      ],
      2
    )
    expect(skipped?.kind).toBe('skipped')
    expect(
      formatCompactionResultToast(skipped!, null, makeTranslator(zhOverlay) as never)
    ).toEqual({
      variant: 'info',
      message: '当前对话已足够精简，无需压缩。'
    })

    const failed = detectCompactionSettlement(
      [
        makeStatusItem(4, {
          text: 'Manual compaction could not be persisted; keeping existing conversation context.',
          tone: 'error'
        })
      ],
      3
    )
    expect(failed?.kind).toBe('failed')
    expect(
      formatCompactionResultToast(failed!, null, makeTranslator(zhOverlay) as never)
    ).toEqual({
      variant: 'error',
      message: '上下文压缩失败：手动压缩结果保存失败，已保留当前对话上下文。'
    })
  })

  it('settles Pi manual /compact on turn.end success and warning/compaction-skipped status rows', () => {
    const piSuccess = detectCompactionSettlement(
      [
        makeTurnItem(
          10,
          { turnId: 'compact:pi-1', state: 'completed', outcome: 'success' },
          'turn-pi-compact-1'
        )
      ],
      9
    )
    expect(piSuccess).toEqual({
      kind: 'compacted',
      text: '',
      sequence: 10,
      itemId: 'turn-pi-compact-1'
    })
    expect(
      formatCompactionResultToast(piSuccess!, null, makeTranslator(zhOverlay) as never)
    ).toEqual({
      variant: 'success',
      message: '上下文压缩完成。'
    })

    // Pi skipped with AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION wins over turn.end(success).
    const piSkippedTagged = detectCompactionSettlement(
      [
        makeStatusItem(
          11,
          {
            text: 'Nothing to compact (session too small)',
            tone: 'warning',
            presentation: AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION
          },
          'status-pi-skip-1',
          { kind: 'turn', turnItemId: 'turn-pi-compact-2' }
        ),
        makeTurnItem(
          12,
          { turnId: 'compact:pi-2', state: 'completed', outcome: 'success' },
          'turn-pi-compact-2'
        )
      ],
      10
    )
    expect(piSkippedTagged?.kind).toBe('skipped')
    expect(
      formatCompactionResultToast(piSkippedTagged!, null, makeTranslator(enOverlay) as never)
    ).toEqual({
      variant: 'info',
      message: 'Nothing to compact (session too small)'
    })

    // Scoped warning row without explicit presentation still settles as skipped (not compacted);
    // unrelated warning rows outside compactTurnIds do NOT falsely trigger settlement.
    const piSkippedWarningScoped = detectCompactionSettlement(
      [
        makeStatusItem(
          13,
          { text: 'Nothing to compact (session too small)', tone: 'warning' },
          'status-pi-warn-1',
          { kind: 'turn', turnItemId: 'turn-pi-compact-3' }
        ),
        makeTurnItem(
          14,
          { turnId: 'compact:pi-3', state: 'completed', outcome: 'success' },
          'turn-pi-compact-3'
        )
      ],
      12
    )
    expect(piSkippedWarningScoped?.kind).toBe('skipped')

    const unrelatedWarning = detectCompactionSettlement(
      [
        makeStatusItem(15, { text: 'Unrelated warning', tone: 'warning' }, 'status-other-warn', {
          kind: 'turn',
          turnItemId: 'turn-normal-chat'
        })
      ],
      14
    )
    expect(unrelatedWarning).toBeNull()
  })
})

describe('useNativeChatComposerLoopClosure manual compaction lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('shows loading toast and updates it with localized result when live journal settles (Pelago Direct & external CLIs)', async () => {
    const rootRef = { current: null }
    const textareaRef = { current: null }
    let transport = makeTransport({
      sessionId: 'sess-live',
      liveJournalItems: [makeStatusItem(2, { text: 'Context compacted', presentation: 'compaction' })]
    })

    const { result, rerender } = renderHook(
      ({ tTransport }) =>
        useNativeChatComposerLoopClosure({
          draftScopeKey: tTransport.sessionId,
          draft: '',
          setDraft: vi.fn(),
          setCaret: vi.fn(),
          rootRef,
          textareaRef,
          disabled: false,
          inputOwnedByCard: false,
          editSession: false,
          launchPrompt: false,
          isWorking: false,
          agent: 'pelago-direct',
          structuredTransport: tTransport
        }),
      { initialProps: { tTransport: transport } }
    )

    await act(async () => {
      await result.current.onCompactNow?.()
    })
    expect(toastMock.loading).toHaveBeenCalledWith('正在压缩上下文…')
    expect(result.current.compacting).toBe(true)

    // New compaction result arrives at sequence 3 (> baseline 2).
    transport = makeTransport({
      sessionId: 'sess-live',
      liveJournalItems: [
        makeStatusItem(2, { text: 'Context compacted', presentation: 'compaction' }),
        makeStatusItem(3, {
          text: 'Compacted 10 earlier message(s) (12k -> 4k tokens, -67%).',
          tone: 'neutral',
          presentation: 'compaction'
        })
      ]
    })
    rerender({ tTransport: transport })

    expect(toastMock.success).toHaveBeenCalledWith(
      '上下文压缩完成：已压缩 10 条历史消息（约 12k → 4k tokens，节省 67%）',
      { id: 'toast-compact-1' }
    )
    expect(result.current.compacting).toBe(false)
  })

  it('dismisses pending toast cleanly on session switch and on 60s timeout without cross-session leaks', async () => {
    vi.useFakeTimers()
    const rootRef = { current: null }
    const textareaRef = { current: null }

    const { result, rerender, unmount } = renderHook(
      ({ tTransport }) =>
        useNativeChatComposerLoopClosure({
          draftScopeKey: tTransport.sessionId,
          draft: '',
          setDraft: vi.fn(),
          setCaret: vi.fn(),
          rootRef,
          textareaRef,
          disabled: false,
          inputOwnedByCard: false,
          editSession: false,
          launchPrompt: false,
          isWorking: false,
          agent: 'claude',
          structuredTransport: tTransport
        }),
      { initialProps: { tTransport: makeTransport({ sessionId: 'sess-A', liveJournalItems: [] }) } }
    )

    await act(async () => {
      await result.current.onCompactNow?.()
    })
    expect(result.current.compacting).toBe(true)

    // Switch to sess-B (which happens to have a compaction row) -> MUST dismiss sess-A toast and NOT fire success for sess-B!
    rerender({
      tTransport: makeTransport({
        sessionId: 'sess-B',
        liveJournalItems: [makeStatusItem(5, { text: 'Context compacted', presentation: 'compaction' })]
      })
    })
    expect(toastMock.dismiss).toHaveBeenCalledWith('toast-compact-1')
    expect(toastMock.success).not.toHaveBeenCalled()
    expect(result.current.compacting).toBe(false)

    // Start another compaction in sess-B and verify 60s timeout replaces loading toast with localized info toast.
    await act(async () => {
      await result.current.onCompactNow?.()
    })
    expect(result.current.compacting).toBe(true)
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(result.current.compacting).toBe(false)
    expect(toastMock.dismiss).toHaveBeenCalledTimes(1)
    expect(toastMock.info).toHaveBeenCalledWith(
      '上下文压缩仍在后台进行，请留意对话内的最终压缩结果。',
      { id: 'toast-compact-1' }
    )
    expect(makeTranslator(enOverlay)('pelago.composer.compactStillRunning')).toBe(
      'Context compaction is still running — check the chat timeline for the final result.'
    )
    expect(makeTranslator(zhHantOverlay)('pelago.composer.compactStillRunning')).toBe(
      '上下文壓縮仍在背景進行，請留意對話內的最終壓縮結果。'
    )
    unmount()
  })
})
