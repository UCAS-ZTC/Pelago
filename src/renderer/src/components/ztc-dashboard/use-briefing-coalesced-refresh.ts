// Coalesced, visibility-gated background refresh driver for Briefing Home data hooks.
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import {
  createCoalescedPollRunner,
  type CoalescedPollRunner
} from '@/lib/source-control/refresh/coalesced-poll-runner'
import {
  getWindowParkVisible,
  subscribeWindowParkVisibility
} from '@/lib/window-activity/window-park-visibility'
import type { BotChangeKind } from '../../../../shared/bots/bot-change-scope'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

const DEFAULT_DEBOUNCE_MS = 250
const DEFAULT_MIN_INTERVAL_MS = 400

/**
 * Coalesces rapid `onBotsChanged` bursts into a single refresh, pauses reads while the window is
 * hidden, and performs one catch-up read when the window returns to view.
 */
export function useBriefingCoalescedRefresh({
  hostId,
  enabled,
  kinds,
  refresh,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  minIntervalMs = DEFAULT_MIN_INTERVAL_MS
}: {
  hostId: ExecutionHostId
  enabled: boolean
  kinds: readonly BotChangeKind[]
  refresh: () => Promise<void>
  debounceMs?: number
  minIntervalMs?: number
}): {
  scheduleImmediate: (options?: { force?: boolean }) => void
} {
  const refreshRef = useRef(refresh)
  const enabledRef = useRef(enabled)
  // Before the effects below read them.
  useLayoutEffect(() => {
    refreshRef.current = refresh
    enabledRef.current = enabled
  })

  const runnerRef = useRef<CoalescedPollRunner | null>(null)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const missedWhileHiddenRef = useRef(false)

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    const runner = createCoalescedPollRunner(() => refreshRef.current(), {
      minIntervalMs
    })
    runnerRef.current = runner
    return () => {
      clearDebounce()
      missedWhileHiddenRef.current = false
      runner.dispose()
      if (runnerRef.current === runner) {
        runnerRef.current = null
      }
    }
  }, [clearDebounce, minIntervalMs])

  const scheduleImmediate = useCallback(
    (options?: { force?: boolean }) => {
      if (!enabledRef.current) {
        return
      }
      clearDebounce()
      if (!options?.force && !getWindowParkVisible()) {
        missedWhileHiddenRef.current = true
        return
      }
      missedWhileHiddenRef.current = false
      runnerRef.current?.run({ changeSignal: true })
    },
    [clearDebounce]
  )

  const kindsKey = kinds.join(',')

  useEffect(() => {
    if (!enabled) {
      clearDebounce()
      missedWhileHiddenRef.current = false
      return
    }
    const kindList = kindsKey.split(',').filter(Boolean) as BotChangeKind[]
    const stopBots = onBotsChanged(
      () => {
        if (!getWindowParkVisible()) {
          missedWhileHiddenRef.current = true
          clearDebounce()
          return
        }
        clearDebounce()
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null
          if (!enabledRef.current) {
            return
          }
          if (!getWindowParkVisible()) {
            missedWhileHiddenRef.current = true
            return
          }
          runnerRef.current?.run({ changeSignal: true })
        }, debounceMs)
      },
      hostId,
      { kinds: kindList }
    )

    const stopVisibility = subscribeWindowParkVisibility(() => {
      if (getWindowParkVisible() && missedWhileHiddenRef.current && enabledRef.current) {
        missedWhileHiddenRef.current = false
        clearDebounce()
        runnerRef.current?.run({ changeSignal: true })
      }
    })

    return () => {
      stopBots()
      stopVisibility()
      clearDebounce()
    }
  }, [clearDebounce, debounceMs, enabled, hostId, kindsKey])

  return { scheduleImmediate }
}
