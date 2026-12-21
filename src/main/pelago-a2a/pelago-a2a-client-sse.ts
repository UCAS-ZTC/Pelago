// Bounded A2A SSE (`message/stream`) sender & parser handling `status-update`, `artifact-update`, and full `Task` frames.
import { randomUUID } from 'node:crypto'
import type {
  PelagoA2aTask,
  PelagoA2aTaskArtifact
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { readBoundedA2aResponseJson, validateRemoteA2aTask } from './pelago-a2a-client-codec'

const MAX_SSE_STREAM_BYTES = 2 * 1024 * 1024
const TERMINAL_STATES = new Set(['completed', 'failed', 'canceled', 'rejected', 'input-required'])

export type ConsumedA2aSseResult = {
  task: PelagoA2aTask | null
  finalized: boolean
}

function isTerminalState(state: string | undefined): boolean {
  return typeof state === 'string' && TERMINAL_STATES.has(state)
}

function mergeArtifact(
  list: PelagoA2aTaskArtifact[],
  incoming: PelagoA2aTaskArtifact
): void {
  const idx = list.findIndex((a) => a.artifactId === incoming.artifactId)
  if (idx !== -1) {
    list[idx] = incoming
  } else if (list.length < 16) {
    list.push(incoming)
  }
}

function parseSseDataPayload(
  rawData: string,
  state: {
    taskId: string
    contextId: string
    latestTask: PelagoA2aTask | null
    artifacts: PelagoA2aTaskArtifact[]
    finalized: boolean
  }
): void {
  const trimmed = rawData.trim()
  if (!trimmed || trimmed === '[DONE]') {
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenJsonKey(parsed)) {
    return
  }
  const env = parsed as { result?: unknown; error?: { code?: number; message?: string } }
  if (env.error) {
    const err = new Error(
      `Remote A2A error (${env.error.code ?? 'sse'}): ${String(env.error.message ?? 'unknown').slice(0, 300)}`
    ) as Error & { rpcCode?: number }
    err.rpcCode = env.error.code
    throw err
  }
  const res = env.result
  if (!res || typeof res !== 'object' || Array.isArray(res)) {
    return
  }
  const obj = res as Record<string, unknown>

  if (obj.kind === 'artifact-update') {
    if (typeof obj.taskId === 'string' && obj.taskId.trim()) {
      state.taskId = obj.taskId.trim()
    }
    if (typeof obj.contextId === 'string' && obj.contextId.trim()) {
      state.contextId = obj.contextId.trim()
    }
    if (obj.artifact && typeof obj.artifact === 'object' && !Array.isArray(obj.artifact)) {
      const candidate = validateRemoteA2aTask({
        id: state.taskId || 'pending',
        contextId: state.contextId || state.taskId || 'pending',
        status: { state: 'working', timestamp: new Date().toISOString() },
        artifacts: [obj.artifact]
      })
      for (const art of candidate.artifacts ?? []) {
        mergeArtifact(state.artifacts, art)
      }
    }
    return
  }

  if (obj.kind === 'status-update') {
    const taskId = typeof obj.taskId === 'string' && obj.taskId.trim() ? obj.taskId.trim() : state.taskId
    const contextId =
      typeof obj.contextId === 'string' && obj.contextId.trim()
        ? obj.contextId.trim()
        : state.contextId || taskId
    if (!taskId) {
      return
    }
    state.taskId = taskId
    state.contextId = contextId
    const validated = validateRemoteA2aTask({
      id: taskId,
      contextId,
      status: obj.status,
      ...(state.artifacts.length > 0 ? { artifacts: state.artifacts } : {})
    })
    state.latestTask = validated
    if (obj.final === true || isTerminalState(validated.status.state)) {
      state.finalized = true
    }
    return
  }

  if (typeof obj.id === 'string' && obj.status && typeof obj.status === 'object') {
    const validated = validateRemoteA2aTask(obj)
    state.taskId = validated.id
    state.contextId = validated.contextId
    for (const art of validated.artifacts ?? []) {
      mergeArtifact(state.artifacts, art)
    }
    state.latestTask =
      state.artifacts.length > 0 ? { ...validated, artifacts: [...state.artifacts] } : validated
    if (isTerminalState(validated.status.state)) {
      state.finalized = true
    }
  }
}

/** Reads an A2A `text/event-stream` response until a final/terminal frame or stream EOF. */
export async function consumeA2aSseResponse(
  response: Response,
  options?: { onTaskId?: (taskId: string) => void }
): Promise<ConsumedA2aSseResult> {
  if (!response.body) {
    return { task: null, finalized: false }
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  const state = {
    taskId: '',
    contextId: '',
    latestTask: null as PelagoA2aTask | null,
    artifacts: [] as PelagoA2aTaskArtifact[],
    finalized: false
  }
  let buffer = ''
  let totalBytes = 0
  let reportedTaskId = ''

  const flushEventBlock = (block: string) => {
    const dataLines: string[] = []
    for (const rawLine of block.split(/\r?\n/)) {
      if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).trimStart())
      }
    }
    if (dataLines.length === 0) {
      return
    }
    parseSseDataPayload(dataLines.join('\n'), state)
    if (state.taskId && state.taskId !== reportedTaskId) {
      reportedTaskId = state.taskId
      options?.onTaskId?.(state.taskId)
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (value) {
        totalBytes += value.byteLength
        if (totalBytes > MAX_SSE_STREAM_BYTES) {
          await reader.cancel().catch(() => undefined)
          throw new Error(`Remote A2A SSE stream exceeded ${MAX_SSE_STREAM_BYTES} byte cap.`)
        }
        buffer += decoder.decode(value, { stream: true })
        let splitIdx = buffer.search(/\r?\n\r?\n/)
        while (splitIdx !== -1) {
          const match = /\r?\n\r?\n/.exec(buffer.slice(splitIdx))
          const sepLen = match ? match[0].length : 2
          const block = buffer.slice(0, splitIdx)
          buffer = buffer.slice(splitIdx + sepLen)
          flushEventBlock(block)
          if (state.finalized) {
            await reader.cancel().catch(() => undefined)
            return { task: state.latestTask, finalized: true }
          }
          splitIdx = buffer.search(/\r?\n\r?\n/)
        }
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) {
      flushEventBlock(buffer)
    }
  } finally {
    reader.releaseLock()
  }

  return { task: state.latestTask, finalized: state.finalized }
}

/** Attempts `message/stream` SSE first; returns `{ unsupported: true }` when server lacks streaming so caller falls back cleanly. */
export async function attemptA2aStreamSend(input: {
  endpointUrl: string
  allowPrivateNetwork: boolean
  headers: Record<string, string>
  params: Record<string, unknown>
  timeoutMs: number
  signal: AbortSignal
  fetcher: UpstreamFetchFn
  onTaskId?: (taskId: string) => void
}): Promise<{ unsupported: true } | { unsupported: false; task: PelagoA2aTask }> {
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: `req_${randomUUID().slice(0, 12)}`,
    method: 'message/stream',
    params: input.params
  })
  const res = await input.fetcher({
    url: input.endpointUrl,
    method: 'POST',
    headers: input.headers,
    body: Buffer.from(payload, 'utf8'),
    allowPrivateNetwork: input.allowPrivateNetwork,
    connectTimeoutMs: Math.min(Math.max(input.timeoutMs, 2_000), 60_000),
    signal: input.signal
  })
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  if (res.ok && contentType.includes('text/event-stream')) {
    const consumed = await consumeA2aSseResponse(res, { onTaskId: input.onTaskId })
    if (!consumed.task) {
      throw new Error('Remote A2A SSE stream ended without a valid task status.')
    }
    return { unsupported: false, task: consumed.task }
  }
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    await res.body?.cancel().catch(() => undefined)
    return { unsupported: true }
  }
  let body: unknown
  try {
    body = await readBoundedA2aResponseJson(res)
  } catch (error) {
    if (!res.ok) {
      throw new Error(`Remote A2A message/stream returned HTTP ${res.status}.`, { cause: error })
    }
    throw error
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    // A malformed acknowledgement does not mean the peer rejected the submission.
    throw new Error(`Remote A2A message/stream returned no valid result (HTTP ${res.status}).`)
  }
  const env = body as { result?: unknown; error?: { code?: number; message?: string } }
  if (env.error?.code === -32601) {
    return { unsupported: true }
  }
  if (env.error) {
    throw new Error(
      `Remote A2A error (${env.error.code ?? res.status}): ${String(env.error.message ?? 'unknown').slice(0, 300)}`
    )
  }
  if (!res.ok) {
    throw new Error(`Remote A2A message/stream returned HTTP ${res.status}.`)
  }
  return { unsupported: false, task: validateRemoteA2aTask(env.result) }
}
