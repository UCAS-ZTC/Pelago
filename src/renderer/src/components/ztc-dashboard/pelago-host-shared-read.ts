// One read per host that every view of the window shares, so two places never show two different numbers.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { BotChangeKind } from '../../../../shared/bots/bot-change-scope'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

const CHANGE_SETTLES_MS = 250
const MAX_TIMER_MS = 2_147_000_000

export type HostSharedView<T> = {
  /** The last successful read; kept when a later one fails. */
  value: T | null
  /** The first read has not ended yet. */
  loading: boolean
  error: unknown
}

type Host<T, A> = {
  id: ExecutionHostId
  args: A
  view: HostSharedView<T>
  listeners: Set<() => void>
  stop: (() => void) | null
  running: Promise<void> | null
  again: boolean
  timer: ReturnType<typeof setTimeout> | null
}

export function createHostSharedRead<T, A>(options: {
  read: (args: A, hostId: ExecutionHostId) => Promise<T>
  /** Whether a changed argument asks another question. */
  sameQuestion: (before: A, after: A) => boolean
  kinds: readonly BotChangeKind[]
  /** When the answer changes although nothing is written then. */
  nextChangeAt?: (value: T) => number | null
}): {
  useRead: (hostId: ExecutionHostId, args: A, enabled: boolean) => HostSharedView<T>
  refresh: (hostId: ExecutionHostId) => Promise<void>
  resetForTests: () => void
} {
  const hosts = new Map<ExecutionHostId, Host<T, A>>()
  const nothing: HostSharedView<T> = { value: null, loading: false, error: null }
  const firstRead: HostSharedView<T> = { value: null, loading: true, error: null }

  const show = (host: Host<T, A>, view: HostSharedView<T>): void => {
    host.view = view
    host.listeners.forEach((listener) => listener())
  }
  const readLater = (host: Host<T, A>, delay: number): void => {
    if (host.timer !== null) {
      clearTimeout(host.timer)
    }
    host.timer = setTimeout(
      () => {
        host.timer = null
        void refreshHost(host)
      },
      Math.min(Math.max(0, delay), MAX_TIMER_MS)
    )
  }
  const readOnce = async (host: Host<T, A>): Promise<void> => {
    try {
      const value = await options.read(host.args, host.id)
      const next = options.nextChangeAt?.(value) ?? null
      if (next !== null && host.listeners.size > 0) {
        readLater(host, next - Date.now())
      }
      show(host, { value, loading: false, error: null })
    } catch (error) {
      show(host, { value: host.view.value, loading: false, error })
    }
  }
  const refreshHost = (host: Host<T, A>): Promise<void> => {
    if (host.running) {
      host.again = true
      return host.running
    }
    const run = (async () => {
      do {
        host.again = false
        await readOnce(host)
      } while (host.again && host.listeners.size > 0)
      host.running = null
    })()
    host.running = run
    return run
  }
  const subscribe = (id: ExecutionHostId, args: A, listener: () => void): (() => void) => {
    const host = hosts.get(id) ?? {
      id,
      args,
      view: firstRead,
      listeners: new Set<() => void>(),
      stop: null,
      running: null,
      again: false,
      timer: null
    }
    hosts.set(id, host)
    host.listeners.add(listener)
    if (!host.stop) {
      host.args = args
      host.stop = onBotsChanged(() => readLater(host, CHANGE_SETTLES_MS), id, {
        kinds: options.kinds
      })
      void refreshHost(host)
    }
    return () => {
      host.listeners.delete(listener)
      if (host.listeners.size === 0) {
        host.stop?.()
        host.stop = null
        if (host.timer !== null) {
          clearTimeout(host.timer)
          host.timer = null
        }
      }
    }
  }

  return {
    useRead: (hostId, args, enabled) => {
      const first = useRef(args)
      const listen = useCallback(
        (listener: () => void) =>
          enabled ? subscribe(hostId, first.current, listener) : () => {},
        [enabled, hostId]
      )
      const view = useSyncExternalStore(
        listen,
        () => (enabled ? (hosts.get(hostId)?.view ?? firstRead) : nothing),
        () => nothing
      )
      useEffect(() => {
        first.current = args
        const host = hosts.get(hostId)
        if (!enabled || !host || host.args === args) {
          return
        }
        const asksAnother = !options.sameQuestion(host.args, args)
        // Kept even for the same question: a later notice or refresh reads with them.
        host.args = args
        if (asksAnother) {
          void refreshHost(host)
        }
      }, [args, enabled, hostId])
      return view
    },
    refresh: (hostId) => {
      const host = hosts.get(hostId)
      return host ? refreshHost(host) : Promise.resolve()
    },
    resetForTests: () => {
      for (const host of hosts.values()) {
        host.stop?.()
        if (host.timer !== null) {
          clearTimeout(host.timer)
        }
      }
      hosts.clear()
    }
  }
}
