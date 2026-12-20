// JSON-RPC 2.0 method dispatcher for Pelago A2A HTTP Server (`message/send`, `message/stream`, `tasks/get`, `tasks/cancel`, `tasks/resubscribe`).
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  PELAGO_A2A_MAX_SSE_STREAMS,
  type PelagoA2aServerConfig,
  type PelagoA2aTask
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import { PelagoA2aJsonRpcRequestSchema } from '../../shared/pelago-a2a/pelago-a2a-schemas'
import type { PelagoPipelineRun } from '../../shared/ztc-bots/pelago-pipeline-contract'
import { isPipelineSafeForA2aExposure } from './pelago-a2a-card-projector'
import {
  PelagoA2aHttpError,
  authenticateA2aBearerToken,
  extractBearerToken,
  formatA2aJsonRpcResult,
  readBoundedA2aJsonBody,
  type PelagoA2aTokenDigestCache,
  type PelagoA2aTokenRateLimiter
} from './pelago-a2a-server-auth'
import {
  parseInboundA2aSendParams,
  streamA2aTaskUpdates,
  waitForBlockingA2aRun,
  type ActiveA2aSseStream
} from './pelago-a2a-server-handlers'
import type { PelagoA2aServerDeps } from './pelago-a2a-server'

const DEFAULT_SYNC_WAIT_MS = 15_000
const MAX_STREAMS_PER_TOKEN = 3

export type A2aRpcDispatchContext = {
  deps: PelagoA2aServerDeps
  config: PelagoA2aServerConfig
  jsonHeaders: Record<string, string>
  rateLimiter: PelagoA2aTokenRateLimiter
  /** Separate generous in-memory limiter for read/control methods (`tasks/get`, `tasks/cancel`, `tasks/resubscribe`). */
  readRateLimiter?: PelagoA2aTokenRateLimiter
  digestCache: PelagoA2aTokenDigestCache
  activeStreams: Map<ServerResponse, ActiveA2aSseStream>
  reserveStreamSlot: (tokenId: string) => (() => void) | null
  toTask: (run: PelagoPipelineRun) => Promise<PelagoA2aTask>
}

export function resolveA2aReadRateLimitPerHour(maxRequestsPerHour: number): number {
  const base = Number.isFinite(maxRequestsPerHour) && maxRequestsPerHour >= 1 ? maxRequestsPerHour : 1
  return Math.max(1200, base * 20)
}

export function createA2aStreamSlotReserver(
  activeStreams: Map<ServerResponse, ActiveA2aSseStream>
): (tokenId: string) => (() => void) | null {
  let pendingTotal = 0
  const pendingByToken = new Map<string, number>()
  return (tokenId: string) => {
    let tokenCount = pendingByToken.get(tokenId) ?? 0
    for (const entry of activeStreams.values()) {
      if (entry.tokenId === tokenId) {
        tokenCount += 1
      }
    }
    if (
      activeStreams.size + pendingTotal >= PELAGO_A2A_MAX_SSE_STREAMS ||
      tokenCount >= MAX_STREAMS_PER_TOKEN
    ) {
      return null
    }
    pendingTotal += 1
    pendingByToken.set(tokenId, (pendingByToken.get(tokenId) ?? 0) + 1)
    let released = false
    return () => {
      if (released) {
        return
      }
      released = true
      pendingTotal -= 1
      const next = (pendingByToken.get(tokenId) ?? 1) - 1
      if (next <= 0) {
        pendingByToken.delete(tokenId)
      } else {
        pendingByToken.set(tokenId, next)
      }
    }
  }
}

export async function dispatchA2aJsonRpc(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: A2aRpcDispatchContext
): Promise<void> {
  const { deps, config, jsonHeaders } = ctx
  const token = await authenticateA2aBearerToken(
    extractBearerToken(req),
    config.tokens,
    deps.vault,
    ctx.digestCache
  )
  if (!token) {
    throw new PelagoA2aHttpError(401, -32001, 'Unauthorized: valid A2A Bearer token required.')
  }

  const rawBody = await readBoundedA2aJsonBody(req)
  const parsed = PelagoA2aJsonRpcRequestSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw new PelagoA2aHttpError(400, -32600, 'Invalid JSON-RPC 2.0 A2A request.')
  }
  const { method } = parsed.data
  const rpcId = parsed.data.id ?? null
  const params = parsed.data.params ?? {}

  const isTaskSubmission = method === 'message/send' || method === 'message/stream'
  if (isTaskSubmission) {
    if (!ctx.rateLimiter.admit(token.tokenId, token.maxRequestsPerHour)) {
      throw new PelagoA2aHttpError(429, -32029, 'Rate limit exceeded for this A2A token.', {
        rpcId
      })
    }
  } else {
    const readCap = resolveA2aReadRateLimitPerHour(token.maxRequestsPerHour)
    if (ctx.readRateLimiter && !ctx.readRateLimiter.admit(token.tokenId, readCap)) {
      throw new PelagoA2aHttpError(429, -32029, 'Read rate limit exceeded for this A2A token.', {
        rpcId
      })
    }
  }
  deps.onTokenUsed?.(token.tokenId)

  if (method === 'tasks/get' || method === 'tasks/cancel') {
    const taskId = typeof params.id === 'string' ? params.id.trim() : ''
    if (!taskId) {
      throw new PelagoA2aHttpError(400, -32602, 'Missing task `id`.', { rpcId })
    }
    const existing = await deps.getRun(taskId)
    if (!existing || existing.cursor.a2aCallerTokenId !== token.tokenId) {
      throw new PelagoA2aHttpError(404, -32004, 'Task not found.', { rpcId })
    }
    const finalRun =
      method === 'tasks/cancel'
        ? ((await deps.cancelRun(taskId, 'Canceled by A2A caller.')) ?? existing)
        : existing
    res.writeHead(200, jsonHeaders)
    res.end(formatA2aJsonRpcResult(rpcId, await ctx.toTask(finalRun)))
    return
  }

  if (method === 'tasks/resubscribe') {
    const taskId = typeof params.id === 'string' ? params.id.trim() : ''
    if (!taskId) {
      throw new PelagoA2aHttpError(400, -32602, 'Missing task `id`.', { rpcId })
    }
    const releaseSlot = ctx.reserveStreamSlot(token.tokenId)
    if (!releaseSlot) {
      throw new PelagoA2aHttpError(429, -32029, 'Too many active A2A SSE streams on this host.', {
        rpcId
      })
    }
    let existing: PelagoPipelineRun | null
    try {
      existing = await deps.getRun(taskId)
    } finally {
      releaseSlot()
    }
    if (!existing || existing.cursor.a2aCallerTokenId !== token.tokenId) {
      throw new PelagoA2aHttpError(404, -32004, 'Task not found.', { rpcId })
    }
    await streamA2aTaskUpdates({
      res,
      rpcId,
      tokenId: token.tokenId,
      initialRun: existing,
      activeStreams: ctx.activeStreams,
      toTask: ctx.toTask,
      getRun: (id) => deps.getRun(id),
      waitForRun: (id) => deps.waitForRun(id),
      onRunProgressSubscribe: deps.onRunProgressSubscribe
    })
    return
  }

  if (method !== 'message/send' && method !== 'message/stream') {
    throw new PelagoA2aHttpError(404, -32601, `Unsupported A2A method "${method.slice(0, 48)}".`, {
      rpcId
    })
  }

  const sendReq = parseInboundA2aSendParams(params, token, config.exposedPipelineIds, rpcId)
  const allDefs = await deps.listDefinitions()
  const targetDef = allDefs.find((d) => d.pipelineId === sendReq.skillId)
  if (!targetDef || !isPipelineSafeForA2aExposure(allDefs, targetDef)) {
    throw new PelagoA2aHttpError(
      403,
      -32003,
      'Target skill is disabled or contains privileged host capabilities disallowed over A2A.',
      { rpcId }
    )
  }

  const submit = () => deps.startExternalPipelineRun({
    pipelineId: sendReq.skillId,
    input: sendReq.input,
    callerTokenId: token.tokenId,
    maxCostUsd: token.maxCostUsdPerRun,
    correlationId: sendReq.contextId,
    messageId: sendReq.messageId
  }).catch((error: unknown) => {
    if (error instanceof Error && error.name === 'A2aMessageConflictError') {
      throw new PelagoA2aHttpError(409, -32009, error.message, { rpcId })
    }
    throw error
  })
  if (method === 'message/stream') {
    const releaseSlot = ctx.reserveStreamSlot(token.tokenId)
    if (!releaseSlot) {
      throw new PelagoA2aHttpError(429, -32029, 'Too many active A2A SSE streams on this host.', {
        rpcId
      })
    }
    let started: PelagoPipelineRun
    try {
      started = await submit()
    } finally {
      releaseSlot()
    }
    await streamA2aTaskUpdates({
      res,
      rpcId,
      tokenId: token.tokenId,
      initialRun: started,
      activeStreams: ctx.activeStreams,
      toTask: ctx.toTask,
      getRun: (id) => deps.getRun(id),
      waitForRun: (id) => deps.waitForRun(id),
      onRunProgressSubscribe: deps.onRunProgressSubscribe
    })
    return
  }

  const started = await submit()
  const resultRun = sendReq.blocking
    ? await waitForBlockingA2aRun({
        res,
        started,
        timeoutMs: DEFAULT_SYNC_WAIT_MS,
        waitForRun: (id) => deps.waitForRun(id),
        getRun: (id) => deps.getRun(id)
      })
    : started
  if (res.destroyed || res.writableEnded) {
    return
  }
  res.writeHead(200, jsonHeaders)
  res.end(formatA2aJsonRpcResult(rpcId, await ctx.toTask(resultRun)))
}
