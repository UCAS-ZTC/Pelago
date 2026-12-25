// MCP, collaboration, and sandboxed tool execution handlers for Pelago Direct tool dispatch.
import { randomUUID } from 'node:crypto'
import { isAbsolute, relative, resolve } from 'node:path'
import type { AgentJournalToolCallItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import { untrustedContent } from '../../shared/quoted-text-fence'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import {
  isPelagoDirectDevAndArtifactToolName,
  type PelagoDirectCollabToolName
} from './pelago-direct-collab-tool-defs'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import {
  buildDirectJournalPayload,
  scrubDirectToolText
} from './pelago-direct-output-sanitizer'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { PelagoDirectToolName } from './pelago-direct-tool-definitions'
import {
  makeDirectToolResult,
  makeFencedUntrustedToolResult,
  type DirectToolDispatchContext,
  type DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'
import {
  recordPostExecutionAudit,
  type PreExecutionAuditState
} from './pelago-direct-tool-exec-gate'
import {
  isSensitiveWorkspaceSecretPath,
  withApprovedSensitiveReadPath
} from './pelago-direct-path-sandbox'
import { markDirectSessionFileWritten } from './pelago-direct-tool-dispatch'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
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
  const mcpOut = await ctx.callMcpTool(call.name, parsedArgs, ctx.signal)
  await recordPostExecutionAudit(call, parsedArgs, ctx, preAudit, {
    isError: mcpOut.isError,
    interrupted: ctx.signal.aborted
  })
  if (ctx.signal.aborted) {
    emitToolRow('failed', mcpOut.text || 'MCP tool call interrupted.', 'interrupted')
    return { kind: 'interrupted' }
  }
  const mcpLabel = `MCP tool ${mcpMeta.serverName}/${mcpMeta.displayToolName} output`
  emitToolRow(mcpOut.isError ? 'failed' : 'completed', mcpOut.text, undefined, undefined, mcpLabel)
  const fenced = untrustedContent(mcpLabel, mcpOut.text)
  return makeDirectToolResult(
    call,
    fenced,
    mcpOut.isError,
    ctx.secrets,
    undefined,
    ctx.maxToolResultBytes
  )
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
  const collabOut = await executeDirectCollabTool(toolName, parsedArgs, {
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
    signal: liveCtx.signal
  })
  if (toolName === 'im_send_file' || toolName === 'code_task_start' || toolName === 'a2a_delegate') {
    let a2aAuditMeta:
      | { peerName?: string; endpointHost?: string; remoteTaskId?: string; state?: string }
      | undefined
    if (toolName === 'a2a_delegate') {
      try {
        const parsedOut = JSON.parse(collabOut.text) as Record<string, unknown>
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
      isError: collabOut.isError,
      interrupted: liveCtx.signal.aborted,
      ...(a2aAuditMeta ? { a2aAuditMeta } : {})
    })
  }
  if (ctx.signal.aborted) {
    emitToolRow('failed', collabOut.text || 'Collaboration tool call interrupted.', 'interrupted')
    return { kind: 'interrupted' }
  }
  emitToolRow(
    collabOut.isError ? 'failed' : 'completed',
    collabOut.text,
    undefined,
    undefined,
    collabOut.untrustedSourceLabel
  )
  if (collabOut.untrustedSourceLabel) {
    return makeFencedUntrustedToolResult(
      call,
      collabOut.untrustedSourceLabel,
      collabOut.text,
      collabOut.isError,
      liveCtx.secrets,
      liveCtx.maxToolResultBytes
    )
  }
  return makeDirectToolResult(
    call,
    collabOut.text,
    collabOut.isError,
    ctx.secrets,
    undefined,
    ctx.maxToolResultBytes
  )
}

export async function dispatchDirectSandboxedToolCall(args: {
  call: PendingDirectToolCall
  toolName: Exclude<PelagoDirectToolName, 'ask_user_question'>
  parsedArgs: Record<string, unknown>
  liveCtx: DirectToolDispatchContext
  needsLiveWebPolicy: boolean
  governancePolicy: PelagoGovernancePolicy
  pinnedVaultApproval: PinnedVaultApprovalState | null
  pinnedBrowserTarget: ControlledBrowserPinnedTargetExpectation | null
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
    preAudit,
    emitToolRow
  } = args
  const postWaitWebPolicy =
    needsLiveWebPolicy && liveCtx.getWebAccessPolicy
      ? await liveCtx
          .getWebAccessPolicy()
          .catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
      : liveCtx.webAccessPolicy
  const runSandboxed = () =>
    executeDirectSandboxedTool(toolName, parsedArgs, {
      ...liveCtx,
      webAccessPolicy: postWaitWebPolicy,
      governancePolicy,
      vaultSecrets: liveCtx.secrets,
      ...(pinnedVaultApproval ? { pinnedVaultApproval } : {}),
      ...(pinnedBrowserTarget ? { pinnedBrowserTarget } : {})
    })
  const sensitiveReadArg =
    liveCtx.actsForOwner !== false &&
    (toolName === 'read_file' || toolName === 'extract_grounded')
      ? typeof (toolName === 'read_file' ? parsedArgs.path : parsedArgs.file_path) === 'string'
        ? String(toolName === 'read_file' ? parsedArgs.path : parsedArgs.file_path).trim()
        : ''
      : ''
  const approvedSensitivePaths: string[] = []
  if (sensitiveReadArg && isSensitiveWorkspaceSecretPath(sensitiveReadArg)) {
    approvedSensitivePaths.push(sensitiveReadArg)
    if (isAbsolute(sensitiveReadArg) && liveCtx.launchDirectory) {
      const rel = relative(resolve(liveCtx.launchDirectory), resolve(sensitiveReadArg)).replaceAll('\\', '/')
      if (rel && !rel.startsWith('..')) {
        approvedSensitivePaths.push(rel)
      }
    }
  }
  const executed =
    approvedSensitivePaths.length > 0
      ? await withApprovedSensitiveReadPath(approvedSensitivePaths, runSandboxed)
      : await runSandboxed()
  if (
    !executed.isError &&
    (toolName === 'write_file' || toolName === 'edit_file' || toolName === 'delete_file')
  ) {
    markDirectSessionFileWritten(liveCtx.sessionId)
    if (typeof parsedArgs.path === 'string') {
      liveCtx.pelagoDirectCollab?.notifyWorkspaceFileChanged?.({
        sessionId: liveCtx.sessionId,
        path: parsedArgs.path,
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
  if (liveCtx.signal.aborted) {
    emitToolRow('failed', executed.text || 'Tool call interrupted.', 'interrupted')
    return { kind: 'interrupted' }
  }
  emitToolRow(
    executed.isError ? 'failed' : 'completed',
    executed.text,
    undefined,
    executed.webSearchResults,
    executed.untrustedSourceLabel
  )
  if (executed.diff) {
    const safeDiffPath = scrubDirectToolText(executed.diff.path, liveCtx.secrets)
    liveCtx.sink.appendItem(
      buildDirectJournalIdentity(liveCtx.agent, liveCtx.sessionId, `pd-diff:${randomUUID()}`),
      {
        kind: 'diff',
        path: safeDiffPath,
        paths: [safeDiffPath],
        patch: buildDirectJournalPayload(executed.diff.patch, liveCtx.secrets)
      },
      { turnScope: liveCtx.turnScope }
    )
    liveCtx.sink.publish()
  }
  if (executed.untrustedSourceLabel) {
    return makeFencedUntrustedToolResult(
      call,
      executed.untrustedSourceLabel,
      executed.text,
      executed.isError,
      liveCtx.secrets,
      liveCtx.maxToolResultBytes,
      executed.images
    )
  }
  return makeDirectToolResult(
    call,
    executed.text,
    executed.isError,
    liveCtx.secrets,
    executed.images,
    liveCtx.maxToolResultBytes
  )
}
