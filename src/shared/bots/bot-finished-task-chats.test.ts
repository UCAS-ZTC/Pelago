import { describe, expect, it } from 'vitest'
import type { PelagoDelegationStatus } from '../ztc-bots/pelago-delegation-contract'
import {
  FINISHED_TASK_SPEECH_GRACE_MS,
  finishedTaskSpokenGraceUntil,
  isTerminalDelegationForFold,
  nextFinishedTaskFoldExpiry,
  partitionFinishedTaskChats,
  shouldFoldFinishedTaskChat,
  type FinishedTaskChatCandidate
} from './bot-finished-task-chats'

const HOUR = 60 * 60 * 1000
const NOW = 1_750_000_000_000

function chat(
  chatId: string,
  extra: Partial<FinishedTaskChatCandidate> = {}
): FinishedTaskChatCandidate {
  return {
    chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: NOW - 48 * HOUR,
    ...extra
  }
}

describe('isTerminalDelegationForFold', () => {
  it('marks accepted, canceled (including closed-after-failure), and settled rejected as terminal', () => {
    expect(isTerminalDelegationForFold({ status: 'accepted', settledAt: NOW - 1000 })).toBe(true)
    expect(isTerminalDelegationForFold({ status: 'canceled', settledAt: NOW - 1000 })).toBe(true)
    expect(isTerminalDelegationForFold({ status: 'rejected', settledAt: NOW - 1000 })).toBe(true)
  })

  it('keeps submitted (awaiting acceptance), active states, unclosed failed, and active rework open', () => {
    const nonTerminal: readonly { status: PelagoDelegationStatus; settledAt: number | null }[] = [
      { status: 'submitted', settledAt: NOW - 1000 },
      { status: 'assigned', settledAt: null },
      { status: 'in_progress', settledAt: null },
      { status: 'rejected', settledAt: null },
      { status: 'stalled', settledAt: null },
      { status: 'escalated', settledAt: NOW - 1000 },
      { status: 'failed', settledAt: NOW - 1000 }
    ]
    for (const row of nonTerminal) {
      expect(isTerminalDelegationForFold(row)).toBe(false)
    }
  })
})

describe('shouldFoldFinishedTaskChat', () => {
  it('folds each terminal status once quiet and never folds submitted or Home Chat', () => {
    const finishedAt = NOW - 2 * HOUR
    const accepted = chat('c-accepted', {
      lastActiveAt: finishedAt - 5_000,
      finishedTask: { delegationId: 'D-1', status: 'accepted', finishedAt }
    })
    const canceled = chat('c-canceled', {
      lastActiveAt: finishedAt - 5_000,
      finishedTask: { delegationId: 'D-2', status: 'canceled', finishedAt }
    })
    const rejectedSettled = chat('c-rejected', {
      lastActiveAt: finishedAt - 5_000,
      finishedTask: { delegationId: 'D-3', status: 'rejected', finishedAt }
    })
    const submitted = chat('c-submitted', {
      lastActiveAt: finishedAt - 5_000,
      finishedTask: { delegationId: 'D-4', status: 'submitted', finishedAt }
    })
    const home = chat('c-home', {
      origin: 'home',
      lastActiveAt: finishedAt - 5_000,
      finishedTask: { delegationId: 'D-5', status: 'accepted', finishedAt }
    })

    expect(shouldFoldFinishedTaskChat(accepted, { now: NOW })).toBe(true)
    expect(shouldFoldFinishedTaskChat(canceled, { now: NOW })).toBe(true)
    expect(shouldFoldFinishedTaskChat(rejectedSettled, { now: NOW })).toBe(true)
    expect(shouldFoldFinishedTaskChat(submitted, { now: NOW })).toBe(false)
    expect(shouldFoldFinishedTaskChat(home, { now: NOW })).toBe(false)
  })

  it('keeps unfolded when the owner is viewing it, pinned it, or CLI runs from it', () => {
    const finishedAt = NOW - 2 * HOUR
    const base = chat('c-1', {
      liveSessionId: 'c-1-cleared',
      lastActiveAt: finishedAt - 10_000,
      finishedTask: { delegationId: 'D-1', status: 'accepted', finishedAt }
    })

    expect(shouldFoldFinishedTaskChat(base, { now: NOW })).toBe(true)
    expect(shouldFoldFinishedTaskChat(base, { now: NOW, activeSessionIds: new Set(['c-1']) })).toBe(
      false
    )
    expect(
      shouldFoldFinishedTaskChat(base, { now: NOW, activeSessionIds: new Set(['c-1-cleared']) })
    ).toBe(false)
    expect(shouldFoldFinishedTaskChat({ ...base, self: true }, { now: NOW })).toBe(false)
    expect(shouldFoldFinishedTaskChat({ ...base, isPinned: true }, { now: NOW })).toBe(false)
    expect(shouldFoldFinishedTaskChat(base, { now: NOW, pinnedSessionIds: new Set(['c-1']) })).toBe(
      false
    )
  })

  it('holds unfolded for 24h after post-completion speech, then folds at the 24h boundary', () => {
    const finishedAt = NOW - 30 * HOUR
    const spokenAt = NOW - 10 * HOUR
    const spoken = chat('c-spoken', {
      lastActiveAt: spokenAt,
      finishedTask: { delegationId: 'D-1', status: 'accepted', finishedAt, lastSpokenAt: spokenAt }
    })

    expect(finishedTaskSpokenGraceUntil(spoken)).toBe(spokenAt + FINISHED_TASK_SPEECH_GRACE_MS)
    expect(shouldFoldFinishedTaskChat(spoken, { now: NOW })).toBe(false)
    expect(
      shouldFoldFinishedTaskChat(spoken, { now: spokenAt + FINISHED_TASK_SPEECH_GRACE_MS - 1 })
    ).toBe(false)
    expect(
      shouldFoldFinishedTaskChat(spoken, { now: spokenAt + FINISHED_TASK_SPEECH_GRACE_MS })
    ).toBe(true)
    expect(nextFinishedTaskFoldExpiry([spoken], NOW)).toBe(
      spokenAt + FINISHED_TASK_SPEECH_GRACE_MS
    )
  })

  it('keeps unfolded while there is an unanswered question, pending approval, reply, or live worker', () => {
    const finishedAt = NOW - 4 * HOUR
    const base = chat('c-q', {
      lastActiveAt: finishedAt - 1000,
      finishedTask: { delegationId: 'D-1', status: 'accepted', finishedAt }
    })

    expect(
      shouldFoldFinishedTaskChat(
        { ...base, finishedTask: { ...base.finishedTask!, hasPendingQuestionOrApproval: true } },
        { now: NOW }
      )
    ).toBe(false)
    expect(shouldFoldFinishedTaskChat({ ...base, live: 'needs-you' }, { now: NOW })).toBe(false)
    expect(shouldFoldFinishedTaskChat({ ...base, live: 'replying' }, { now: NOW })).toBe(false)
    expect(shouldFoldFinishedTaskChat({ ...base, runningTotal: 1 }, { now: NOW })).toBe(false)
    expect(
      shouldFoldFinishedTaskChat({ ...base, running: [{ state: 'needs-you' }] }, { now: NOW })
    ).toBe(false)
  })

  it('sorts folded finished tasks by finishedAt descending and stays fast with 500 entries', () => {
    const items = [
      chat('home', { origin: 'home' }),
      ...Array.from({ length: 500 }, (_, i) => {
        const finishedAt = NOW - (500 - i) * 60_000
        return chat(`task-${i}`, {
          lastActiveAt: finishedAt - 1000,
          finishedTask: {
            delegationId: `D-${i}`,
            status: i % 3 === 0 ? 'accepted' : i % 3 === 1 ? 'canceled' : 'rejected',
            finishedAt,
            lastSpokenAt: finishedAt - 1000
          }
        })
      })
    ]

    const started = performance.now()
    const { active, finishedTasks } = partitionFinishedTaskChats(items, (entry) => entry, {
      now: NOW
    })
    const elapsedMs = performance.now() - started

    expect(active.map((entry) => entry.chatId)).toEqual(['home'])
    expect(finishedTasks).toHaveLength(500)
    expect(finishedTasks[0]?.chatId).toBe('task-499')
    expect(finishedTasks.at(-1)?.chatId).toBe('task-0')
    expect(elapsedMs).toBeLessThan(200)
  })
})
