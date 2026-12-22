// Deadline racing, abortable sleep, and session cleanup helpers for Electron offscreen Channel 3 rendering.
export function raceRenderWithDeadline<T>(
  promise: Promise<T>,
  deadline: number,
  signal: AbortSignal | undefined,
  crashed: Promise<never>,
  timeoutMsg: string
): Promise<T> {
  const remaining = deadline - Date.now()
  if (signal?.aborted) {
    return Promise.reject(new Error('Dynamic webpage render aborted.'))
  }
  if (remaining <= 0) {
    return Promise.reject(new Error(timeoutMsg))
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const done = (fn: () => void) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const timer = setTimeout(() => done(() => reject(new Error(timeoutMsg))), remaining)
    timer.unref?.()
    const onAbort = () => done(() => reject(new Error('Dynamic webpage render aborted.')))
    signal?.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (v) => done(() => resolve(v)),
      (err: unknown) => done(() => reject(err instanceof Error ? err : new Error(String(err))))
    )
    crashed.catch((err: unknown) =>
      done(() => reject(err instanceof Error ? err : new Error(String(err))))
    )
  })
}

export function sleepRenderAbortable(ms: number, deadline: number, signal?: AbortSignal): Promise<void> {
  const wait = Math.min(ms, Math.max(0, deadline - Date.now()))
  if (wait <= 0 || signal?.aborted) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, wait)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function wipeRenderSessionState(ses: Electron.Session): Promise<void> {
  await Promise.allSettled([
    ses.clearStorageData(),
    ses.clearCache(),
    ses.clearAuthCache(),
    ses.clearHostResolverCache(),
    ses.closeAllConnections()
  ])
}
