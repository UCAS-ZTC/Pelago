// Non-blocking async-iterator runner & per-iteration abort/approval binding for `DirectStreamWatchdog`.
import {
  hasPendingExecutionApprovalForSession,
  onExecutionApprovalPendingChanged
} from '../bots/pelago-org/pelago-exec-approval-registry'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { DirectStreamWatchdog } from './pelago-direct-stream-watchdog'
import type { DirectStreamWatchdogOptions } from './pelago-direct-stream-watchdog-events'

export function resolveStreamWatchdog(
  input?: DirectStreamWatchdog | DirectStreamWatchdogOptions
): { watchdog: DirectStreamWatchdog; owned: boolean } {
  if (input instanceof DirectStreamWatchdog) {
    return { watchdog: input, owned: false }
  }
  return { watchdog: new DirectStreamWatchdog(input), owned: true }
}

/**
 * Creates a per-iteration `DirectStreamWatchdog` linked directly to an `AbortController`
 * (so timeout aborts upstream HTTP fetch/sockets/inflight immediately) and wired to live
 * human-approval pause/resume events (`prompts` + `pelago-exec-approval-registry`).
 */
export function createDirectIterationWatchdogBinding(params: {
  sessionId: string
  signal: AbortSignal
  prompts: PelagoDirectPromptRegistry
  watchdogInput?: DirectStreamWatchdog | DirectStreamWatchdogOptions
}): {
  watchdog: DirectStreamWatchdog
  signal: AbortSignal
  dispose: () => void
} {
  const { sessionId, signal, prompts, watchdogInput } = params
  const hasApprovalPending = (): boolean =>
    prompts.hasPending() || hasPendingExecutionApprovalForSession(sessionId)
  const { watchdog, owned } =
    watchdogInput instanceof DirectStreamWatchdog
      ? { watchdog: watchdogInput, owned: false }
      : {
          watchdog: new DirectStreamWatchdog({
            ...watchdogInput,
            isExternallyPaused: () =>
              hasApprovalPending() || watchdogInput?.isExternallyPaused?.() === true
          }),
          owned: true
        }

  const iterController = new AbortController()
  const onParentAbort = (): void => {
    if (!iterController.signal.aborted) {
      iterController.abort(signal.reason ?? new Error('Turn aborted.'))
    }
  }
  const onWatchdogAbort = (): void => {
    if (!iterController.signal.aborted) {
      iterController.abort(watchdog.error ?? watchdog.signal.reason ?? new Error('Stream watchdog timeout.'))
    }
  }
  if (signal.aborted) {
    onParentAbort()
  } else {
    signal.addEventListener('abort', onParentAbort, { once: true })
  }
  if (watchdog.signal.aborted) {
    onWatchdogAbort()
  } else {
    watchdog.signal.addEventListener('abort', onWatchdogAbort, { once: true })
  }

  let releasePromptPause: (() => void) | null = null
  let releaseExecPause: (() => void) | null = null
  const syncPromptPause = (pending: boolean): void => {
    if (pending && !releasePromptPause) {
      releasePromptPause = watchdog.pause()
    } else if (!pending && releasePromptPause) {
      const release = releasePromptPause
      releasePromptPause = null
      release()
    }
  }
  const syncExecPause = (pending: boolean): void => {
    if (pending && !releaseExecPause) {
      releaseExecPause = watchdog.pause()
    } else if (!pending && releaseExecPause) {
      const release = releaseExecPause
      releaseExecPause = null
      release()
    }
  }
  if (prompts.hasPending()) {
    syncPromptPause(true)
  }
  if (hasPendingExecutionApprovalForSession(sessionId)) {
    syncExecPause(true)
  }
  const unsubPrompts = prompts.onPendingChanged(syncPromptPause)
  const unsubExec = onExecutionApprovalPendingChanged(sessionId, syncExecPause)

  return {
    watchdog,
    signal: iterController.signal,
    dispose: () => {
      unsubPrompts()
      unsubExec()
      syncPromptPause(false)
      syncExecPause(false)
      signal.removeEventListener('abort', onParentAbort)
      watchdog.signal.removeEventListener('abort', onWatchdogAbort)
      if (owned) {
        watchdog.dispose()
      }
    }
  }
}

/** Races an async event stream against external `signal` + `DirectStreamWatchdog` without hanging on wedged sources. */
export async function* iterateStreamEventsWithWatchdog(params: {
  events: AsyncIterable<ModelFabricStreamEvent>
  signal: AbortSignal
  watchdog: DirectStreamWatchdog
  ownedWatchdog?: boolean
  subscribeKeepalive?: (onKeepalive: () => void) => () => void
  onAbortStream?: (reason?: unknown) => void
}): AsyncGenerator<ModelFabricStreamEvent> {
  const { events, signal, watchdog, ownedWatchdog = true, subscribeKeepalive, onAbortStream } = params
  let wakeAbort!: () => void
  const aborted = new Promise<void>((resolve) => {
    wakeAbort = resolve
  })
  let abortNotified = false
  const triggerAbort = (reason?: unknown): void => {
    if (!abortNotified) {
      abortNotified = true
      try {
        onAbortStream?.(reason)
      } catch {
        // Ignore stream abort callback errors.
      }
    }
    wakeAbort()
  }
  const onParentAbort = () => triggerAbort(signal.reason)
  const onWatchdogAbort = () => triggerAbort(watchdog.error ?? watchdog.signal.reason)
  signal.addEventListener('abort', onParentAbort, { once: true })
  watchdog.signal.addEventListener('abort', onWatchdogAbort, { once: true })
  const unsubKeepalive = subscribeKeepalive?.(() => watchdog.notifyKeepalive())
  const iterator = events[Symbol.asyncIterator]()
  watchdog.start()
  try {
    if (signal.aborted) {
      onParentAbort()
    } else if (watchdog.signal.aborted) {
      onWatchdogAbort()
    }
    while (!signal.aborted && !watchdog.signal.aborted) {
      const nextP = iterator.next()
      const winner = await Promise.race([
        nextP.then((res) => ({ kind: 'next' as const, res })),
        aborted.then(() => ({ kind: 'aborted' as const }))
      ])
      if (winner.kind === 'aborted') {
        nextP.catch(() => undefined)
        void Promise.resolve(iterator.return?.()).catch(() => undefined)
        break
      }
      if (winner.res.done) {
        break
      }
      const ev = winner.res.value
      watchdog.observeEvent(ev)
      yield ev
    }
  } finally {
    unsubKeepalive?.()
    signal.removeEventListener('abort', onParentAbort)
    watchdog.signal.removeEventListener('abort', onWatchdogAbort)
    if (ownedWatchdog) {
      watchdog.dispose()
    }
  }
  if (watchdog.error) {
    throw watchdog.error
  }
}
