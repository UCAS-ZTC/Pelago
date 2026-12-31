// Shared emergency-stop active-session cancellation and lifecycle settlement helpers for background bot runners.
import type { Bot } from '../../shared/bot-types'
import { botLookAround, lookAroundSupported } from '../../shared/bots/bot-look-around'
import { botTidyUp } from '../../shared/bots/bot-tidy-up'
import type { BotMemoryHistoryRow } from '../../shared/bots/bot-memory-history'
import { endRun, withoutBackgroundRun, type BotLookState } from './bot-look-around-state'
import { LOOK_FAILURES } from './bot-look-around-violation'
import {
  endTidyUp,
  TIDY_UP_FAILURES,
  tidyUpOfferedNow,
  tidyUpState,
  type BotTidyUpState,
  type TidyUpApplied
} from './bot-memory-tidy-up'
import { abandonedTidyUps } from './bot-memory-tidy-up-abandoned'
import type { BotTidyUpRunnerDeps } from './bot-memory-tidy-up-runner-deps'
import {
  type Applying,
  type Ended,
  recordTidyUpEnd,
  settleLateTidyUpApply
} from './bot-memory-tidy-up-completion'
import type { TidyUpHistoryReads } from './bot-memory-tidy-up-reply'
import type { UnsettledBotSessions } from './bot-unsettled-sessions'

export type LookNowRefusalReason = 'not_found' | 'unsupported' | 'off' | 'paused' | 'running'

export function stopActiveBackgroundSessions(
  sessionIds: Iterable<string>,
  turnRunning: (sessionId: string) => boolean,
  stopTurn: (sessionId: string) => Promise<unknown>
): number {
  let stopped = 0
  for (const sessionId of sessionIds) {
    if (turnRunning(sessionId)) {
      void stopTurn(sessionId).catch(() => {})
      stopped += 1
    }
  }
  return stopped
}

export function resolveLookNowRefusal(
  bot: Bot | undefined,
  running: boolean
): LookNowRefusalReason | null {
  if (!bot) {
    return 'not_found'
  }
  if (!lookAroundSupported(bot.agent)) {
    return 'unsupported'
  }
  if (!botLookAround(bot).on) {
    return 'off'
  }
  if (bot.paused) {
    return 'paused'
  }
  return running ? 'running' : null
}

export function finalizeTidyUpRunState(input: {
  deps: BotTidyUpRunnerDeps
  bot: Bot
  sessionId: string
  startedAt: number
  chatCount: number
  deferred: boolean
  begun: boolean
  before: BotTidyUpState | undefined
  ended: Ended
  applied: TidyUpApplied | null
  applying: Applying | undefined
  readAt: number
  historyRows: BotMemoryHistoryRow[]
  history: TidyUpHistoryReads
  unsettled: UnsettledBotSessions
  change: (botId: string, next: (state: BotTidyUpState) => BotTidyUpState) => void
  dropSlot: (botId: string) => void
}): void {
  const run = {
    bot: input.bot,
    sessionId: input.sessionId,
    startedAt: input.startedAt,
    chatCount: input.chatCount
  }
  if (input.deferred) {
    input.change(input.bot.id, (state) => withoutBackgroundRun(state, input.sessionId, input.before))
    void input.deps.sessions.release(input.sessionId)
  } else if (input.begun) {
    const { sessions, turnRunning } = input.deps
    if (recordTidyUpEnd(input.deps, run, input.ended, input.applied, input.historyRows)) {
      input.unsettled.finish(input.bot.id, input.sessionId, turnRunning, sessions.release)
    } else {
      void sessions.release(input.sessionId)
    }
  }
  if (input.applying && 'error' in input.ended) {
    void settleLateTidyUpApply(input.deps, {
      run,
      applying: input.applying,
      readAt: input.readAt,
      failure: input.ended.error,
      history: input.history,
      drop: () => input.dropSlot(input.bot.id)
    }).catch((error: unknown) =>
      console.warn('[bots] could not reconcile a late Tidy-up', error)
    )
  } else {
    input.dropSlot(input.bot.id)
  }
}

export function closeAbandonedLookRuns(
  bots: readonly Bot[],
  store: { get: (botId: string) => BotLookState },
  ownSessions: ReadonlyMap<string, unknown>,
  now: number,
  change: (botId: string, next: (state: BotLookState) => BotLookState) => void
): void {
  for (const bot of bots) {
    for (const run of store.get(bot.id).runs) {
      if (run.endedAt === undefined && !ownSessions.has(run.sessionId)) {
        change(bot.id, (state) => endRun(state, run.sessionId, now, LOOK_FAILURES.interrupted))
      }
    }
  }
}

export function closeAbandonedTidyUpRuns(
  bots: readonly Bot[],
  store: BotTidyUpRunnerDeps['store'],
  ownSessions: ReadonlySet<string>,
  now: number,
  change: (botId: string, next: (state: BotTidyUpState) => BotTidyUpState) => void
): void {
  const cutOff = { error: TIDY_UP_FAILURES.unfinished, alerted: false }
  for (const { botId, sessionId } of abandonedTidyUps(bots, store, ownSessions)) {
    change(botId, (state) => endTidyUp(state, sessionId, now, cutOff))
  }
}

export function resolveDueTidyUpTick(input: {
  bots: readonly Bot[]
  now: number
  powerSettled: boolean
  isDueBot: (bot: Bot) => boolean
  hasNightlyTick: boolean
  isNightlyTickDue?: (now: number) => boolean
}): { botDue: boolean; nightlyDue: boolean; dueBots: Bot[] } {
  const settled = input.bots.some((bot) => botTidyUp(bot).on) && input.powerSettled
  const dueBots = settled ? input.bots.filter((bot) => input.isDueBot(bot)) : []
  const nightlyDue = Boolean(
    input.hasNightlyTick &&
      input.bots.length > 0 &&
      input.powerSettled &&
      (!input.isNightlyTickDue || input.isNightlyTickDue(input.now))
  )
  return { botDue: dueBots.length > 0, nightlyDue, dueBots }
}

/** Runs one scheduled tidy-up tick pass, keeping maintenance active while skipping new runs during emergency stop. */
export async function runScheduledTidyUpTick(input: {
  deps: BotTidyUpRunnerDeps
  pruneUnsettled?: () => void
  closeAbandoned: (bots: readonly Bot[], now: number) => void
  change: (botId: string, next: (state: BotTidyUpState) => BotTidyUpState | null) => void
  scheduledMayStart: (bot: Bot, now: number) => boolean
  startScheduled: (bot: Bot) => void
}): Promise<void> {
  const hasDeps = typeof input.deps.now === 'function' && typeof input.deps.bots === 'function'
  const now = hasDeps ? input.deps.now() : Date.now()
  const bots = hasDeps ? input.deps.bots() : []
  if (hasDeps) {
    input.pruneUnsettled?.()
    input.closeAbandoned(bots, now)
    bots
      .filter((bot) => tidyUpOfferedNow(bot, tidyUpState(input.deps.store.get(bot.id)), now))
      .forEach((bot) => input.change(bot.id, (state) => tidyUpOfferedNow(bot, state, now)))
  }
  if (input.deps.isEmergencyStopped && (await input.deps.isEmergencyStopped().catch(() => true))) {
    return
  }
  const { botDue, nightlyDue } = resolveDueTidyUpTick({
    bots,
    now,
    powerSettled: input.deps.power.settled(),
    isDueBot: (bot) => input.scheduledMayStart(bot, now),
    hasNightlyTick: Boolean(input.deps.onNightlyTick),
    isNightlyTickDue: input.deps.isNightlyTickDue
  })
  if ((botDue || nightlyDue) && (await input.deps.power.checkFullWake())) {
    if (input.deps.isEmergencyStopped && (await input.deps.isEmergencyStopped().catch(() => true))) {
      return
    }
    // Re-evaluate eligibility after awaiting full wake so tidyNow, pause, or busy state never races.
    const freshNow = input.deps.now()
    const freshBots = input.deps.bots()
    const fresh = resolveDueTidyUpTick({
      bots: freshBots,
      now: freshNow,
      powerSettled: input.deps.power.settled(),
      isDueBot: (bot) => input.scheduledMayStart(bot, freshNow),
      hasNightlyTick: Boolean(input.deps.onNightlyTick),
      isNightlyTickDue: input.deps.isNightlyTickDue
    })
    if (fresh.botDue) {
      fresh.dueBots.forEach((bot) => input.startScheduled(bot))
    }
    if (fresh.nightlyDue) {
      input.deps.onNightlyTick?.()
    }
  }
}

/** Runs look-around tick maintenance before emergency-stop checks so abandoned runs still close. */
export function prepareLookAroundTick(input: {
  now: (() => number) | undefined
  bots: (() => readonly Bot[]) | undefined
  pruneUnsettled: () => void
  closeAbandoned: (bots: readonly Bot[], now: number) => void
}): { now: number; bots: readonly Bot[] } {
  const hasDeps = typeof input.now === 'function' && typeof input.bots === 'function'
  const now = hasDeps ? input.now!() : Date.now()
  const bots = hasDeps ? input.bots!() : []
  if (hasDeps) {
    input.pruneUnsettled()
    input.closeAbandoned(bots, now)
  }
  return { now, bots }
}
