// Non-blocking async-iterator runner bridging `DirectStreamWatchdog` into `streamDirectIteration`.
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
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

/** Races an async event stream against external `signal` + `DirectStreamWatchdog` without hanging on wedged sources. */
export async function* iterateStreamEventsWithWatchdog(params: {
  events: AsyncIterable<ModelFabricStreamEvent>
  signal: AbortSignal
  watchdog: DirectStreamWatchdog
  ownedWatchdog?: boolean
  subscribeKeepalive?: (onKeepalive: () => void) => () => void
}): AsyncGenerator<ModelFabricStreamEvent> {
  const { events, signal, watchdog, ownedWatchdog = true, subscribeKeepalive } = params
  let wakeAbort!: () => void
  const aborted = new Promise<void>((resolve) => {
    wakeAbort = resolve
  })
  const onAbort = () => wakeAbort()
  signal.addEventListener('abort', onAbort, { once: true })
  watchdog.signal.addEventListener('abort', onAbort, { once: true })
  const unsubKeepalive = subscribeKeepalive?.(() => watchdog.notifyKeepalive())
  const iterator = events[Symbol.asyncIterator]()
  watchdog.start()
  try {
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
    signal.removeEventListener('abort', onAbort)
    watchdog.signal.removeEventListener('abort', onAbort)
    if (ownedWatchdog) {
      watchdog.dispose()
    }
  }
  if (watchdog.error) {
    throw watchdog.error
  }
}
