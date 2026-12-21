// Inbound A2A message parameter parsing and lifecycle-safe SSE task-stream writer.
import type { ServerResponse } from 'node:http'
import type {
  PelagoA2aClientTokenMeta,
  PelagoA2aTask
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import { PelagoA2aMessagePartSchema } from '../../shared/pelago-a2a/pelago-a2a-schemas'
import type { PelagoPipelineRun } from '../../shared/ztc-bots/pelago-pipeline-contract'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import {
  PelagoA2aHttpError,
  formatA2aJsonRpcResult,
  formatA2aSseFrame
} from './pelago-a2a-server-auth'

const SSE_HEARTBEAT_MS = 15_000
const CONTROL_CHAR_RE = /\p{Cc}/gu

export type ActiveA2aSseStream = {
  tokenId: string
  close: () => void
}

export type ParsedA2aSendParams = {
  skillId: string
  messageId?: string
  input: Record<string, unknown>
  blocking: boolean
  contextId?: string
}

export function parseInboundA2aSendParams(
  params: Record<string, unknown>,
  token: PelagoA2aClientTokenMeta,
  exposedIds: readonly string[],
  rpcId: string | number | null
): ParsedA2aSendParams {
  if (hasForbiddenJsonKey(params)) {
    throw new PelagoA2aHttpError(400, -32602, 'Invalid A2A request payload keys.', { rpcId })
  }
  const message =
    params.message && typeof params.message === 'object' && !Array.isArray(params.message)
      ? (params.message as Record<string, unknown>)
      : null
  const rawMessageId = message?.messageId
  if (rawMessageId !== undefined && (
    typeof rawMessageId !== 'string' || !rawMessageId.trim() ||
    rawMessageId.length > 256 || /\p{Cc}/u.test(rawMessageId)
  )) {
    throw new PelagoA2aHttpError(400, -32602, 'Invalid A2A messageId.', { rpcId })
  }
  const messageId = typeof rawMessageId === 'string' ? rawMessageId.trim() : undefined
  const rawParts = Array.isArray(message?.parts) ? message.parts : []
  const textParts: string[] = []
  const dataPayload: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const raw of rawParts.slice(0, 16)) {
    const check = PelagoA2aMessagePartSchema.safeParse(raw)
    if (!check.success) {
      throw new PelagoA2aHttpError(400, -32602, 'Invalid A2A message part payload.', { rpcId })
    }
    if (check.data.kind === 'text') {
      textParts.push(check.data.text)
    } else if (check.data.kind === 'data') {
      for (const [k, v] of Object.entries(check.data.data)) {
        if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
          dataPayload[k] = v
        }
      }
    }
  }
  const meta =
    params.metadata && typeof params.metadata === 'object' && !Array.isArray(params.metadata)
      ? (params.metadata as Record<string, unknown>)
      : {}
  const explicitSkill =
    typeof meta.skillId === 'string'
      ? meta.skillId.trim()
      : typeof params.skillId === 'string'
        ? params.skillId.trim()
        : ''
  const allowedExposed = exposedIds.filter(
    (id) => token.allowedSkillIds.includes('*') || token.allowedSkillIds.includes(id)
  )
  const skillId = explicitSkill || (allowedExposed.length === 1 ? allowedExposed[0]! : '')
  if (!skillId) {
    throw new PelagoA2aHttpError(
      400,
      -32602,
      'Specify `metadata.skillId` matching an authorized skill on this Agent Card.',
      { rpcId }
    )
  }
  // Check token ACL before published list to prevent skill enumeration across unauthorized pipelines.
  if (!token.allowedSkillIds.includes('*') && !token.allowedSkillIds.includes(skillId)) {
    throw new PelagoA2aHttpError(
      403,
      -32003,
      'Bearer token is not authorized for the requested skill.',
      {
        rpcId
      }
    )
  }
  if (!exposedIds.includes(skillId)) {
    throw new PelagoA2aHttpError(404, -32004, 'Requested skill is not published on this host.', {
      rpcId
    })
  }
  const config =
    params.configuration && typeof params.configuration === 'object'
      ? (params.configuration as Record<string, unknown>)
      : {}
  const blocking = config.blocking !== false
  const rawContext =
    typeof message?.contextId === 'string'
      ? message.contextId.replace(CONTROL_CHAR_RE, '').trim().slice(0, 80)
      : ''
  const contextId = rawContext || undefined
  const mergedInput: Record<string, unknown> = { ...dataPayload }
  if (textParts.length > 0) {
    const joined = textParts.join('\n\n')
    mergedInput.text = joined
    mergedInput.prompt = joined
    if (mergedInput.topic === undefined || mergedInput.topic === '') {
      mergedInput.topic = joined
    }
  }
  return { skillId, input: mergedInput, blocking, contextId, messageId }
}

export async function streamA2aTaskUpdates(args: {
  res: ServerResponse
  rpcId: string | number | null
  tokenId: string
  initialRun: PelagoPipelineRun
  activeStreams: Map<ServerResponse, ActiveA2aSseStream>
  toTask: (run: PelagoPipelineRun) => Promise<PelagoA2aTask>
  getRun: (runId: string) => Promise<PelagoPipelineRun | null>
  waitForRun: (runId: string) => Promise<PelagoPipelineRun | null>
  onRunProgressSubscribe?: (listener: () => void) => () => void
}): Promise<void> {
  const { res, rpcId, tokenId, initialRun, activeStreams } = args
  if (res.destroyed || res.writableEnded) {
    return
  }
  // Clear short HTTP request timeout once upgraded to a live authenticated SSE stream.
  res.socket?.setTimeout(0)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Content-Type-Options': 'nosniff'
  })

  let closed = false
  let lastSentUpdatedAt = -1
  let writeChain = Promise.resolve()
  let resolveDisconnect: (() => void) | null = null
  const disconnectPromise = new Promise<null>((resolve) => {
    resolveDisconnect = () => resolve(null)
  })

  const cleanup = () => {
    if (closed) {
      return
    }
    closed = true
    clearInterval(heartbeat)
    unsubscribe?.()
    activeStreams.delete(res)
    resolveDisconnect?.()
    if (!res.destroyed && !res.writableEnded) {
      try {
        res.end()
      } catch {
        // Ignore already-closed socket.
      }
    }
  }

  const safeWrite = (chunk: string) => {
    if (closed || res.destroyed || res.writableEnded) {
      return
    }
    try {
      res.write(chunk)
    } catch {
      cleanup()
    }
  }

  const writeTask = (run: PelagoPipelineRun, final: boolean): Promise<void> => {
    writeChain = writeChain
      .then(async () => {
        if (closed || res.destroyed || res.writableEnded) {
          return
        }
        if (!final && run.updatedAt <= lastSentUpdatedAt) {
          return
        }
        const task = await args.toTask(run)
        if (closed || res.destroyed || res.writableEnded) {
          return
        }
        lastSentUpdatedAt = Math.max(lastSentUpdatedAt, run.updatedAt)
        if (final && Array.isArray(task.artifacts) && task.artifacts.length > 0) {
          for (const artifact of task.artifacts) {
            const artifactEvent = {
              kind: 'artifact-update' as const,
              taskId: task.id,
              contextId: task.contextId,
              artifact,
              append: false,
              lastChunk: true
            }
            safeWrite(formatA2aSseFrame(formatA2aJsonRpcResult(rpcId, artifactEvent)))
          }
        }
        const statusEvent = {
          kind: 'status-update' as const,
          taskId: task.id,
          contextId: task.contextId,
          status: task.status,
          final,
          ...(task.metadata ? { metadata: task.metadata } : {})
        }
        safeWrite(formatA2aSseFrame(formatA2aJsonRpcResult(rpcId, statusEvent)))
      })
      .catch(() => {
        cleanup()
      })
    return writeChain
  }

  const heartbeat = setInterval(() => {
    safeWrite(': keepalive\n\n')
  }, SSE_HEARTBEAT_MS)
  heartbeat.unref?.()

  const unsubscribe = args.onRunProgressSubscribe?.(() => {
    if (closed) {
      return
    }
    void args
      .getRun(initialRun.runId)
      .then((r) => {
        if (!closed && r && (r.status === 'working' || r.status === 'submitted')) {
          if (r.updatedAt > lastSentUpdatedAt) {
            void writeTask(r, false)
          }
        }
      })
      .catch(() => undefined)
  })

  activeStreams.set(res, { tokenId, close: cleanup })
  res.once('close', cleanup)

  const initiallyActive = initialRun.status === 'submitted' || initialRun.status === 'working'
  try {
    if (!initiallyActive) {
      await writeTask(initialRun, true)
    } else {
      await writeTask(initialRun, false)
      const settled = await Promise.race([args.waitForRun(initialRun.runId), disconnectPromise])
      if (!closed && settled) {
        await writeTask(settled, true)
      }
    }
  } finally {
    cleanup()
  }
}

/** Waits up to `timeoutMs` for a blocking `message/send` run, aborting promptly if the HTTP client disconnects. */
export async function waitForBlockingA2aRun(args: {
  res: ServerResponse
  started: PelagoPipelineRun
  timeoutMs: number
  waitForRun: (runId: string) => Promise<PelagoPipelineRun | null>
  getRun: (runId: string) => Promise<PelagoPipelineRun | null>
}): Promise<PelagoPipelineRun> {
  const { res, started, timeoutMs } = args
  let timer: ReturnType<typeof setTimeout> | null = null
  let resolveClose: (() => void) | null = null
  const closePromise = new Promise<null>((resolve) => {
    resolveClose = () => resolve(null)
  })
  const onClose = () => resolveClose?.()
  res.once('close', onClose)
  try {
    const raced = await Promise.race([
      args.waitForRun(started.runId),
      closePromise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs)
        timer.unref?.()
      })
    ])
    if (raced) {
      return raced
    }
    if (!res.destroyed && !res.writableEnded) {
      return (await args.getRun(started.runId).catch(() => null)) ?? started
    }
    return started
  } finally {
    res.off('close', onClose)
    if (timer !== null) {
      clearTimeout(timer)
    }
  }
}
