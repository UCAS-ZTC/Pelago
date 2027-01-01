// Post-approval foreground-to-background promotion wrapper & executor helpers for Pelago Direct.
import { randomUUID } from 'node:crypto'
import { isAbsolute, relative, resolve } from 'node:path'
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import {
  buildPromotedJobLabel,
  formatPromotedToolResult,
  formatPromotedToolRowSummary,
  isPromotableDirectTool,
  type PromotedBackgroundJobSnapshot,
  type PromotedToolSettlement
} from './pelago-direct-background-promotion'
import { type CommandLife, lookWords, runsOnWords } from './pelago-direct-command-life'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { buildDirectJournalPayload, scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { type DirectReadScope, isProtectedDirectRead } from './pelago-direct-plain-read'
import type { PageServerRun } from './pelago-direct-page-server-run'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import {
  makeDirectToolResult,
  type DirectToolDispatchContext,
  type DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'
import {
  recordPostExecutionAudit,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-gate'
import type { DirectToolDiff } from './pelago-direct-tool-runner'

export type PromotableToolStepResult<TResult extends PromotedToolSettlement> =
  | { readonly promoted: false; readonly result: TResult }
  | { readonly promoted: true; readonly outcome: DirectToolDispatchOutcome }

const after = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms).unref?.()
  })

/**
 * Runs a post-approval tool execution with lossless promotion into `ctx.backgroundJobs` if a
 * steering message arrives mid-flight. Non-promotable tools run directly with zero overhead.
 */
export async function executeWithDirectBackgroundPromotion<TResult extends PromotedToolSettlement>(
  input: {
    call: PendingDirectToolCall
    parsedArgs: Record<string, unknown>
    ctx: DirectToolDispatchContext
    defaultUntrustedSourceLabel?: string
    /** A program that stays, such as a web server. */
    stays?: PageServerRun | null
    life?: CommandLife
    /** It runs on in the background once the turn has waited this long. */
    waitsMs?: number
    emitToolRow: (
      state: 'running' | 'completed' | 'failed',
      rawOutput?: string,
      endedAs?: 'interrupted',
      webSearchResults?: readonly NativeChatWebSearchResult[],
      untrustedSourceLabel?: string
    ) => void
    execute: (jobSignal: AbortSignal) => Promise<TResult>
    onBackgroundSettled: (
      job: PromotedBackgroundJobSnapshot,
      result: TResult | null,
      error?: unknown
    ) => Promise<void> | void
  }
): Promise<PromotableToolStepResult<TResult>> {
  const { call, parsedArgs, ctx, defaultUntrustedSourceLabel, emitToolRow, execute, onBackgroundSettled } = input
  if (!ctx.backgroundJobs || !isPromotableDirectTool(call.name)) {
    return { promoted: false, result: await execute(ctx.signal) }
  }
  const label = buildPromotedJobLabel(call.name, parsedArgs, ctx.secrets)
  const { stays, life, waitsMs } = input
  let isSettled = false
  let isLate = false
  const runOutcome = await ctx.backgroundJobs.runPromotable({
    toolName: call.name,
    callId: call.callId,
    label,
    secrets: ctx.secrets,
    foregroundSignal: ctx.signal,
    shouldPromoteImmediately: () => Boolean(ctx.steering?.hasPending()),
    ...(stays ? { staysOn: true, promoteWhen: stays.settled(ctx.signal).then(() => void (isSettled = true)) } : {}),
    ...(life ? { life } : {}),
    ...(waitsMs !== undefined ? { promoteWhen: after(waitsMs).then(() => void (isLate = true)) } : {}),
    ...(defaultUntrustedSourceLabel ? { defaultUntrustedSourceLabel } : {}),
    execute,
    onBackgroundSettled: async (job, result, error) => {
      await onBackgroundSettled(job, result, error)
      if (!ctx.isEnded?.()) {
        emitToolRow(
          job.status === 'completed' ? 'completed' : 'failed',
          job.output,
          undefined,
          undefined,
          job.untrustedSourceLabel
        )
        ctx.emitNotice?.(`Background job ${job.jobId} (${job.label}) ${job.status}.`)
      }
    }
  })
  if (!runOutcome.promoted) {
    return { promoted: false, result: runOutcome.value }
  }
  if (stays && isSettled) {
    const words = `${stays.words()} ${lookWords(runOutcome.job.jobId)}`
    emitToolRow('running', words)
    return {
      promoted: true,
      outcome: makeDirectToolResult(call, words, false, ctx.secrets, undefined, ctx.maxToolResultBytes)
    }
  }
  if (waitsMs !== undefined && isLate) {
    const words = runsOnWords(waitsMs, runOutcome.job.jobId)
    emitToolRow('running', words)
    return { promoted: true, outcome: makeDirectToolResult(call, words, false, ctx.secrets, undefined, ctx.maxToolResultBytes) }
  }
  emitToolRow('running', formatPromotedToolRowSummary(runOutcome.job))
  ctx.emitNotice?.(
    `Promoted ${runOutcome.job.label} to background job ${runOutcome.job.jobId} to handle your new steering message.`
  )
  return {
    promoted: true,
    outcome: makeDirectToolResult(
      call,
      formatPromotedToolResult(runOutcome.job),
      false,
      ctx.secrets,
      undefined,
      ctx.maxToolResultBytes
    )
  }
}

export function isBackgroundJobStoppedFailure(job: PromotedBackgroundJobSnapshot): boolean {
  return job.status === 'failed' && Boolean(job.errorMessage?.includes('stopped'))
}

export async function recordCollabPostExecutionAudit(args: {
  call: PendingDirectToolCall
  toolName: string
  parsedArgs: Record<string, unknown>
  liveCtx: DirectToolDispatchContext
  preAudit: PreExecutionAuditState
  out: { text: string; isError: boolean }
  interrupted: boolean
}): Promise<void> {
  const { call, toolName, parsedArgs, liveCtx, preAudit, out, interrupted } = args
  if (toolName !== 'im_send_file' && toolName !== 'code_task_start' && toolName !== 'a2a_delegate') {
    return
  }
  let a2aAuditMeta:
    | { peerName?: string; endpointHost?: string; remoteTaskId?: string; state?: string }
    | undefined
  if (toolName === 'a2a_delegate') {
    try {
      const parsedOut = JSON.parse(out.text) as Record<string, unknown>
      a2aAuditMeta = {
        ...(typeof parsedOut.peerName === 'string' ? { peerName: parsedOut.peerName } : {}),
        ...(typeof parsedOut.endpointHost === 'string'
          ? { endpointHost: parsedOut.endpointHost }
          : {}),
        ...(typeof parsedOut.remoteTaskId === 'string'
          ? { remoteTaskId: parsedOut.remoteTaskId }
          : {}),
        ...(typeof parsedOut.state === 'string' ? { state: parsedOut.state } : {})
      }
    } catch {
      // Leave undefined if error text wasn't JSON.
    }
  }
  await recordPostExecutionAudit(call, parsedArgs, liveCtx, preAudit, {
    isError: out.isError,
    interrupted,
    ...(a2aAuditMeta ? { a2aAuditMeta } : {})
  })
}

export function collectApprovedSensitiveReadPaths(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  liveCtx: DirectReadScope
): string[] {
  const sensitiveReadArg =
    liveCtx.actsForOwner !== false &&
    (toolName === 'read_file' || toolName === 'extract_grounded')
      ? typeof (toolName === 'read_file' ? parsedArgs.path : parsedArgs.file_path) === 'string'
        ? String(toolName === 'read_file' ? parsedArgs.path : parsedArgs.file_path).trim()
        : ''
      : ''
  const approved: string[] = []
  // Only what the gates saw as protected was put to the owner. Any other name may stand for a protected file, so
  // the sandbox has to judge what it really opens.
  const gateScope = { ...liveCtx, actsForOwner: liveCtx.actsForOwner === true }
  if (sensitiveReadArg && isProtectedDirectRead(sensitiveReadArg, gateScope)) {
    approved.push(sensitiveReadArg)
    if (isAbsolute(sensitiveReadArg) && liveCtx.launchDirectory) {
      const rel = relative(resolve(liveCtx.launchDirectory), resolve(sensitiveReadArg)).replaceAll(
        '\\',
        '/'
      )
      if (rel && !rel.startsWith('..')) {
        approved.push(rel)
      }
    }
  }
  return approved
}

/** Defers `mcpBridge.endTurn()` while promoted `mcp__*` background jobs are still running. */
export function endMcpBridgeTurnSafely(
  mcpBridge: { endTurn: () => void } | undefined,
  backgroundJobs: { listJobs: () => { jobId: string; status: string; toolName: string }[]; waitForJob: (id: string) => Promise<unknown> } | undefined
): void {
  if (!mcpBridge) {
    return
  }
  const runningMcpIds =
    backgroundJobs
      ?.listJobs()
      .filter((j) => j.status === 'running' && j.toolName.startsWith('mcp__'))
      .map((j) => j.jobId) ?? []
  if (runningMcpIds.length === 0) {
    mcpBridge.endTurn()
    return
  }
  void Promise.allSettled(runningMcpIds.map((id) => backgroundJobs!.waitForJob(id))).finally(() =>
    mcpBridge.endTurn()
  )
}

export function emitSandboxedDiffJournalItem(
  liveCtx: DirectToolDispatchContext,
  diff: DirectToolDiff | undefined
): void {
  if (!diff) {
    return
  }
  const safeDiffPath = scrubDirectToolText(diff.path, liveCtx.secrets)
  liveCtx.sink.appendItem(
    buildDirectJournalIdentity(liveCtx.agent, liveCtx.sessionId, `pd-diff:${randomUUID()}`),
    {
      kind: 'diff',
      path: safeDiffPath,
      paths: [safeDiffPath],
      patch: buildDirectJournalPayload(diff.patch, liveCtx.secrets)
    },
    { turnScope: liveCtx.turnScope }
  )
  liveCtx.sink.publish()
}
