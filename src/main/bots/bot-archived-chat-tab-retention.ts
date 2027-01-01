// Periodic fail-closed sweep closing open tabs for archived bot chats without ending those conversations.
import type { Bot } from '../../shared/bot-types'
import {
  archivedChatActivityAt,
  isArchivedChat,
  type ArchivedChatCandidate,
  type ArchivedChatContext
} from '../../shared/bots/bot-archived-chats'

/** First sweep waits 5 minutes after startup so window, drafts, and stores have settled. */
export const ARCHIVED_CHAT_FIRST_SWEEP_DELAY_MS = 5 * 60 * 1000
/** Subsequent sweeps run once per hour. */
export const ARCHIVED_CHAT_SWEEP_INTERVAL_MS = 60 * 60 * 1000
/** Hard upper bound on tabs closed in a single sweep. */
export const ARCHIVED_CHAT_MAX_CLOSES_PER_SWEEP = 50

export type ArchivedChatTabCandidate = {
  bot: Bot
  worktreeId: string
  tabId: string
  /** Concrete session ID held by the open tab (may be a /clear successor of `chat.chatId`). */
  tabSessionId: string
  /** Canonical and live session IDs for this chat, checked against pin/active/draft/running guards. */
  sessionIds: readonly string[]
  chat: ArchivedChatCandidate & { closed: boolean }
  ctx: Omit<ArchivedChatContext, 'now'>
}

export type ArchivedChatTabSweepResult = {
  closed: number
  skippedBots: number
  capped: boolean
}

export type BotArchivedChatTabRetentionDeps = {
  listBots: () => readonly Bot[]
  /** Returns open-tab candidates for one bot, or `null` on any read/store failure (fail-closed). */
  readBotCandidates: (bot: Bot) => Promise<readonly ArchivedChatTabCandidate[] | null>
  /** True while any session in the chat lineage is starting or running a live agent process. */
  isSessionRunning: (sessionIds: readonly string[]) => boolean
  /** Closes only the tab (keeping the chat open in background, never marking `closed`); returns true if closed. */
  closeTab: (candidate: ArchivedChatTabCandidate) => Promise<boolean>
  now?: () => number
  firstDelayMs?: number
  intervalMs?: number
  maxClosesPerSweep?: number
}

export type BotArchivedChatTabRetention = {
  start: () => void
  dispose: () => void
  sweep: () => Promise<ArchivedChatTabSweepResult>
}

export function createBotArchivedChatTabRetention(
  deps: BotArchivedChatTabRetentionDeps
): BotArchivedChatTabRetention {
  const nowFn = deps.now ?? Date.now
  const firstDelayMs = deps.firstDelayMs ?? ARCHIVED_CHAT_FIRST_SWEEP_DELAY_MS
  const intervalMs = deps.intervalMs ?? ARCHIVED_CHAT_SWEEP_INTERVAL_MS
  const maxClosesPerSweep = deps.maxClosesPerSweep ?? ARCHIVED_CHAT_MAX_CLOSES_PER_SWEEP
  let timer: ReturnType<typeof setTimeout> | null = null
  let started = false
  let disposed = false
  let sweeping: Promise<ArchivedChatTabSweepResult> | null = null

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const scheduleNext = (delayMs: number): void => {
    clearTimer()
    if (disposed) {
      return
    }
    timer = setTimeout(() => {
      timer = null
      void sweep().finally(() => {
        if (!disposed) {
          scheduleNext(intervalMs)
        }
      })
    }, delayMs)
    timer.unref?.()
  }

  const sweepOnce = async (): Promise<ArchivedChatTabSweepResult> => {
    if (disposed) {
      return { closed: 0, skippedBots: 0, capped: false }
    }
    let bots: readonly Bot[]
    try {
      bots = deps.listBots()
    } catch (error) {
      console.warn('[bots] archived chat tab sweep skipped: failed to list bots', error)
      return { closed: 0, skippedBots: 1, capped: false }
    }

    const now = nowFn()
    let closed = 0
    let skippedBots = 0
    let capped = false

    for (const bot of bots) {
      if (disposed) {
        break
      }
      if (closed >= maxClosesPerSweep) {
        capped = true
        break
      }
      let candidates: readonly ArchivedChatTabCandidate[] | null
      try {
        candidates = await deps.readBotCandidates(bot)
      } catch (error) {
        console.warn('[bots] archived chat tab sweep failed closed for bot', {
          botId: bot.id,
          error
        })
        skippedBots += 1
        continue
      }
      if (candidates === null) {
        skippedBots += 1
        continue
      }

      const eligible: { candidate: ArchivedChatTabCandidate; activityAt: number }[] = []
      for (const candidate of candidates) {
        if (
          candidate.chat.closed ||
          candidate.chat.home ||
          candidate.chat.origin === 'home' ||
          !candidate.tabId ||
          !candidate.tabSessionId
        ) {
          continue
        }
        if (deps.isSessionRunning(candidate.sessionIds)) {
          continue
        }
        if (!isArchivedChat(candidate.chat, { ...candidate.ctx, now })) {
          continue
        }
        const activityAt = archivedChatActivityAt(candidate.chat)
        if (activityAt === null) {
          continue
        }
        eligible.push({ candidate, activityAt })
      }

      // Close oldest archived tabs first when approaching the per-sweep cap.
      eligible.sort(
        (a, b) =>
          a.activityAt - b.activityAt ||
          (a.candidate.chat.chatId < b.candidate.chat.chatId
            ? -1
            : a.candidate.chat.chatId > b.candidate.chat.chatId
              ? 1
              : 0)
      )

      for (const { candidate } of eligible) {
        if (disposed) {
          break
        }
        if (closed >= maxClosesPerSweep) {
          capped = true
          break
        }
        if (deps.isSessionRunning(candidate.sessionIds)) {
          continue
        }
        try {
          if (await deps.closeTab(candidate)) {
            closed += 1
          }
        } catch (error) {
          console.warn('[bots] failed to close archived chat tab', {
            botId: bot.id,
            chatId: candidate.chat.chatId,
            error
          })
        }
      }
    }

    return { closed, skippedBots, capped }
  }

  const sweep = (): Promise<ArchivedChatTabSweepResult> => {
    sweeping ??= sweepOnce().finally(() => {
      sweeping = null
    })
    return sweeping
  }

  const start = (): void => {
    if (disposed || started) {
      return
    }
    started = true
    scheduleNext(firstDelayMs)
  }

  const dispose = (): void => {
    disposed = true
    clearTimer()
  }

  return { start, dispose, sweep }
}
