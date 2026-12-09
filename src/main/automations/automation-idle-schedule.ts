// Manages AutomationService's periodic timer so zero-automation / zero-bot installs stay completely idle.
import type { Store } from '../persistence/loading-store/store'

export type AutomationIdleSchedule = {
  sync: () => void
  stop: () => void
}

export function hasScheduledAutomationWork(store: Store): boolean {
  if (store.listAutomations().length > 0) {
    return true
  }
  return store.getSettings().botsEnabled !== false && store.getBots().length > 0
}

export function createAutomationIdleSchedule(
  store: Store,
  tickMs: number,
  onTick: () => void
): AutomationIdleSchedule {
  let timer: ReturnType<typeof setInterval> | null = null
  let stopped = false

  const sync = (): void => {
    if (stopped) {
      return
    }
    if (hasScheduledAutomationWork(store)) {
      if (!timer) {
        timer = setInterval(onTick, tickMs)
        timer.unref?.()
      }
      return
    }
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }

  const unsubscribe = store.onStateWritten(sync)
  sync()

  return {
    sync,
    stop: () => {
      stopped = true
      unsubscribe()
      if (timer) {
        clearInterval(timer)
        timer = null
      }
    }
  }
}
