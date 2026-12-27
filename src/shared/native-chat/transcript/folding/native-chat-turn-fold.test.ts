import { describe, expect, it } from 'vitest'
import type { NativeChatBlock, NativeChatMessage } from '../../native-chat-types'
import { foldToolMessages } from '../../tools/native-chat-tool-fold'
import { NATIVE_CHAT_ADVISOR_PRESENTATION } from '../notices/native-chat-notice'
import { isWordlessProviderFrameBlock } from '../notices/native-chat-provider-frame-summary'
import { nativeChatTurnFold, nativeChatTurnFoldRow } from './native-chat-turn-fold'

function foldedRows(turn: readonly [NativeChatMessage['role'], NativeChatBlock[]][]): number[] {
  const rows = turn.map(([role, blocks], index) =>
    nativeChatTurnFoldRow(
      { id: `m${index}`, role, blocks, timestamp: null, source: 'transcript' },
      't',
      undefined
    )
  )
  const fold = nativeChatTurnFold({
    rows,
    settledTurnKeys: new Set(['t']),
    expandedTurnKeys: new Set()
  })
  return [...fold.foldedRows].sort((a, b) => a - b)
}

const text = (value: string): NativeChatBlock => ({ type: 'text', text: value })
const call: NativeChatBlock = { type: 'tool-call', name: 'read', input: {} }
const result: NativeChatBlock = { type: 'tool-result', output: 'ok' }

const advisor = (note: string): NativeChatBlock => ({
  type: 'text',
  text: note,
  presentation: NATIVE_CHAT_ADVISOR_PRESENTATION
})

const replyBoundary: NativeChatBlock = {
  type: 'text',
  text: 'orca · reply-boundary',
  providerFrame: {
    provider: 'orca',
    kind: 'reply-boundary',
    payload: { head: '', byteLength: 0, digest: '', truncated: false }
  }
}

const subagentGroup: NativeChatBlock = {
  type: 'subagent-group',
  groupId: 't',
  agents: [{ id: 'sub-1', label: 'Worker', state: 'completed' }]
}

describe('nativeChatTurnFold', () => {
  it('keeps a words reply right before an advisor card and folds narration that work followed', () => {
    expect(
      foldedRows([
        ['user', [text('Fix it.')]],
        ['assistant', [text('Reading first.'), call]],
        ['tool', [result]],
        ['system', [advisor('Reviewer (concern): check callers')]],
        ['assistant', [text('Fixed, callers included.')]],
        ['system', [advisor('Reviewer (blocker): run the tests')]],
        ['assistant', [call]],
        ['tool', [result]],
        ['assistant', [text('Tests pass.')]]
      ])
    ).toEqual([1, 2, 3, 5, 6, 7])
  })

  it('keeps an earlier visible reply before an in-turn wakeup boundary without folding wakeup tools into it', () => {
    const raw: NativeChatMessage[] = (
      [
        ['user', [text('Run Worker and report back.')]],
        ['assistant', [text('Launching Worker.')]],
        ['assistant', [call]],
        ['assistant', [text('Started Worker; will report back.')]],
        ['assistant', [subagentGroup]],
        ['system', [replyBoundary]],
        ['assistant', [call]],
        ['assistant', [text('Worker finished with 99.')]]
      ] as const
    ).map(([role, blocks], index) => ({
      id: `m${index}`,
      role,
      blocks: [...blocks],
      timestamp: null,
      source: 'transcript'
    }))

    // Clients that predate the boundary hide it as they do any wordless provider frame.
    expect(isWordlessProviderFrameBlock(replyBoundary)).toBe(true)

    // Tool folding must not absorb the wakeup's tool call (m6) into the earlier reply (m3).
    const afterToolFold = foldToolMessages(raw)
    const firstReply = afterToolFold.find((row) => row.id === 'm3')
    expect(firstReply?.blocks).toEqual([text('Started Worker; will report back.')])

    const fold = nativeChatTurnFold({
      rows: afterToolFold.map((row) => nativeChatTurnFoldRow(row, 't', undefined)),
      settledTurnKeys: new Set(['t']),
      expandedTurnKeys: new Set()
    })
    const visibleIds = afterToolFold
      .filter((row, index) => !fold.foldedRows.has(index) && row.id !== 'm5')
      .map((row) => row.id)
    // User prompt (m0), first visible reply (m3), subagent roster (m4), and wakeup reply (m7) stay visible.
    // Pre-tool narration (m1, which absorbed m2) and wakeup tool call (m6) fold behind the turn bar.
    expect(visibleIds).toEqual(['m0', 'm3', 'm4', 'm7'])
  })

  it('keeps an earlier reply directly before a reply boundary separate from a following wakeup tool call', () => {
    const raw: NativeChatMessage[] = (
      [
        ['user', [text('Check the build and report back.')]],
        ['assistant', [text('Started the check; will follow up.')]],
        ['system', [replyBoundary]],
        ['assistant', [call]],
        ['assistant', [text('Build succeeded.')]]
      ] as const
    ).map(([role, blocks], index) => ({
      id: `m${index}`,
      role,
      blocks: [...blocks],
      timestamp: null,
      source: 'transcript'
    }))

    const afterToolFold = foldToolMessages(raw)
    expect(afterToolFold.find((row) => row.id === 'm1')?.blocks).toEqual([
      text('Started the check; will follow up.')
    ])

    const fold = nativeChatTurnFold({
      rows: afterToolFold.map((row) => nativeChatTurnFoldRow(row, 't', undefined)),
      settledTurnKeys: new Set(['t']),
      expandedTurnKeys: new Set()
    })
    const visibleIds = afterToolFold
      .filter((row, index) => !fold.foldedRows.has(index) && row.id !== 'm2')
      .map((row) => row.id)
    expect(visibleIds).toEqual(['m0', 'm1', 'm4'])
  })

  it('[R2-12] keeps the last non-empty partial assistant prose visible outside collapsed failed-turn disclosure while folding earlier work', () => {
    const failureNotice: NativeChatBlock = {
      type: 'text',
      text: 'upstream_stream_reset: socket hang up',
      tone: 'error'
    }
    const folded = foldedRows([
      ['user', [text('Summarize the report.')]],
      ['assistant', [text('Reading file first.'), call]],
      ['tool', [result]],
      ['assistant', [text('Partial streamed summary before reset\n\n[Stream interrupted before completion]')]],
      ['system', [failureNotice]]
    ])
    // Only pre-tool narration (1) and tool result (2) fold; partial assistant prose (3) and error row (4) stay visible!
    expect(folded).toEqual([1, 2])
  })

  it('folds inline tools on a mixed tool+prose Antigravity answer row and tracks collapsed failed tool count', () => {
    const mixedBlocks: NativeChatBlock[] = [
      { type: 'tool-call', callId: 'c1', name: 'Bash', input: { command: 'pelago bot org tree' }, state: 'completed' },
      { type: 'tool-result', callId: 'c1', output: 'ok' },
      { type: 'tool-call', callId: 'c2', name: 'Bash', input: { command: 'pelago bot list' }, state: 'completed' },
      { type: 'tool-result', callId: 'c2', output: 'ok' },
      { type: 'tool-call', callId: 'c3', name: 'Bash', input: { command: 'pelago bot connectors' }, state: 'failed' },
      { type: 'tool-result', callId: 'c3', output: 'exit 1', isError: true },
      text('直接执行：已完成组织巡检。')
    ]
    const rows = [
      nativeChatTurnFoldRow(
        { id: 'u1', role: 'user', blocks: [text('巡检一下')], timestamp: 1, source: 'transcript' },
        't1',
        undefined
      ),
      nativeChatTurnFoldRow(
        { id: 'a1', role: 'assistant', blocks: mixedBlocks, timestamp: 2, source: 'transcript' },
        't1',
        undefined
      )
    ]

    // Settled & collapsed: prose row stays drawn, inline tools fold, caret is offered, 1 failure recorded.
    const collapsed = nativeChatTurnFold({
      rows,
      settledTurnKeys: new Set(['t1']),
      expandedTurnKeys: new Set()
    })
    expect([...collapsed.foldedRows]).toEqual([])
    expect([...collapsed.foldedToolRows]).toEqual([1])
    expect([...collapsed.foldableTurnKeys]).toEqual(['t1'])
    expect(collapsed.foldedFailedToolCounts.get('t1')).toBe(1)

    // Settled & expanded: inline tools expand, caret stays offered, collapsed failure count clears.
    const expanded = nativeChatTurnFold({
      rows,
      settledTurnKeys: new Set(['t1']),
      expandedTurnKeys: new Set(['t1'])
    })
    expect([...expanded.foldedRows]).toEqual([])
    expect([...expanded.foldedToolRows]).toEqual([])
    expect([...expanded.foldableTurnKeys]).toEqual(['t1'])
    expect(expanded.foldedFailedToolCounts.size).toBe(0)

    // Active/running turn: never folded while streaming.
    const running = nativeChatTurnFold({
      rows,
      settledTurnKeys: new Set(),
      expandedTurnKeys: new Set()
    })
    expect([...running.foldedToolRows]).toEqual([])
    expect([...running.foldableTurnKeys]).toEqual([])
  })
})
