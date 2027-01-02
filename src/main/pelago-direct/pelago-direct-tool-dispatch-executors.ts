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
import { shellDefaultUntrustedLabel } from './pelago-direct-python-fs-check'
import { finalizeSandboxedToolOutcome } from './pelago-direct-sandbox-outcome'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { OrdinaryWorkScriptPin } from './pelago-direct-ordinary-work'
import { pageServerRunOf } from './pelago-direct-page-server-run'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { PelagoDirectToolName } from './pelago-direct-tool-definitions'
import {
  makeDirectToolResult,
  makeDirectToolResultWithOverflow,
  makeFencedUntrustedToolResultWithOverflow,
  resolveOwnAgentReadCheck,
  type DirectToolDispatchContext,
  type DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'
import {
  recordPostExecutionAudit,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-gate'
import { withApprovedSensitiveReadPath } from './pelago-direct-path-sandbox'
import { bindSharedFileWriteInspector } from './pelago-direct-shared-file-guard'
import {
  executeDirectSandboxedTool,
  type DirectToolExecutionOutput
} from './pelago-direct-tool-runner'
import {
  collectApprovedSensitiveReadPaths,
  executeWithDirectBackgroundPromotion,
  isBackgroundJobStoppedFailure,
  recordCollabPostExecutionAudit
} from './pelago-direct-background-promotion-dispatch'
import { newCommandLife, shellWaitMs } from './pelago-direct-command-life'
import { getSessionWorkspaceBridge } from './workspace-bridge/direct-workspace-bridge'
import { isWokenAfterCommands } from '../pelago-tools/background/background-commands'
import {
  noteMcpExternalRead,
  noteSandboxedExternalRead
} from './pelago-direct-turn-external-reads'
import type { PinnedVaultApprovalState } from './pelago-direct-vault-precheck'
import { withNotesAfterSearch } from './pelago-direct-notes-after-search'
import { settleSharedAfterCommand } from './pelago-direct-shared-watch'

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
      toolName === 'a2a_delegate' ||
      toolName === 'approval_request' ||
      toolName === 'model_runs' ||
      toolName === 'model_stop')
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
  const page = await pageServerRunOf(toolName, parsedArgs, liveCtx)
  const taken = page !== null && 'taken' in page ? page.taken : null
  const stays = page !== null && 'settled' in page ? page : null
  const isHere = (getSessionWorkspaceBridge(liveCtx.sessionId)?.kind ?? 'local') === 'local'
  // Where nobody brings the outcome of a command into the chat later, its time limit ends it.
  const runsOn = toolName === 'run_shell' && stays === null && isHere && liveCtx.backgroundJobs !== undefined && isWokenAfterCommands(liveCtx.sessionId)
  const life = runsOn || (stays !== null && isHere) ? newCommandLife() : undefined
  const runSandboxed = async (jobSignal: AbortSignal): Promise<DirectToolExecutionOutput> => {
    if (taken !== null) { return { text: taken, isError: true } }
    const out = await executeDirectSandboxedTool(toolName, parsedArgs, {
      ...liveCtx,
      staysOpen: stays !== null,
      life,
      signal: jobSignal,
      webAccessPolicy: postWaitWebPolicy,
      governancePolicy,
      vaultSecrets: liveCtx.secrets,
      undoFileChange: liveCtx.pelagoDirectCollab?.executionGovernance?.undoFileChange,
      canReadOwnAgentSession: resolveOwnAgentReadCheck(liveCtx),
      inspectSharedFileWrite: bindSharedFileWriteInspector(liveCtx.pelagoDirectCollab?.executionGovernance),
      readOwnerOrder: async () => (liveCtx.actsForOwner ? await liveCtx.pelagoDirectCollab?.readOwnerOrder?.(liveCtx.sessionId).catch(() => []) : undefined) ?? [],
      ...(pinnedVaultApproval ? { pinnedVaultApproval } : {}),
      ...(pinnedBrowserTarget ? { pinnedBrowserTarget } : {}),
      ...(scriptPins?.length ? { scriptPins } : {})
    })
    const notice = await settleSharedAfterCommand(preAudit, liveCtx, call.callId)
    return withNotesAfterSearch(notice ? { ...out, text: `${notice}\n\n${out.text}` } : out, toolName, parsedArgs, liveCtx)
  }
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
    stays,
    life,
    ...(runsOn ? { waitsMs: shellWaitMs(Number(parsedArgs.timeout_ms ?? Number.NaN)) } : {}),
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
  return finalizeSandboxedToolOutcome({
    call,
    toolName,
    parsedArgs,
    liveCtx,
    preAudit,
    executed: sandboxStep.result,
    emitToolRow
  })
}
