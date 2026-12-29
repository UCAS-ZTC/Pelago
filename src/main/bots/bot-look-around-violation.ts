// Tracks look-around runs stopped for attempting non-read work, and discards their partial suggestions.
import { botFailure, botFailureEnglishTable } from '../../shared/bots/bot-failure-copy'
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { StoredSuggestion } from './bot-look-around-state'
import type { BotTurnEnd } from './bot-run-turn-watch'

/** A look still going after this long awake is stopped on its host and recorded as stopped. */
export const LOOK_RUN_LIMIT_MS = 10 * 60 * 1000

export const LOOK_FAILURE_CODES = {
  unfinished: botFailure('lookUnfinished'),
  timedOut: botFailure('lookTimedOut', { minutes: LOOK_RUN_LIMIT_MS / 60_000 }),
  interrupted: botFailure('lookInterrupted'),
  couldNotStart: botFailure('lookCouldNotStart'),
  asleep: botFailure('lookAsleep'),
  stoppedNotReadOnly: botFailure('lookStoppedNotReadOnly')
}

export const LOOK_FAILURES = botFailureEnglishTable(LOOK_FAILURE_CODES)

export function lookFailureOf(ended: BotTurnEnd | 'timed_out'): string | undefined {
  if (ended === 'timed_out') {
    return LOOK_FAILURES.timedOut
  }
  return 'outcome' in ended && ended.outcome === 'success' ? undefined : LOOK_FAILURES.unfinished
}

const violations = new BoundedMap<string, string>({ maxEntries: 256 })

export function recordLookAroundReadOnlyViolation(sessionId: string, reason: string): void {
  violations.set(sessionId, reason)
}

export function hasLookAroundReadOnlyViolation(sessionId: string): boolean {
  return violations.has(sessionId)
}

export function readLookAroundReadOnlyViolation(sessionId: string): string | undefined {
  return violations.get(sessionId)
}

export function clearLookAroundReadOnlyViolation(sessionId: string): void {
  violations.delete(sessionId)
}

/** Removes suggestions created by `sessionId` and restores any earlier open suggestion it re-suggested,
 *  preserving any owner resolution (Started/Dismissed) that landed during the run. */
export function discardRunSuggestions(
  current: readonly StoredSuggestion[],
  sessionId: string,
  before: readonly StoredSuggestion[] | undefined
): StoredSuggestion[] {
  const priorById = new Map((before ?? []).map((entry) => [entry.id, entry]))
  const kept: StoredSuggestion[] = []
  for (const entry of current) {
    if (entry.runSessionId !== sessionId) {
      kept.push(entry)
      continue
    }
    const prior = priorById.get(entry.id)
    if (prior) {
      kept.push(
        entry.status === 'open'
          ? prior
          : {
              ...prior,
              status: entry.status,
              ...(entry.resolvedAt !== undefined ? { resolvedAt: entry.resolvedAt } : {})
            }
      )
    }
  }
  return kept
}
