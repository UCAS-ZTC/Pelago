// @vitest-environment happy-dom
// Canceled work read "Waiting for Bo to reply" for two hours and then went without a word: the window knew only the
// company's newest hundred tasks. The state now comes from the real table, asked by id.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PelagoOrgStore } from '../../../../../../main/bots/pelago-org/pelago-org-store'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  COLLEAGUE_ASK_FRAME_KIND,
  COLLEAGUE_ASK_FRAME_PROVIDER,
  COLLEAGUE_ASK_FRAME_TEXT
} from '../../../../../../shared/ztc-bots/pelago-colleague-ask-row'

const host = vi.hoisted(() => ({ store: null as unknown, asked: [] as string[][], older: false, browser: false }))
vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useBots: () => []
}))
vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => host.browser
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, method: string, params: { ids: string[] }) => {
    const store = host.store as PelagoOrgStore
    if (method === 'bots.delegation.states') {
      if (host.older) {
        throw Object.assign(new Error('unknown'), { code: 'method_not_found' })
      }
      if (host.browser) {
        throw Object.assign(new Error('Only the owner'), { code: 'invalid_argument' })
      }
      host.asked.push(params.ids)
      return { states: store.readDelegationStates(params.ids) }
    }
    return { delegations: store.listDelegations({ limit: 100 }) }
  }
}))

import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { resetPelagoOrgStateForTests } from '@/components/pelago-org/use-pelago-org-state'
import { buildNativeChatTranscript } from './native-chat-transcript-slots'
import { resetDelegationStatesForTests } from './use-delegation-states'
import { useNativeChatColleagueReplyConfig } from './use-native-chat-colleague-replies'

const FIVE_HOURS_AGO = Date.now() - 5 * 3_600_000
const TURN_BOT = { name: 'Ada', src: null, fallback: 'A' }
const store = (): PelagoOrgStore => host.store as PelagoOrgStore

function chatAsking(refIds: readonly string[]): NativeChatMessage[] {
  const row = (id: string, more: Partial<NativeChatMessage>): NativeChatMessage => ({
    id,
    role: 'assistant',
    source: 'transcript',
    timestamp: FIVE_HOURS_AGO,
    blocks: [{ type: 'text', text: 'Handed over.' }],
    ...more
  })
  return [
    row('u1', { role: 'user', blocks: [{ type: 'text', text: 'Do it' }] }),
    ...refIds.map((refId) => {
      const head = JSON.stringify({
        refId,
        kind: 'delegation',
        colleagueBotId: 'bo',
        colleagueName: 'Bo',
        title: 'Poster',
        sentAt: FIVE_HOURS_AGO
      })
      return row(`ask-${refId}`, {
        role: 'system',
        blocks: [
          {
            type: 'text',
            text: COLLEAGUE_ASK_FRAME_TEXT,
            providerFrame: {
              provider: COLLEAGUE_ASK_FRAME_PROVIDER,
              kind: COLLEAGUE_ASK_FRAME_KIND,
              payload: { head, byteLength: head.length, digest: 'x', truncated: false }
            }
          }
        ]
      })
    }),
    row('a1', {})
  ]
}

const open = (messages: NativeChatMessage[]) =>
  renderHook(() => useNativeChatColleagueReplyConfig(TURN_BOT as never, 'chat', null, messages))

function drawn(
  messages: NativeChatMessage[],
  colleagueReplies: ReturnType<typeof useNativeChatColleagueReplyConfig>
) {
  const { slots } = buildNativeChatTranscript({
    messages,
    turnKeys: messages.map(() => 'u1'),
    liveTurnKey: undefined,
    receipts: new Map(),
    turnStatuses: {
      active: null,
      completedByTurn: { u1: { startedAt: FIVE_HOURS_AGO, workedSeconds: 5, thinking: false } }
    },
    turnDiffs: new Map(),
    expandedTurnKeys: new Set(),
    isWorking: false,
    lifecycleWorking: false,
    colleagueReplies
  })
  const threads = slots.flatMap((slot) =>
    slot.kind === 'message' && slot.colleagueThread ? [slot.colleagueThread] : []
  )
  return {
    waiting: threads.flatMap((thread) => thread.pending.map((ask) => ask.refId)),
    canceled: threads.flatMap((thread) => (thread.canceled ?? []).map((ask) => ask.refId))
  }
}

function task(status: 'in_progress' | 'canceled'): string {
  const { delegationId } = store().createDelegation(
    { issuerBotId: 'ada', assigneeBotId: 'bo', title: 'Poster', body: 'x' },
    1
  )
  store().updateDelegation(delegationId, { status }, 2)
  return delegationId
}

beforeEach(() => {
  host.store = PelagoOrgStore.open(':memory:')
  host.asked = []
  host.older = false
  host.browser = false
  resetDelegationStatesForTests()
  resetPelagoOrgStateForTests()
})
afterEach(() => {
  cleanup()
  store().dispose()
})

it('knows old tasks of this chat among many newer ones, and keeps saying a canceled one is canceled', async () => {
  const canceled = task('canceled')
  const working = task('in_progress')
  for (let index = 0; index < 150; index += 1) {
    store().createDelegation({ assigneeBotId: 'bo', title: `Newer ${index}`, body: 'x' }, 100 + index)
  }
  const messages = chatAsking([canceled, working, 'D-unknown'])
  const first = open(messages)
  await waitFor(() =>
    expect(drawn(messages, first.result.current)).toEqual({
      waiting: [working],
      canceled: [canceled]
    })
  )
  expect(host.asked).toEqual([[canceled, working, 'D-unknown']])

  // Canceled while the chat is open.
  store().updateDelegation(working, { status: 'canceled' })
  act(() => emitBotsChangedWindowEvent('local'))
  await waitFor(() =>
    expect(drawn(messages, first.result.current)).toEqual({
      waiting: [],
      canceled: [canceled, working]
    })
  )
  // What is over is not asked again.
  expect(host.asked.at(-1)).toEqual([working, 'D-unknown'])

  // After a restart nothing is remembered in the window.
  cleanup()
  resetDelegationStatesForTests()
  const again = open(messages)
  await waitFor(() => expect(drawn(messages, again.result.current).canceled).toHaveLength(2))
})

it.each(['older', 'browser'] as const)('goes by the newest tasks where the host is %s', async (kind) => {
  host[kind] = true
  const canceled = task('canceled')
  const messages = chatAsking([canceled])
  const { result } = open(messages)
  await waitFor(() => expect(drawn(messages, result.current).canceled).toEqual([canceled]))
})
