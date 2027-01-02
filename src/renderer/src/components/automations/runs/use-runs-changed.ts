// Says when a run began, ended or changed on one of these computers, so that an open list of runs can follow.
import { useEffect, useRef } from 'react'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { BotChangeKind } from '../../../../../shared/bots/bot-change-scope'
import { LOCAL_EXECUTION_HOST_ID, toRuntimeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  AUTOMATIONS_CHANGED_EVENT,
  automationsChangedWindowDetail
} from '../events/automations-changed-window-event'

/** Schedules, tasks, workflows, event rules; and the end of a turn an event opened. */
const RUN_KINDS: readonly BotChangeKind[] = ['automations', 'org', 'pipelines', 'events', 'status']
/** Changes come in bursts while somebody works; they are read together. */
const CHANGES_TOGETHER_MS = 1_000

/** `reread` is never called again before it is done, and while the window is hidden only once it shows again. */
export function useRunsChanged({
  enabled,
  hostIds,
  reread
}: {
  enabled: boolean
  hostIds: readonly string[]
  reread: () => Promise<void>
}): void {
  const latest = useRef({ hostIds, reread })
  useEffect(() => {
    latest.current = { hostIds, reread }
  }, [hostIds, reread])

  useEffect(() => {
    if (!enabled) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let isReading = false
    let isStale = false
    let isOver = false
    const readSoon = (): void => {
      if (isOver || timer !== undefined || isReading || document.visibilityState !== 'visible') {
        return
      }
      timer = setTimeout(() => {
        timer = undefined
        isStale = false
        isReading = true
        void latest.current
          .reread()
          .catch((error: unknown) => console.warn('[automations] the list of runs could not be read again:', error))
          .finally(() => {
            isReading = false
            if (isStale) {
              readSoon()
            }
          })
      }, CHANGES_TOGETHER_MS)
    }
    const changed = (hostId: string): void => {
      if (latest.current.hostIds.includes(hostId)) {
        isStale = true
        readSoon()
      }
    }
    const stopBots = onBotsChanged(changed, undefined, { kinds: RUN_KINDS })
    // A company without employees is told of its schedules only here.
    const onAutomations = (event: Event): void => {
      const { environmentId } = automationsChangedWindowDetail(event)
      changed(environmentId ? toRuntimeExecutionHostId(environmentId) : LOCAL_EXECUTION_HOST_ID)
    }
    const onVisible = (): void => {
      if (isStale) {
        readSoon()
      }
    }
    window.addEventListener(AUTOMATIONS_CHANGED_EVENT, onAutomations)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      isOver = true
      clearTimeout(timer)
      stopBots()
      window.removeEventListener(AUTOMATIONS_CHANGED_EVENT, onAutomations)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled])
}
