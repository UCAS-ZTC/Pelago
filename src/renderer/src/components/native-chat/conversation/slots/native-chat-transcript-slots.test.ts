import { expect, it } from 'vitest'
import { BOT_CONTEXT_NOTE_PRESENTATION } from '../../../../../../shared/bots/bot-context-note'
import { backgroundTaskJournalBody } from '../../../../../../shared/native-chat/input/task-lists/native-chat-background-task-row'
import type {
  NativeChatBackgroundTaskBlock,
  NativeChatMessage
} from '../../../../../../shared/native-chat/native-chat-types'
import {
  buildNativeChatTranscript,
  buildNativeChatTranscriptSlots
} from './native-chat-transcript-slots'
import { withStreamedRows } from './native-chat-transcript-streamed-slots'

let clock = 0
const row = (
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatMessage['blocks']
): NativeChatMessage => ({ id, role, source: 'transcript', timestamp: (clock += 1), blocks })

const say = (id: string, role: NativeChatMessage['role'], text: string) =>
  row(id, role, [{ type: 'text', text }])
const run = (id: string, command: string) =>
  row(id, 'assistant', [
    { type: 'tool-call', name: 'Bash', input: { command }, callId: id, state: 'completed' }
  ])

// A bot's turn that only runs commands, waiting quietly between them.
const messages = [
  say('ask', 'user', 'Build and test the release.'),
  run('build', 'pnpm build &'),
  say('wait-1', 'assistant', '\n\nNO_REPLY'),
  run('test', 'pnpm test &'),
  say('wait-2', 'assistant', '\n\nNO_REPLY\n')
]

function slots({ botAnswers, working }: { botAnswers: boolean; working: boolean }) {
  return buildNativeChatTranscriptSlots({
    messages,
    turnKeys: messages.map(() => 'ask'),
    liveTurnKey: 'ask',
    receipts: new Map(),
    turnStatuses: {
      active: null,
      completedByTurn: working ? {} : { ask: { startedAt: 0, thinking: false, workedSeconds: 30 } }
    },
    turnDiffs: new Map(),
    // Unfolded, so the settled turn's rows all show.
    expandedTurnKeys: new Set(['ask']),
    isWorking: working,
    lifecycleWorking: false,
    botAnswers
  })
}

function drawn(options: { botAnswers: boolean; working: boolean }): string[][] {
  return slots(options).flatMap((slot) =>
    slot.kind === 'message' && slot.drawsMessage
      ? [(slot.workRun ?? [slot.message]).map((message) => message.id)]
      : []
  )
}

it("takes no row for a bot's marker-only answers while its turn works, so its calls stay one run", () => {
  expect(drawn({ botAnswers: true, working: true })).toEqual([['ask'], ['build', 'test']])
  // Elsewhere an agent's words draw as written.
  expect(drawn({ botAnswers: false, working: true })).toEqual([
    ['ask'],
    ['build'],
    ['wait-1'],
    ['test'],
    ['wait-2']
  ])
})

it("keeps the live run's frontier on its calls when the turn's last answer is marker-only", () => {
  const live = slots({ botAnswers: true, working: true }).find(
    (slot) => slot.kind === 'message' && slot.workRun !== undefined
  )
  expect(live?.kind === 'message' && live.trailingRun).toBe(true)
})

it('keeps only the settled turn\'s last marker-only answer, which reads "Nothing to report"', () => {
  expect(drawn({ botAnswers: true, working: false })).toEqual([
    ['ask'],
    ['build', 'test'],
    ['wait-2']
  ])
})

it("keeps the side chat's fork on the newest turn when its only reply is a hidden marker", () => {
  const rows = [
    say('hi', 'user', 'Hi.'),
    say('hello', 'assistant', 'Hello.'),
    say('post', 'user', 'Comment on the PR.'),
    run('comment', 'gh pr comment 7 --body done'),
    say('posted', 'assistant', 'NO_REPLY')
  ].map((message, index) => ({ ...message, journalPosition: { sequence: index + 1, index: 0 } }))
  const { slots, forkPoint } = buildNativeChatTranscript({
    messages: rows,
    turnKeys: ['hi', 'hi', 'post', 'post', 'post'],
    liveTurnKey: 'post',
    receipts: new Map(),
    turnStatuses: {
      active: null,
      completedByTurn: {
        hi: { startedAt: 0, thinking: false, workedSeconds: 2 },
        post: { startedAt: 0, thinking: false, workedSeconds: 5 }
      }
    },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    botAnswers: true,
    forkOffer: {
      chat: {
        support: { kind: 'known', fork: 'checkpoint' },
        contextFloorSequence: 0,
        forkableItemIds: new Set(['hello', 'posted'])
      },
      latestTurnKey: 'post'
    }
  })
  expect(forkPoint).toEqual({ kind: 'ready', throughItemId: 'posted' })
  // The older reply is not drawn as the newest one.
  const hello = slots.find((slot) => slot.kind === 'message' && slot.message.id === 'hello')
  expect(hello?.kind === 'message' && hello.latestResponse).toBeFalsy()
})

it('folds the narration of a settled turn that acted and then answered only the marker, as before it hid', () => {
  const rows = [
    say('ask', 'user', 'Review the open PRs.'),
    say('plan', 'assistant', "I'll check the open PRs."),
    run('comment', 'gh pr comment 7 --body done'),
    say('posted', 'assistant', 'NO_REPLY')
  ]
  const shown = buildNativeChatTranscriptSlots({
    messages: rows,
    turnKeys: rows.map(() => 'ask'),
    liveTurnKey: 'ask',
    receipts: new Map(),
    turnStatuses: {
      active: null,
      completedByTurn: { ask: { startedAt: 0, thinking: false, workedSeconds: 5 } }
    },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    botAnswers: true
  }).flatMap((slot) => (slot.kind === 'message' && slot.drawsMessage ? [slot.message.id] : []))
  expect(shown).toEqual(['ask'])
})

it('builds again when a streamed answer becomes, or stops being, only the marker', () => {
  const growing = (text: string) => [...messages.slice(0, 2), say('wait-1', 'assistant', text)]
  const build = (rows: NativeChatMessage[]) =>
    buildNativeChatTranscriptSlots({
      messages: rows,
      turnKeys: rows.map(() => 'ask'),
      liveTurnKey: 'ask',
      receipts: new Map(),
      turnStatuses: { active: null, completedByTurn: {} },
      turnDiffs: new Map(),
      expandedTurnKeys: new Set(),
      isWorking: true,
      lifecycleWorking: false,
      botAnswers: true
    })
  const partial = growing('NO_RE')
  const marker = growing('NO_REPLY')
  expect(withStreamedRows(build(partial), partial, marker)).toBeNull()
  expect(withStreamedRows(build(marker), marker, growing('NO_REPLY then more'))).toBeNull()
})

it('excludes inline tool height from estimatedHeight when mixed-row tools are folded', () => {
  const mixed = row('reply', 'assistant', [
    { type: 'tool-call', name: 'Read', input: { path: 'a.ts' }, callId: 'c1', state: 'completed' },
    { type: 'text', text: 'Final concise prose answer.' }
  ])
  const rows = [say('ask', 'user', 'Check a.ts'), mixed]
  const buildFor = (expanded: boolean) =>
    buildNativeChatTranscriptSlots({
      messages: rows,
      turnKeys: ['ask', 'ask'],
      liveTurnKey: 'ask',
      receipts: new Map(),
      turnStatuses: {
        active: null,
        completedByTurn: { ask: { startedAt: 0, thinking: false, workedSeconds: 4 } }
      },
      turnDiffs: new Map(),
      expandedTurnKeys: expanded ? new Set(['ask']) : new Set(),
      isWorking: false,
      lifecycleWorking: false
    }).find((slot) => slot.kind === 'message' && slot.message.id === 'reply')

  const collapsed = buildFor(false)
  const expanded = buildFor(true)
  expect(collapsed?.kind === 'message' && collapsed.foldedTools).toBe(true)
  expect(expanded?.kind === 'message' && expanded.foldedTools).toBeFalsy()
  expect(collapsed!.estimatedHeight).toBeLessThan(expanded!.estimatedHeight)
})

it('folds Antigravity ACP settled command background-task rows behind the turn bar while keeping notice, final prose, running commands, and background agents visible', () => {
  const commandRow = (
    id: string,
    label: string,
    state: NativeChatBackgroundTaskBlock['state'],
    kind: NativeChatBackgroundTaskBlock['kind'] = 'command'
  ): NativeChatMessage => {
    const body = backgroundTaskJournalBody({
      type: 'background-task',
      taskId: id,
      parentToolUseId: id,
      kind,
      label,
      state,
      ...(state === 'blocked' ? { error: 'exit 1' } : { summary: 'ok' })
    })
    return row(id, body.role, body.blocks)
  }

  const notice = row('soul-notice', 'system', [
    {
      type: 'text',
      text: 'Updated soul applied · Memory edited outside this chat',
      presentation: BOT_CONTEXT_NOTE_PRESENTATION,
      botContext: { botId: 'b1', changed: ['soul', 'memory'] }
    }
  ])
  const settledCommands = [
    commandRow('cmd-1', 'pelago bot governance matrix', 'done'),
    commandRow('cmd-2', 'pelago bot org tree', 'done'),
    commandRow('cmd-3', 'pelago bot list', 'done'),
    commandRow('cmd-4', 'pelago bot inspect lead', 'done'),
    commandRow('cmd-5', 'pelago bot group list', 'done'),
    commandRow('cmd-6', 'pelago bot connectors', 'blocked'),
    commandRow('cmd-7', 'pelago bot channels', 'done'),
    commandRow('cmd-8', 'pelago bot memory list', 'done')
  ]
  const runningCmd = commandRow('cmd-live', 'pnpm dev', 'working', 'command')
  const bgAgent = commandRow('agent-1', 'Reviewer agent', 'done', 'agent')
  const rows = [
    say('ask', 'user', '巡检所有 bot 状态'),
    notice,
    ...settledCommands,
    runningCmd,
    bgAgent,
    say('final', 'assistant', '巡检完成，1 项连接异常。')
  ]

  const build = (expanded: boolean) =>
    buildNativeChatTranscriptSlots({
      messages: rows,
      turnKeys: rows.map(() => 'ask'),
      liveTurnKey: undefined,
      receipts: new Map(),
      turnStatuses: {
        active: null,
        completedByTurn: { ask: { startedAt: 0, thinking: false, workedSeconds: 44 } }
      },
      turnDiffs: new Map(),
      expandedTurnKeys: expanded ? new Set(['ask']) : new Set(),
      isWorking: false,
      lifecycleWorking: false
    })

  const collapsedSlots = build(false)
  const collapsedIds = collapsedSlots.flatMap((slot) =>
    slot.kind === 'message' && slot.drawsMessage ? [slot.message.id] : []
  )
  // All 8 settled command rows fold; user prompt, soul/memory notice, running command, background agent, and final prose stay visible.
  expect(collapsedIds).toEqual(['ask', 'soul-notice', 'cmd-live', 'agent-1', 'final'])
  const askSlot = collapsedSlots.find((slot) => slot.kind === 'message' && slot.message.id === 'ask')
  expect(askSlot?.kind === 'message' && askSlot.turnFolds).toBe(true)
  expect(askSlot?.kind === 'message' && askSlot.foldedFailedToolCount).toBe(1)

  const expandedSlots = build(true)
  const expandedIds = expandedSlots.flatMap((slot) =>
    slot.kind === 'message' && slot.drawsMessage ? [slot.message.id] : []
  )
  expect(expandedIds).toEqual([
    'ask',
    'soul-notice',
    'cmd-1',
    'cmd-2',
    'cmd-3',
    'cmd-4',
    'cmd-5',
    'cmd-6',
    'cmd-7',
    'cmd-8',
    'cmd-live',
    'agent-1',
    'final'
  ])
  const askExpanded = expandedSlots.find(
    (slot) => slot.kind === 'message' && slot.message.id === 'ask'
  )
  expect(askExpanded?.kind === 'message' && askExpanded.foldedFailedToolCount).toBeUndefined()
})

it('excludes settled command background-task height from estimatedHeight when mixed-row tools are folded', () => {
  const mixed = row('reply', 'assistant', [
    {
      type: 'background-task',
      taskId: 'cmd-mixed',
      parentToolUseId: 'cmd-mixed',
      kind: 'command',
      label: 'pelago bot list',
      state: 'done'
    },
    { type: 'text', text: 'Final concise prose answer.' }
  ])
  const rows = [say('ask', 'user', 'Check bots'), mixed]
  const buildFor = (expanded: boolean) =>
    buildNativeChatTranscriptSlots({
      messages: rows,
      turnKeys: ['ask', 'ask'],
      liveTurnKey: undefined,
      receipts: new Map(),
      turnStatuses: {
        active: null,
        completedByTurn: { ask: { startedAt: 0, thinking: false, workedSeconds: 6 } }
      },
      turnDiffs: new Map(),
      expandedTurnKeys: expanded ? new Set(['ask']) : new Set(),
      isWorking: false,
      lifecycleWorking: false
    }).find((slot) => slot.kind === 'message' && slot.message.id === 'reply')

  const collapsed = buildFor(false)
  const expanded = buildFor(true)
  expect(collapsed?.kind === 'message' && collapsed.foldedTools).toBe(true)
  expect(expanded?.kind === 'message' && expanded.foldedTools).toBeFalsy()
  expect(collapsed!.estimatedHeight).toBeLessThan(expanded!.estimatedHeight)
})
