// Shared URL normalization, network policy guards, auth headers, and abortable deadline timers for A2A client/peer ops.
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'

const WELL_KNOWN_AGENT_CARD_PATH = '/.well-known/agent-card.json'

/** Normalizes a bare origin (e.g. `http://127.0.0.1:47835` or `http://host/`) to `/.well-known/agent-card.json`. */
export function normalizeA2aCardUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim())
  if ((parsed.pathname === '' || parsed.pathname === '/') && !parsed.search && !parsed.hash) {
    parsed.pathname = WELL_KNOWN_AGENT_CARD_PATH
  }
  return parsed.toString()
}

/** Returns `${origin}/.well-known/agent-card.json` when `rawUrl` does not already target `agent-card.json`. */
export function resolveWellKnownA2aCardFallbackUrl(rawUrl: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }
  if (parsed.pathname.toLowerCase().endsWith('/agent-card.json')) {
    return null
  }
  const fallback = new URL(WELL_KNOWN_AGENT_CARD_PATH, parsed.origin).toString()
  return fallback === parsed.toString() ? null : fallback
}

export function assertA2aNetworkPolicy(rawUrl: string, allowPrivateNetwork: boolean): void {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('Remote A2A URL is malformed.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported A2A URL scheme: ${parsed.protocol}`)
  }
  if (!allowPrivateNetwork && isExplicitLoopbackHost(parsed.hostname)) {
    throw new Error(
      `A2A peer host "${parsed.hostname}" is loopback (enable "Allow Private Network" to connect).`
    )
  }
}

export function buildAuthHeaders(
  bearerToken?: string | null,
  accept = 'application/json'
): Record<string, string> {
  const headers: Record<string, string> = { accept }
  if (bearerToken?.trim()) {
    headers.authorization = `Bearer ${bearerToken.trim()}`
  }
  return headers
}

export async function withDeadlineSignal<T>(
  timeoutMs: number,
  outerSignal: AbortSignal | undefined,
  label: string,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(
    () => ctrl.abort(new Error(`${label} timed out after ${timeoutMs}ms.`)),
    Math.max(250, timeoutMs)
  )
  timer.unref?.()
  const combined = outerSignal ? AbortSignal.any([outerSignal, ctrl.signal]) : ctrl.signal
  try {
    return await fn(combined)
  } finally {
    clearTimeout(timer)
  }
}

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error('A2A request aborted.')
    )
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    timer.unref?.()
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason instanceof Error ? signal.reason : new Error('A2A request aborted.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
