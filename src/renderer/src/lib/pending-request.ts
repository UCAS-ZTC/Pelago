/** A request one page leaves for another: heard at once by an open page, kept for the next one otherwise. */
export type PendingRequest<T> = {
  request: (value: T) => void
  /** Hears a kept request at once, then every later one until the returned function is called. */
  listen: (listener: (value: T) => void) => () => void
}

export function createPendingRequest<T>(): PendingRequest<T> {
  let kept: { value: T } | null = null
  const listeners = new Set<(value: T) => void>()
  return {
    request: (value) => {
      if (listeners.size === 0) {
        kept = { value }
        return
      }
      for (const listener of listeners) {
        listener(value)
      }
    },
    listen: (listener) => {
      listeners.add(listener)
      const waiting = kept
      kept = null
      if (waiting) {
        listener(waiting.value)
      }
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
