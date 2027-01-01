import { describe, expect, it } from 'vitest'
import {
  ARCHIVED_CHAT_AFTER_MS,
  archivedChatActivityAt,
  archivedChatExpiryAt,
  isArchivedChat,
  partitionBotChatsWithArchive,
  type ArchivedChatCandidate
} from './bot-archived-chats'

const SECOND = 1_000
const HOUR = 60 * 60 * 1_000
const DAY = 24 * HOUR
const NOW = 1_760_000_000_000

function finishedChat(
  chatId: string,
  opts: {
    finishedAt?: number
    lastSpokenAt?: number
    lastActiveAt?: number
    status?: 'accepted' | 'canceled' | 'rejected' | 'submitted' | 'in_progress' | 'failed'
    hasPendingQuestionOrApproval?: boolean
    extra?: Partial<ArchivedChatCandidate>
  } = {}
): ArchivedChatCandidate {
  const finishedAt = 'finishedAt' in opts ? (opts.finishedAt as number) : NOW - 8 * DAY
  const lastActiveAt = 'lastActiveAt' in opts ? (opts.lastActiveAt as number) : finishedAt
  return {
    chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt,
    finishedTask: {
      delegationId: `D-${chatId}`,
      status: opts.status ?? 'accepted',
      finishedAt,
      ...(opts.lastSpokenAt !== undefined ? { lastSpokenAt: opts.lastSpokenAt } : {}),
      ...(opts.hasPendingQuestionOrApproval ? { hasPendingQuestionOrApproval: true } : {})
    },
    ...opts.extra
  }
}

function routineChat(
  chatId: string,
  opts: {
    finishedAt?: number
    lastActiveAt?: number
    taskKey?: string
    taskName?: string
    ownerSpoke?: boolean
    needsAttention?: boolean
    extra?: Partial<ArchivedChatCandidate>
  } = {}
): ArchivedChatCandidate {
  const finishedAt = 'finishedAt' in opts ? (opts.finishedAt as number) : NOW - 8 * DAY
  const lastActiveAt = 'lastActiveAt' in opts ? (opts.lastActiveAt as number) : finishedAt
  return {
    chatId,
    origin: 'automation',
    live: 'idle',
    lastActiveAt,
    routineRun: {
      taskKey: opts.taskKey ?? 'auto:morning',
      taskName: opts.taskName ?? 'Morning Check',
      source: 'scheduled',
      runId: `run-${chatId}`,
      finishedAt,
      ...(opts.ownerSpoke ? { ownerSpoke: true } : {}),
      ...(opts.needsAttention ? { needsAttention: true } : {})
    },
    ...opts.extra
  }
}

describe('isArchivedChat', () => {
  it('does not archive at 7 days minus 1 second, and archives at exact 7 days', () => {
    const justUnder = finishedChat('under', {
      finishedAt: NOW - ARCHIVED_CHAT_AFTER_MS + SECOND,
      lastSpokenAt: NOW - ARCHIVED_CHAT_AFTER_MS + SECOND,
      lastActiveAt: NOW - ARCHIVED_CHAT_AFTER_MS + SECOND
    })
    const exact = finishedChat('exact', {
      finishedAt: NOW - ARCHIVED_CHAT_AFTER_MS,
      lastSpokenAt: NOW - ARCHIVED_CHAT_AFTER_MS,
      lastActiveAt: NOW - ARCHIVED_CHAT_AFTER_MS
    })
    const routineJustUnder = routineChat('r-under', {
      finishedAt: NOW - ARCHIVED_CHAT_AFTER_MS + SECOND,
      lastActiveAt: NOW - ARCHIVED_CHAT_AFTER_MS + SECOND
    })
    const routineExact = routineChat('r-exact', {
      finishedAt: NOW - ARCHIVED_CHAT_AFTER_MS,
      lastActiveAt: NOW - ARCHIVED_CHAT_AFTER_MS
    })

    expect(isArchivedChat(justUnder, { now: NOW })).toBe(false)
    expect(isArchivedChat(exact, { now: NOW })).toBe(true)
    expect(isArchivedChat(routineJustUnder, { now: NOW })).toBe(false)
    expect(isArchivedChat(routineExact, { now: NOW })).toBe(true)
  })

  it('uses the latest of finishedAt, lastSpokenAt, and lastActiveAt, and immediately returns when someone speaks again', () => {
    // Finished 10 days ago, quiet -> archived.
    const base = finishedChat('revived', {
      finishedAt: NOW - 10 * DAY,
      lastSpokenAt: NOW - 10 * DAY,
      lastActiveAt: NOW - 10 * DAY
    })
    expect(isArchivedChat(base, { now: NOW })).toBe(true)

    // Someone speaks now -> immediately unarchived (and unfolded).
    const afterSpeech = finishedChat('revived', {
      finishedAt: NOW - 10 * DAY,
      lastSpokenAt: NOW - 5 * SECOND,
      lastActiveAt: NOW - 5 * SECOND
    })
    expect(isArchivedChat(afterSpeech, { now: NOW })).toBe(false)

    // Even after the 24h speech grace expires (e.g. spoken 3 days ago), still < 7 days -> folded, not archived.
    const spokenThreeDaysAgo = finishedChat('spoken-3d', {
      finishedAt: NOW - 10 * DAY,
      lastSpokenAt: NOW - 3 * DAY,
      lastActiveAt: NOW - 10 * DAY
    })
    expect(isArchivedChat(spokenThreeDaysAgo, { now: NOW })).toBe(false)

    // If only lastActiveAt was updated 2 days ago, still < 7 days -> not archived.
    const activeTwoDaysAgo = finishedChat('active-2d', {
      finishedAt: NOW - 10 * DAY,
      lastSpokenAt: NOW - 10 * DAY,
      lastActiveAt: NOW - 2 * DAY
    })
    expect(isArchivedChat(activeTwoDaysAgo, { now: NOW })).toBe(false)

    // Routine run where owner spoke -> immediately returns (neither folded nor archived).
    const routineSpoken = routineChat('r-spoke', {
      finishedAt: NOW - 10 * DAY,
      lastActiveAt: NOW - 10 * DAY,
      ownerSpoke: true
    })
    expect(isArchivedChat(routineSpoken, { now: NOW })).toBe(false)
  })

  it('allows host sentinel lastSpokenAt=0 (canceled/legacy) while rejecting missing or corrupted timestamps', () => {
    const canceledSentinel = finishedChat('canceled-0', {
      status: 'canceled',
      finishedAt: NOW - 8 * DAY,
      lastSpokenAt: 0,
      lastActiveAt: NOW - 8 * DAY
    })
    expect(isArchivedChat(canceledSentinel, { now: NOW })).toBe(true)

    const badValues: unknown[] = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -100, undefined, null, '2026-01-01']
    for (const bad of badValues) {
      expect(
        isArchivedChat(
          finishedChat('bad-fin', { finishedAt: bad as number, lastActiveAt: NOW - 10 * DAY }),
          { now: NOW }
        )
      ).toBe(false)
      expect(
        isArchivedChat(
          finishedChat('bad-active', { finishedAt: NOW - 10 * DAY, lastActiveAt: bad as number }),
          { now: NOW }
        )
      ).toBe(false)
      expect(
        isArchivedChat(
          routineChat('bad-r-fin', { finishedAt: bad as number, lastActiveAt: NOW - 10 * DAY }),
          { now: NOW }
        )
      ).toBe(false)
      expect(isArchivedChat(canceledSentinel, { now: bad as number })).toBe(false)
    }

    // Corrupted non-zero lastSpokenAt also fails closed.
    for (const badSpoken of [Number.NaN, Number.POSITIVE_INFINITY, -5, 'bad' as unknown as number]) {
      expect(
        isArchivedChat(
          finishedChat('bad-spoken', {
            finishedAt: NOW - 10 * DAY,
            lastSpokenAt: badSpoken,
            lastActiveAt: NOW - 10 * DAY
          }),
          { now: NOW }
        )
      ).toBe(false)
    }
  })

  it('never archives pinned, viewed, running, awaiting answer/approval, draft, side, group, or Home chats', () => {
    const oldFinished = finishedChat('old-1', {
      finishedAt: NOW - 30 * DAY,
      lastActiveAt: NOW - 30 * DAY,
      extra: { liveSessionId: 'old-1-live' }
    })

    // Pinned / viewed / self / draft.
    expect(isArchivedChat({ ...oldFinished, isPinned: true }, { now: NOW })).toBe(false)
    expect(isArchivedChat(oldFinished, { now: NOW, pinnedSessionIds: new Set(['old-1']) })).toBe(false)
    expect(isArchivedChat(oldFinished, { now: NOW, pinnedSessionIds: new Set(['old-1-live']) })).toBe(false)
    expect(isArchivedChat(oldFinished, { now: NOW, activeSessionIds: new Set(['old-1']) })).toBe(false)
    expect(isArchivedChat(oldFinished, { now: NOW, activeSessionIds: new Set(['old-1-live']) })).toBe(false)
    expect(isArchivedChat({ ...oldFinished, self: true }, { now: NOW })).toBe(false)
    expect(isArchivedChat({ ...oldFinished, hasUnsentDraft: true }, { now: NOW })).toBe(false)
    expect(isArchivedChat(oldFinished, { now: NOW, draftSessionIds: new Set(['old-1-live']) })).toBe(false)

    // Running / waiting on owner / pending approval.
    expect(isArchivedChat({ ...oldFinished, live: 'replying' }, { now: NOW })).toBe(false)
    expect(isArchivedChat({ ...oldFinished, live: 'needs-you' }, { now: NOW })).toBe(false)
    expect(isArchivedChat({ ...oldFinished, runningTotal: 1 }, { now: NOW })).toBe(false)
    expect(
      isArchivedChat(
        finishedChat('pending-app', {
          finishedAt: NOW - 30 * DAY,
          lastActiveAt: NOW - 30 * DAY,
          hasPendingQuestionOrApproval: true
        }),
        { now: NOW }
      )
    ).toBe(false)
    expect(
      isArchivedChat(
        finishedChat('submitted-app', {
          status: 'submitted',
          finishedAt: NOW - 30 * DAY,
          lastActiveAt: NOW - 30 * DAY
        }),
        { now: NOW }
      )
    ).toBe(false)
    expect(
      isArchivedChat(
        routineChat('routine-needs', {
          finishedAt: NOW - 30 * DAY,
          lastActiveAt: NOW - 30 * DAY,
          needsAttention: true
        }),
        { now: NOW }
      )
    ).toBe(false)

    // User-opened side chat, Home chat, and group room chat NEVER auto-archive.
    const sideChat: ArchivedChatCandidate = {
      chatId: 'user-side-chat',
      origin: 'side',
      live: 'idle',
      lastActiveAt: NOW - 60 * DAY
    }
    const homeChat = finishedChat('home-chat', {
      finishedAt: NOW - 60 * DAY,
      lastActiveAt: NOW - 60 * DAY,
      extra: { origin: 'home', home: true }
    })
    const groupChat = finishedChat('bot-group-member-grp-1-bot-1', {
      finishedAt: NOW - 60 * DAY,
      lastActiveAt: NOW - 60 * DAY
    })
    expect(isArchivedChat(sideChat, { now: NOW })).toBe(false)
    expect(isArchivedChat(homeChat, { now: NOW })).toBe(false)
    expect(isArchivedChat(groupChat, { now: NOW })).toBe(false)
  })

  it('partitions into active, non-archived finished tasks, non-archived routine groups, and archived (newest first)', () => {
    const items: ArchivedChatCandidate[] = [
      { chatId: 'home', origin: 'home', live: 'idle', lastActiveAt: NOW - HOUR },
      { chatId: 'side', origin: 'side', live: 'idle', lastActiveAt: NOW - 30 * DAY },
      finishedChat('fin-fresh', { finishedAt: NOW - 2 * DAY, lastActiveAt: NOW - 2 * DAY }),
      finishedChat('fin-arch-older', { finishedAt: NOW - 15 * DAY, lastActiveAt: NOW - 15 * DAY }),
      finishedChat('fin-arch-newer', { finishedAt: NOW - 8 * DAY, lastActiveAt: NOW - 8 * DAY }),
      routineChat('r-fresh', { finishedAt: NOW - 3 * DAY, lastActiveAt: NOW - 3 * DAY }),
      routineChat('r-arch', { finishedAt: NOW - 10 * DAY, lastActiveAt: NOW - 10 * DAY })
    ]

    const result = partitionBotChatsWithArchive(items, (item) => item, { now: NOW })
    expect(result.active.map((c) => c.chatId)).toEqual(['home', 'side'])
    expect(result.finishedTasks.map((c) => c.chatId)).toEqual(['fin-fresh'])
    expect(result.routineGroups).toHaveLength(1)
    expect(result.routineGroups[0]?.items.map((c) => c.chatId)).toEqual(['r-fresh'])
    expect(result.archived.map((c) => c.chatId)).toEqual([
      'fin-arch-newer',
      'r-arch',
      'fin-arch-older'
    ])
    expect(archivedChatActivityAt(items[4]!)).toBe(NOW - 8 * DAY)
    expect(archivedChatExpiryAt(items[2]!)).toBe(NOW - 2 * DAY + ARCHIVED_CHAT_AFTER_MS)
  })
})
