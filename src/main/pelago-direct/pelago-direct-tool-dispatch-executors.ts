// MCP, collaboration, and sandboxed tool execution handlers for Pelago Direct tool dispatch.
import type { AgentJournalToolCallItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import {
  isPelagoDirectDevAndArtifactToolName,
  type PelagoDirectCollabToolName
} from './pelago-direct-collab-tool-defs'
import { directFileToolPath, isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import { finalizeDirectUndoAndHint } from './pelago-direct-undo-tool-def'
import { shellDefaultUntrustedLabel } from './pelago-direct-python-fs-check'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { OrdinaryWorkScriptPin } from './pelago-direct-ordinary-work'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { PelagoDirectToolName } from './pelago-direct-tool-definitions'
import {
  makeDirectToolResult,
  makeDirectToolResultWithOverflow,
  makeFencedUntrustedToolResultWithOverflow,
  type DirectToolDispatchContext,
  type DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'
import {
  recordPostExecutionAudit,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-gate'
import { withApprovedSensitiveReadPath } from './pelago-direct-path-sandbox'
import { markDirectSessionFileWritten } from './pelago-direct-tool-dispatch'
import {
  executeDirectSandboxedTool,
  type DirectToolExecutionOutput
} from './pelago-direct-tool-runner'
import {
  collectApprovedSensitiveReadPaths,
  emitSandboxedDiffJournalItem,
  executeWithDirectBackgroundPromotion,
  isBackgroundJobStoppedFailure,
  recordCollabPostExecutionAudit
} from './pelago-direct-background-promotion-dispatch'
import {
  noteMcpExternalRead,
  noteSandboxedExternalRead
} from './pelago-direct-turn-external-reads'
import type { PinnedVaultApprovalState } from './pelago-direct-vault-precheck'

export { makeDirectToolResult }

export type EmitDirectToolRowFn = (
  state: AgentJournalToolCallItem['state'],
  rawOutput?: string,
  endedAs?: AgentJournalToolCallItem['endedAs'],
  webSearchResults?: readonly NativeChatWebSearchResult[],
  untrustedSourceLabel?: string
) => void

export async function dispatchDirectMcpToolCall(args: {
  call: PendingDirectToolCall
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  mcpMeta: PelagoDirectMcpToolMeta
  preAudit: PreExecutionAuditState
  emitToolRow: EmitDirectToolRowFn
}): Promise<DirectToolDispatchOutcome> {
  const { call, parsedArgs, ctx, mcpMeta, preAudit, emitToolRow } = args
  if (!ctx.callMcpTool) {
    const msg = `Host MCP bridge unavailable for tool "${call.name}".`
    emitToolRow('failed', msg)
    return makeDirectToolResult(call, msg, true, ctx.secrets)
  }
  const mcpLabel = `MCP tool ${mcpMeta.serverName}/${mcpMeta.displayToolName} output`
  const mcpStep = await executeWithDirectBackgroundPromotion({
    call,
    parsedArgs,
    ctx,
    defaultUntrustedSourceLabel: mcpLabel,
    emitToolRow,
    execute: async (jobSignal) => {
      const out = await ctx.callMcpTool!(call.name, parsedArgs, jobSignal)
      return { ...out, untrustedSourceLabel: mcpLabel }
    },
    onBackgroundSettled: async (job, result) => {
      const isError = result ? result.isError : true
      const interrupted = isBackgroundJobStoppedFailure(job)
      noteMcpExternalRead(mcpMeta, ctx, { isError, interrupted })
      await recordPostExecutionAudit(call, parsedArgs, ctx, preAudit, { isError, interrupted })
    }
  })
  if (mcpStep.promoted) {
    return mcpStep.outcome
  }
  const mcpOut = mcpStep.result
  noteMcpExternalRead(mcpMeta, ctx, { isError: mcpOut.isError, interrupted: ctx.signal.aborted })
  await recordPostExecutionAudit(call, parsedArgs, ctx, preAudit, {
    isError: mcpOut.isError,
    interrupted: ctx.signal.aborted
  })
  if (ctx.signal.aborted) {
    emitToolRow('failed', mcpOut.text || 'MCP tool call interrupted.', 'interrupted')
    return { kind: 'interrupted' }
  }
  emitToolRow(mcpOut.isError ? 'failed' : 'completed', mcpOut.text, undefined, undefined, mcpLabel)
  return makeFencedUntrustedToolResultWithOverflow(call, mcpLabel, mcpOut.text, mcpOut.isError, ctx)
}

export async function dispatchDirectCollabToolCall(args: {
  call: PendingDirectToolCall
  toolName: PelagoDirectCollabToolName
  parsedArgs: Record<string, unknown>
  ctx: DirectToolDispatchContext
  liveCtx: DirectToolDispatchContext
  pinnedA2aAnchor: string | null
  preAudit: PreExecutionAuditState
  emitToolRow: EmitDirectToolRowFn
}): Promise<DirectToolDispatchOutcome> {
  const { call, toolName, parsedArgs, ctx, liveCtx, pinnedA2aAnchor, preAudit, emitToolRow } = args
  const effectiveCollabBotId =
    ctx.initialBotId ??
    (ctx.hasBoundPersona &&
    (isPelagoDirectDevAndArtifactToolName(toolName) ||
      toolName === 'a2a_list_peers' ||
      toolName === 'a2a_delegate')
      ? (ctx.botId ?? null)
      : null)
  const runCollab = (jobSignal: AbortSignal) =>
    executeDirectCollabTool(toolName, parsedArgs, {
      sessionId: ctx.sessionId,
      initialBotId: effectiveCollabBotId,
      services: ctx.pelagoDirectCollab,
      secrets: ctx.secrets,
      cwd: ctx.launchDirectory,
      allowedRoots: [
        ...(ctx.writableAllowedDirs ?? []),
        ...(ctx.readonlyAllowedDirs ?? [])
      ],
      readonlyAllowedFiles: ctx.readonlyAllowedFiles,
      interactionMode: liveCtx.interactionMode,
      pinnedA2aAnchor,
      signal: jobSignal,
      onNotice: ctx.emitApprovalWaitNotice
    })
  const collabUntrustedLabel =
    toolName === 'a2a_delegate' ? 'External A2A peer response' : undefined
  const collabStep = await executeWithDirectBackgroundPromotion({
    call, parsedArgs, ctx: liveCtx, emitToolRow, execute: runCollab,
    ...(collabUntrustedLabel ? { defaultUntrustedSourceLabel: collabUntrustedLabel } : {}),
    onBackgroundSettled: async (job, result) => {
      await recordCollabPostExecutionAudit({
        call, toolName, parsedArgs, liveCtx, preAudit,
        out: result ?? { text: job.output, isError: true },
        interrupted: isBackgroundJobStoppedFailure(job)
      })
    }
  })
  if (collabStep.promoted) { return collabStep.outcome }
  const collabOut = collabStep.result
  await recordCollabPostExecutionAudit({
    call, toolName, parsedArgs, liveCtx, preAudit, out: collabOut, interrupted: liveCtx.signal.aborted
  })
  if (ctx.signal.aborted) {
    emitToolRow('failed', collabOut.text || 'Collaboration tool call interrupted.', 'interrupted')
    return { kind: 'interrupted' }
  }
  emitToolRow(collabOut.isError ? 'failed' : 'completed', collabOut.text, undefined, undefined, collabOut.untrustedSourceLabel)
  if (collabOut.untrustedSourceLabel) {
    return makeFencedUntrustedToolResultWithOverflow(
      call,
      collabOut.untrustedSourceLabel,
      collabOut.text,
      collabOut.isError,
      liveCtx
    )
  }
  return makeDirectToolResultWithOverflow(call, collabOut.text, collabOut.isError, liveCtx)
}

export async function dispatchDirectSandboxedToolCall(args: {
  call: PendingDirectToolCall
  toolName: Exclude<PelagoDirectToolName, 'ask_user_question' | 'run_batch_script'>
  parsedArgs: Record<string, unknown>
  liveCtx: DirectToolDispatchContext
  needsLiveWebPolicy: boolean
  governancePolicy: PelagoGovernancePolicy
  pinnedVaultApproval: PinnedVaultApprovalState | null
  pinnedBrowserTarget: ControlledBrowserPinnedTargetExpectation | null
  scriptPins?: readonly OrdinaryWorkScriptPin[]
  preAudit: PreExecutionAuditState
  emitToolRow: EmitDirectToolRowFn
}): Promise<DirectToolDispatchOutcome> {
  const {
    call,
    toolName,
    parsedArgs,
    liveCtx,
    needsLiveWebPolicy,
    governancePolicy,
    pinnedVaultApproval,
    pinnedBrowserTarget,
    scriptPins,
    preAudit,
    emitToolRow
  } = args
  const postWaitWebPolicy =
    needsLiveWebPolicy && liveCtx.getWebAccessPolicy
      ? await liveCtx
          .getWebAccessPolicy()
          .catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
      : liveCtx.webAccessPolicy
  const runSandboxed = (jobSignal: AbortSignal): Promise<DirectToolExecutionOutput> =>
    executeDirectSandboxedTool(toolName, parsedArgs, {
      ...liveCtx,
      signal: jobSignal,
      webAccessPolicy: postWaitWebPolicy,
      governancePolicy,
      vaultSecrets: liveCtx.secrets,
      undoFileChange: liveCtx.pelagoDirectCollab?.executionGovernance?.undoFileChange,
      ...(pinnedVaultApproval ? { pinnedVaultApproval } : {}),
      ...(pinnedBrowserTarget ? { pinnedBrowserTarget } : {}),
      ...(scriptPins?.length ? { scriptPins } : {})
    })
  const approvedSensitivePaths = collectApprovedSensitiveReadPaths(toolName, parsedArgs, liveCtx)
  const invokeSandboxed = (jobSignal: AbortSignal) => {
    noteSandboxedExternalRead(toolName, parsedArgs, liveCtx)
    return approvedSensitivePaths.length > 0
      ? withApprovedSensitiveReadPath(approvedSensitivePaths, () => runSandboxed(jobSignal))
      : runSandboxed(jobSignal)
  }
  const defaultExternalLabel =
    toolName === 'web_fetch' || toolName === 'web_search' || toolName === 'vault_http_request' || toolName.startsWith('server_') || toolName.startsWith('browser_')
      ? `External ${toolName} output`
      : toolName === 'run_shell' && typeof parsedArgs.command === 'string'
        ? shellDefaultUntrustedLabel(parsedArgs.command, { ...liveCtx, cwd: typeof parsedArgs.cwd === 'string' ? parsedArgs.cwd : undefined })
        : undefined
  const sandboxStep = await executeWithDirectBackgroundPromotion({
    call,
    parsedArgs,
    ctx: liveCtx,
    ...(defaultExternalLabel ? { defaultUntrustedSourceLabel: defaultExternalLabel } : {}),
    emitToolRow,
    execute: invokeSandboxed,
    onBackgroundSettled: async (job, result) => {
      await recordPostExecutionAudit(call, parsedArgs, liveCtx, preAudit, {
        isError: result ? result.isError : true,
        interrupted: isBackgroundJobStoppedFailure(job),
        diffPatch: result?.diff?.patch,
        webAuditMeta: result?.webAuditMeta,
        vaultAuditMeta: result?.vaultAuditMeta,
        browserAuditMeta: result?.browserAuditMeta
      })
    }
  })
  if (sandboxStep.promoted) {
    return sandboxStep.outcome
  }
  const executed = sandboxStep.result
  if (
    !executed.isError &&
    isDirectFileChangeTool(toolName)
  ) {
    markDirectSessionFileWritten(liveCtx.sessionId)
    const changedPath = directFileToolPath(toolName, parsedArgs)
    if (changedPath) {
      liveCtx.pelagoDirectCollab?.notifyWorkspaceFileChanged?.({
        sessionId: liveCtx.sessionId,
        path: changedPath,
        cwd: liveCtx.launchDirectory
      })
    }
  }
  await recordPostExecutionAudit(call, parsedArgs, liveCtx, preAudit, {
    isError: executed.isError,
    interrupted: liveCtx.signal.aborted,
    diffPatch: executed.diff?.patch,
    webAuditMeta: executed.webAuditMeta,
    vaultAuditMeta: executed.vaultAuditMeta,
    browserAuditMeta: executed.browserAuditMeta
  })
  const resultText = finalizeDirectUndoAndHint(toolName, parsedArgs, executed, liveCtx, preAudit)
  if (liveCtx.signal.aborted) {
    emitToolRow('failed', executed.text || 'Tool call interrupted.', 'interrupted')
    return { kind: 'interrupted' }
  }
  emitToolRow(
    executed.isError ? 'failed' : 'completed',
    resultText,
    undefined,
    executed.webSearchResults,
    executed.untrustedSourceLabel
  )
  emitSandboxedDiffJournalItem(liveCtx, executed.diff)
  if (executed.untrustedSourceLabel) {
    return makeFencedUntrustedToolResultWithOverflow(call, executed.untrustedSourceLabel, resultText, executed.isError, liveCtx, executed.images)
  }
  return makeDirectToolResultWithOverflow(call, resultText, executed.isError, liveCtx, executed.images)
}
