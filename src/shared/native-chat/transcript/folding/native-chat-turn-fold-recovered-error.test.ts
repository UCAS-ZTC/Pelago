// Regression tests for D128:
// Prose written before a transient error that later recovered must fold away along with the
// recovered error, while prose immediately before a terminal failed-turn error still stays visible.
import { describe, expect, it } from 'vitest'
import { nativeChatTurnFold, type NativeChatTurnFoldRow } from './native-chat-turn-fold'

function row(overrides: Partial<NativeChatTurnFoldRow>): NativeChatTurnFoldRow {
  return {
    turnKey: 'turn-1',
    role: 'assistant',
    draws: true,
    rendersProse: false,
    replyEnd: undefined,
    endsAnswer: false,
    endsWordsReply: false,
    asks: false,
    quietMarker: false,
    botReply: undefined,
    outlivesTurn: false,
    explainsTurn: false,
    reportsFailure: false,
    failedHook: false,
    goalCheckAnswer: false,
    hasFoldableTools: false,
    failedToolCount: 0,
    ...overrides
  }
}

describe('nativeChatTurnFold handles recovered vs terminal turn errors (D128)', () => {
  it('folds stale pre-error prose together with a recovered error once a later final answer arrives', () => {
    const rows: NativeChatTurnFoldRow[] = [
      // 0: stale partial prose before a transient failure
      row({ role: 'assistant', rendersProse: true, replyEnd: 'words' }),
      // 1: transient failure that was retried and recovered
      row({ role: 'system', rendersProse: true, reportsFailure: true }),
      // 2: subsequent work
      row({ role: 'tool' }),
      // 3: final recovered assistant answer
      row({ role: 'assistant', rendersProse: true, replyEnd: 'words' })
    ]

    const folded = nativeChatTurnFold({
      rows,
      settledTurnKeys: new Set(['turn-1']),
      expandedTurnKeys: new Set()
    })

    expect(folded.foldedRows.has(0)).toBe(true)
    expect(folded.foldedRows.has(1)).toBe(true)
    expect(folded.foldedRows.has(2)).toBe(true)
    expect(folded.foldedRows.has(3)).toBe(false)
  })

  it('keeps partial assistant prose visible above a terminal unrecovered error row (R2-12)', () => {
    const rows: NativeChatTurnFoldRow[] = [
      // 0: partial prose right before terminal failure
      row({ role: 'assistant', rendersProse: true, replyEnd: 'words' }),
      // 1: terminal failure ending the turn
      row({ role: 'system', rendersProse: true, reportsFailure: true })
    ]

    const folded = nativeChatTurnFold({
      rows,
      settledTurnKeys: new Set(['turn-1']),
      expandedTurnKeys: new Set()
    })

    expect(folded.foldedRows.has(0)).toBe(false)
    expect(folded.foldedRows.has(1)).toBe(false)
  })
})
