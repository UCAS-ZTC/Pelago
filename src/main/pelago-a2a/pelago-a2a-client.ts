// Proxy-aware SSRF-guarded A2A Outbound Client: Agent Card discovery, SSE-first `message/stream`, `message/send`, `tasks/get` & `tasks/cancel`.
import { randomUUID } from 'node:crypto'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import type {
  PelagoA2aAgentCard,
  PelagoA2aMessagePart,
  PelagoA2aTask
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import {
  readBoundedA2aResponseJson,
  validateRemoteA2aCard,
  validateRemoteA2aTask
} from './pelago-a2a-client-codec'
import { attemptA2aStreamSend } from './pelago-a2a-client-sse'
import { createA2aDefaultUpstreamFetch } from './pelago-a2a-network'

const DEFAULT_PROBE_TIMEOUT_MS = 15_000
const DEFAULT_SEND_TIMEOUT_MS = 120_000
const CANCEL_TIMEOUT_MS = 5_000
const INITIAL_POLL_DELAY_MS = 600
const MAX_POLL_DELAY_MS = 4_000

const defaultA2aFetch: UpstreamFetchFn = createA2aDefaultUpstreamFetch()

function assertA2aNetworkPolicy(rawUrl: string, allowPrivateNetwork: boolean): void {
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

function buildAuthHeaders(
  bearerToken?: string | null,
  accept = 'application/json'
): Record<string, string> {
  const headers: Record<string, string> = { accept }
  if (bearerToken?.trim()) {
    headers.authorization = `Bearer ${bearerToken.trim()}`
  }
  return headers
}

async function withDeadlineSignal<T>(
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

/** Discovers and validates a remote A2A Agent Card over proxy-aware SSRF-guarded HTTP(S). */
export async function probePelagoA2aPeerCard(input: {
  cardUrl: string
  allowPrivateNetwork: boolean
  bearerToken?: string | null
  timeoutMs?: number
  signal?: AbortSignal
  fetchFn?: UpstreamFetchFn
}): Promise<PelagoA2aAgentCard> {
  assertA2aNetworkPolicy(input.cardUrl, input.allowPrivateNetwork)
  const timeoutMs = input.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
  const fetcher = input.fetchFn ?? defaultA2aFetch
  return withDeadlineSignal(timeoutMs, input.signal, 'Remote Agent Card probe', async (signal) => {
    const res = await fetcher({
      url: input.cardUrl,
      method: 'GET',
      headers: buildAuthHeaders(input.bearerToken),
      allowPrivateNetwork: input.allowPrivateNetwork,
      connectTimeoutMs: timeoutMs,
      signal
    })
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      throw new Error(`Remote Agent Card probe failed with HTTP ${res.status}.`)
    }
    const raw = await readBoundedA2aResponseJson(res)
    return validateRemoteA2aCard(raw, new URL('/a2a', input.cardUrl).toString())
  })
}

async function sendA2aJsonRpc(input: {
  endpointUrl: string
  allowPrivateNetwork: boolean
  bearerToken?: string | null
  method: 'message/send' | 'tasks/get' | 'tasks/cancel'
  params: Record<string, unknown>
  timeoutMs: number
  signal?: AbortSignal
  fetchFn?: UpstreamFetchFn
}): Promise<PelagoA2aTask> {
  assertA2aNetworkPolicy(input.endpointUrl, input.allowPrivateNetwork)
  const fetcher = input.fetchFn ?? defaultA2aFetch
  const headerTimeout = Math.min(Math.max(input.timeoutMs, 2_000), 60_000)
  return withDeadlineSignal(
    headerTimeout,
    input.signal,
    `Remote A2A ${input.method}`,
    async (signal) => {
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id: `req_${randomUUID().slice(0, 12)}`,
        method: input.method,
        params: input.params
      })
      const res = await fetcher({
        url: input.endpointUrl,
        method: 'POST',
        headers: { ...buildAuthHeaders(input.bearerToken), 'content-type': 'application/json' },
        body: Buffer.from(payload, 'utf8'),
        allowPrivateNetwork: input.allowPrivateNetwork,
        connectTimeoutMs: headerTimeout,
        signal
      })
      const body = await readBoundedA2aResponseJson(res)
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new Error(`Remote A2A ${input.method} failed with HTTP ${res.status}.`)
      }
      const env = body as { result?: unknown; error?: { code?: number; message?: string } }
      if (env.error) {
        throw new Error(
          `Remote A2A error (${env.error.code ?? res.status}): ${String(env.error.message ?? 'unknown').slice(0, 300)}`
        )
      }
      if (!res.ok) {
        throw new Error(`Remote A2A ${input.method} returned HTTP ${res.status}.`)
      }
      return validateRemoteA2aTask(env.result)
    }
  )
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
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

/** Sends a task via SSE `message/stream` first (falling back to `message/send` + `tasks/get`), cascading `tasks/cancel` on abort/timeout. */
export async function sendPelagoA2aPeerTask(input: {
  endpointUrl: string
  allowPrivateNetwork: boolean
  bearerToken?: string | null
  skillId?: string
  text: string
  data?: Record<string, unknown>
  timeoutMs?: number
  preferStreaming?: boolean
  signal?: AbortSignal
  fetchFn?: UpstreamFetchFn
}): Promise<PelagoA2aTask> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS
  const deadline = Date.now() + timeoutMs
  const parts: PelagoA2aMessagePart[] = [{ kind: 'text', text: input.text }]
  if (input.data && Object.keys(input.data).length > 0) {
    parts.push({ kind: 'data', data: input.data })
  }
  const sendParams: Record<string, unknown> = {
    message: { role: 'user', messageId: `msg_${randomUUID().slice(0, 12)}`, parts },
    ...(input.skillId ? { metadata: { skillId: input.skillId } } : {}),
    configuration: { blocking: true }
  }

  const bestEffortCancel = (taskId: string) =>
    sendA2aJsonRpc({
      endpointUrl: input.endpointUrl,
      allowPrivateNetwork: input.allowPrivateNetwork,
      bearerToken: input.bearerToken,
      method: 'tasks/cancel',
      params: { id: taskId },
      timeoutMs: CANCEL_TIMEOUT_MS,
      signal: AbortSignal.timeout(CANCEL_TIMEOUT_MS),
      fetchFn: input.fetchFn
    }).catch(() => undefined)

  let task: PelagoA2aTask | null = null
  if (input.preferStreaming !== false) {
    assertA2aNetworkPolicy(input.endpointUrl, input.allowPrivateNetwork)
    let streamedTaskId: string | null = null
    try {
      const streamed = await withDeadlineSignal(
        timeoutMs,
        input.signal,
        'Remote A2A message/stream',
        (signal) =>
          attemptA2aStreamSend({
            endpointUrl: input.endpointUrl,
            allowPrivateNetwork: input.allowPrivateNetwork,
            headers: {
              ...buildAuthHeaders(input.bearerToken, 'text/event-stream, application/json'),
              'content-type': 'application/json'
            },
            params: sendParams,
            timeoutMs,
            signal,
            fetcher: input.fetchFn ?? defaultA2aFetch,
            onTaskId: (id) => {
              streamedTaskId = id
            }
          })
      )
      if (!streamed.unsupported) {
        task = streamed.task
      }
    } catch (streamErr) {
      if (streamedTaskId) {
        await bestEffortCancel(streamedTaskId)
      }
      throw streamErr
    }
  }

  if (!task) {
    task = await sendA2aJsonRpc({
      endpointUrl: input.endpointUrl,
      allowPrivateNetwork: input.allowPrivateNetwork,
      bearerToken: input.bearerToken,
      method: 'message/send',
      params: sendParams,
      timeoutMs: Math.min(Math.max(250, deadline - Date.now()), 60_000),
      signal: input.signal,
      fetchFn: input.fetchFn
    })
  }

  let delay = INITIAL_POLL_DELAY_MS
  while (task.status.state === 'submitted' || task.status.state === 'working') {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      await bestEffortCancel(task.id)
      throw new Error(`Remote A2A task "${task.id}" timed out after ${timeoutMs}ms.`)
    }
    try {
      await sleepAbortable(Math.min(delay, remaining), input.signal)
      const pollRemaining = deadline - Date.now()
      if (pollRemaining <= 0) {
        throw new Error(`Remote A2A task "${task.id}" timed out after ${timeoutMs}ms.`)
      }
      task = await sendA2aJsonRpc({
        endpointUrl: input.endpointUrl,
        allowPrivateNetwork: input.allowPrivateNetwork,
        bearerToken: input.bearerToken,
        method: 'tasks/get',
        params: { id: task.id },
        timeoutMs: pollRemaining,
        signal: input.signal,
        fetchFn: input.fetchFn
      })
    } catch (pollErr) {
      await bestEffortCancel(task.id)
      throw pollErr
    }
    delay = Math.min(Math.round(delay * 1.5), MAX_POLL_DELAY_MS)
  }

  return task
}
