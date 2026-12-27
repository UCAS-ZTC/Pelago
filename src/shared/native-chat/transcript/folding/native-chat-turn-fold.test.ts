import { describe, expect, it } from 'vitest'
import { BOT_CONTEXT_NOTE_PRESENTATION } from '../../../bots/bot-context-note'
import { backgroundTaskJournalBody } from '../../input/task-lists/native-chat-background-task-row'
import type {
  NativeChatBackgroundTaskBlock,
  NativeChatBlock,
  NativeChatMessage
} from '../../native-chat-types'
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

  it('folds all 8 Antigravity ACP settled command background-task rows behind the turn bar while keeping the soul/memory notice and final prose visible', () => {
    const commands = [
      'pelago bot governance matrix',
      'pelago bot org tree',
      'pelago bot list',
      'pelago bot inspect lead',
      'pelago bot group list',
      'pelago bot connectors',
      'pelago bot channels',
      'pelago bot memory list'
    ]
    const soulUpdatedNotice: NativeChatMessage = {
      id: 'notice-1',
      role: 'system',
      timestamp: 1001,
      source: 'transcript',
      blocks: [
        {
          type: 'text',
          text: 'Updated soul applied · Memory edited outside this chat',
          presentation: BOT_CONTEXT_NOTE_PRESENTATION,
          botContext: { botId: 'bot-1', changed: ['soul', 'memory'] }
        }
      ]
    }
    const commandRows: NativeChatMessage[] = commands.map((command, idx) => {
      const failed = command === 'pelago bot connectors'
      const block: NativeChatBackgroundTaskBlock = {
        type: 'background-task',
        taskId: `call-${idx}`,
        parentToolUseId: `call-${idx}`,
        kind: 'command',
        label: command,
        state: failed ? 'blocked' : 'done',
        startedAt: 1010 + idx * 1000,
        settledAt: 1510 + idx * 1000,
        ...(failed ? { error: 'Command failed: exit code 1' } : { summary: 'ok' })
      }
      const journalBody = backgroundTaskJournalBody(block)
      return {
        id: `cmd-${idx}`,
        role: journalBody.role,
        blocks: journalBody.blocks,
        timestamp: 1010 + idx * 1000,
        source: 'transcript'
      }
    })
    const messages: NativeChatMessage[] = [
      { id: 'u1', role: 'user', blocks: [text('巡检一下')], timestamp: 1000, source: 'transcript' },
      soulUpdatedNotice,
      ...commandRows,
      {
        id: 'a-final',
        role: 'assistant',
        blocks: [text('巡检完成，connectors 有 1 项异常。')],
        timestamp: 10_000,
        source: 'transcript'
      }
    ]

    for (const noticeTurnKey of ['t1', undefined] as const) {
      const foldRows = messages.map((message, index) =>
        nativeChatTurnFoldRow(message, index === 1 ? noticeTurnKey : 't1', undefined)
      )
      expect(foldRows[1]?.explainsTurn).toBe(true)

      const collapsed = nativeChatTurnFold({
        rows: foldRows,
        settledTurnKeys: new Set(['t1']),
        expandedTurnKeys: new Set()
      })
      expect([...collapsed.foldedRows].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9])
      expect([...collapsed.foldedToolRows]).toEqual([])
      expect([...collapsed.foldableTurnKeys]).toEqual(['t1'])
      expect(collapsed.foldedFailedToolCounts.get('t1')).toBe(1)

      const expanded = nativeChatTurnFold({
        rows: foldRows,
        settledTurnKeys: new Set(['t1']),
        expandedTurnKeys: new Set(['t1'])
      })
      expect([...expanded.foldedRows]).toEqual([])
      expect([...expanded.foldableTurnKeys]).toEqual(['t1'])
      expect(expanded.foldedFailedToolCounts.size).toBe(0)
    }
  })

  it('folds settled command background-task blocks on mixed prose rows and folds earlier narration+command rows before a final answer', () => {
    const doneCmd: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'cmd-done',
      parentToolUseId: 'cmd-done',
      kind: 'command',
      label: 'pelago bot list',
      state: 'done'
    }
    const blockedCmd: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'cmd-blocked',
      parentToolUseId: 'cmd-blocked',
      kind: 'command',
      label: 'pelago bot connectors',
      state: 'blocked',
      error: 'exit 1'
    }
    const rows = [
      nativeChatTurnFoldRow(
        { id: 'u1', role: 'user', blocks: [text('Check bots')], timestamp: 1, source: 'transcript' },
        't1',
        undefined
      ),
      nativeChatTurnFoldRow(
        {
          id: 'a-pre',
          role: 'assistant',
          blocks: [text('Checking list first.'), doneCmd],
          timestamp: 2,
          source: 'transcript'
        },
        't1',
        undefined
      ),
      nativeChatTurnFoldRow(
        {
          id: 'a-final',
          role: 'assistant',
          blocks: [text('Summary with inline command.'), blockedCmd],
          timestamp: 3,
          source: 'transcript'
        },
        't1',
        undefined
      )
    ]

    expect(rows[1]?.replyEnd).toBe('work')
    expect(rows[2]?.replyEnd).toBe('work')
    expect(rows[2]?.hasFoldableTools).toBe(true)
    expect(rows[2]?.failedToolCount).toBe(1)

    const collapsed = nativeChatTurnFold({
      rows,
      settledTurnKeys: new Set(['t1']),
      expandedTurnKeys: new Set()
    })
    // Pre-work narration row folds whole; final answer keeps prose visible and folds its inline command task.
    expect([...collapsed.foldedRows]).toEqual([1])
    expect([...collapsed.foldedToolRows]).toEqual([2])
    expect([...collapsed.foldableTurnKeys]).toEqual(['t1'])
    expect(collapsed.foldedFailedToolCounts.get('t1')).toBe(1)
  })

  it('keeps in-flight commands and non-command background tasks (agent, workflow, monitor) outliving the turn and unfolded', () => {
    const runningCmd: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'cmd-live',
      kind: 'command',
      label: 'pnpm dev',
      state: 'working'
    }
    const waitingCmd: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'cmd-wait',
      kind: 'command',
      label: 'await deploy',
      state: 'waiting'
    }
    const settledAgent: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'agent-1',
      kind: 'agent',
      label: 'Code reviewer',
      state: 'done'
    }
    const settledMonitor: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'mon-1',
      kind: 'monitor',
      label: 'CI watcher',
      state: 'done'
    }
    const settledWorkflow: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'wf-1',
      kind: 'workflow',
      label: 'Release pipeline',
      state: 'blocked'
    }
    const settledIdleCmd: NativeChatBackgroundTaskBlock = {
      type: 'background-task',
      taskId: 'cmd-idle',
      kind: 'command',
      label: 'sleep 60',
      state: 'idle'
    }
    const rows = [
      ['user', [text('Run background jobs')]],
      ['system', backgroundTaskJournalBody(runningCmd).blocks],
      ['system', backgroundTaskJournalBody(waitingCmd).blocks],
      ['system', backgroundTaskJournalBody(settledAgent).blocks],
      ['system', backgroundTaskJournalBody(settledMonitor).blocks],
      ['system', backgroundTaskJournalBody(settledWorkflow).blocks],
      ['system', backgroundTaskJournalBody(settledIdleCmd).blocks],
      ['assistant', [text('All tasks launched.')]]
    ].map(([role, blocks], index) =>
      nativeChatTurnFoldRow(
        {
          id: `m${index}`,
          role: role as NativeChatMessage['role'],
          blocks: blocks as NativeChatBlock[],
          timestamp: null,
          source: 'transcript'
        },
        't1',
        undefined
      )
    )

    expect(rows[1]?.outlivesTurn).toBe(true)
    expect(rows[2]?.outlivesTurn).toBe(true)
    expect(rows[3]?.outlivesTurn).toBe(true)
    expect(rows[4]?.outlivesTurn).toBe(true)
    expect(rows[5]?.outlivesTurn).toBe(true)
    expect(rows[6]?.outlivesTurn).toBe(false)

    const collapsed = nativeChatTurnFold({
      rows,
      settledTurnKeys: new Set(['t1']),
      expandedTurnKeys: new Set()
    })
    // Only the settled idle command (index 6) folds; live commands and agent/monitor/workflow rows never fold.
    expect([...collapsed.foldedRows]).toEqual([6])
    expect(collapsed.foldedFailedToolCounts.size).toBe(0)
  })
})
