// Per-call policy gate, CAS approval/question prompts, journal revision, and diff emission.
import { randomUUID } from 'node:crypto'
import type { AgentJournalToolCallItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import {
  isPelagoControlledBrowserMutatingTool,
  isPelagoControlledBrowserToolName
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { untrustedContent } from '../../shared/quoted-text-fence'
import type { ModelFabricIrImagePart } from '../model-fabric/model-fabric-ir-types'
import { runWithIdeAskBrowserToctouPin } from './pelago-direct-browser-policy'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import {
  buildDirectJournalIdentity,
  parseDirectToolArgsJson,
  scrubAndBoundDirectInput
} from './pelago-direct-journal-input'
import {
  boundUtf8HeadTail,
  buildDirectJournalPayload,
  buildDirectLlmToolText,
  DIRECT_LLM_RESULT_BYTES,
  scrubDirectToolText
} from './pelago-direct-output-sanitizer'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import { isPelagoDirectToolName } from './pelago-direct-tool-definitions'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import {
  isPelagoDirectCollabToolName,
  isPelagoDirectDevAndArtifactToolName
} from './pelago-direct-collab-tool-defs'
import { REPLY_ONLY_REFUSAL } from '../bots/bot-look-around-policy'
import { ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import {
  executeDirectAskUserQuestion,
  requestDirectToolApproval
} from './pelago-direct-tool-prompts'
import {
  capturePreExecutionAuditState,
  evaluateExecutionGovernanceGate,
  recordPostExecutionAudit
} from './pelago-direct-tool-exec-gate'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import {
  runWithIdeAskVaultToctouPin,
  type PinnedVaultApprovalState
} from './pelago-direct-vault-precheck'
import { isPelagoDirectVaultProxyToolName } from './pelago-direct-vault-tool-defs'
import {
  resolveAuthorizedSharedDeliverableFlags,
  type DirectToolDispatchContext,
  type DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'

export type {
  DirectToolDispatchContext,
  DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'

function makeToolResult(
  call: PendingDirectToolCall,
  text: string,
  isError: boolean,
  secrets: readonly string[],
  images?: readonly ModelFabricIrImagePart[],
  maxBytes?: number
): DirectToolDispatchOutcome {
  return {
    kind: 'result',
    part: {
      kind: 'tool_result',
      callId: call.callId,
      name: call.name,
      callKind: 'function',
      text: buildDirectLlmToolText(text, secrets, maxBytes),
      isError,
      ...(images?.length ? { images: [...images] } : {})
    }
  }
}

/** Validates, authorizes, runs, and journals one Pelago Direct tool call. */
export async function dispatchDirectToolCall(
  call: PendingDirectToolCall,
  ctx: DirectToolDispatchContext
): Promise<DirectToolDispatchOutcome> {
  const parsed = parseDirectToolArgsJson(call.argsJson)
  // Unique recordId per invocation prevents repeating `call_0` IDs from overwriting prior journal rows.
  const toolIdentity = buildDirectJournalIdentity(
    ctx.agent,
    ctx.sessionId,
    `pd-tool:${randomUUID()}`
  )
  const safeInput = scrubAndBoundDirectInput(parsed.ok ? parsed.value : call.argsJson, ctx.secrets)

  const emitToolRow = (
    state: AgentJournalToolCallItem['state'],
    rawOutput?: string,
    endedAs?: AgentJournalToolCallItem['endedAs'],
    webSearchResults?: readonly NativeChatWebSearchResult[]
  ): void => {
    const output = rawOutput !== undefined ? buildDirectJournalPayload(rawOutput, ctx.secrets) : undefined
    ctx.sink.appendItem(
      toolIdentity,
      {
        kind: 'tool-call',
        name: call.name,
        callId: call.callId,
        input: safeInput,
        state,
        ...(endedAs ? { endedAs } : {}),
        ...(output ? { output } : {}),
        ...(webSearchResults?.length ? { webSearchResults: [...webSearchResults] } : {})
      },
      { turnScope: ctx.turnScope }
    )
    ctx.sink.publish()
  }

  if (!parsed.ok) {
    const errText = `Invalid tool arguments: ${parsed.error}`
    emitToolRow('failed', errText)
    return makeToolResult(call, errText, true, ctx.secrets, undefined, ctx.maxToolResultBytes)
  }

  if (call.name === ENABLE_TOOLS_TOOL_NAME) {
    if (ctx.readOnlyMode === 'reply-only') {
      emitToolRow('failed', REPLY_ONLY_REFUSAL)
      return makeToolResult(call, REPLY_ONLY_REFUSAL, true, ctx.secrets, undefined, ctx.maxToolResultBytes)
    }
    if (!ctx.compactToolController) {
      const msg = 'All authorized tools are already active in full mode.'
      emitToolRow('completed', msg)
      return makeToolResult(call, msg, false, ctx.secrets, undefined, ctx.maxToolResultBytes)
    }
    const expanded = ctx.compactToolController.expand(parsed.value)
    emitToolRow('completed', expanded.text)
    return makeToolResult(call, expanded.text, false, ctx.secrets, undefined, ctx.maxToolResultBytes)
  }

  const isBotSession = ctx.isBotHomeSession === true
  const needsLiveWebPolicy =
    isPelagoDirectWebToolName(call.name) || isPelagoControlledBrowserToolName(call.name)
  const liveWebAccessPolicy =
    needsLiveWebPolicy && ctx.getWebAccessPolicy
      ? await ctx
          .getWebAccessPolicy()
          .catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
      : ctx.webAccessPolicy
  const liveCtx: DirectToolDispatchContext =
    liveWebAccessPolicy !== ctx.webAccessPolicy
      ? { ...ctx, webAccessPolicy: liveWebAccessPolicy }
      : ctx
  const { isAuthorizedSharedDeliverableWrite, isAuthorizedSharedDeliverableMutation } =
    await resolveAuthorizedSharedDeliverableFlags(call.name, parsed.value, liveCtx)

  const verdict = classifyDirectToolPolicy(call.name, parsed.value, {
    permissionMode: liveCtx.permissionMode, interactionMode: liveCtx.interactionMode, readOnlyMode: liveCtx.readOnlyMode,
    alwaysAllowed: liveCtx.alwaysAllowed, sessionId: liveCtx.sessionId, secrets: liveCtx.secrets, mcpToolMeta: liveCtx.mcpToolMeta,
    isBotSession, hasBoundPersona: liveCtx.hasBoundPersona === true, isStructuredWorkerSession: liveCtx.isStructuredWorkerSession === true, actsForOwner: liveCtx.actsForOwner,
    vaultProxyEnabled: liveCtx.vaultProxyEnabled, hasCollabServices: Boolean(liveCtx.pelagoDirectCollab),
    isAuthorizedSharedDeliverableWrite, webAccessPolicy: liveCtx.webAccessPolicy
  })
  if (verdict.decision === 'deny') { emitToolRow('failed', verdict.reason); return makeToolResult(call, verdict.reason, true, liveCtx.secrets, undefined, liveCtx.maxToolResultBytes) }
  ctx.compactToolController?.autoActivateIfAuthorized(call.name)

  emitToolRow('running')
  try {
    const execGate = await evaluateExecutionGovernanceGate(call, parsed.value, liveCtx, isAuthorizedSharedDeliverableMutation)
    if (execGate.kind === 'interrupted') { emitToolRow('failed', execGate.message, 'interrupted'); return { kind: 'interrupted' } }
    if (execGate.kind === 'deny') { emitToolRow('failed', execGate.reason); return makeToolResult(call, execGate.reason, true, ctx.secrets) }
    const approvedProposalId = execGate.kind === 'approved' ? execGate.approvedProposalId : undefined
    let pinnedVaultApproval: PinnedVaultApprovalState | null =
      execGate.kind === 'approved' ? (execGate.pinnedVaultApproval ?? null) : null
    let pinnedBrowserTarget: ControlledBrowserPinnedTargetExpectation | null =
      execGate.kind === 'approved' ? (execGate.pinnedBrowserTarget ?? null) : null
    const pinnedA2aAnchor: string | null =
      execGate.kind === 'approved' ? (execGate.pinnedA2aAnchor ?? null) : null
    if (execGate.kind === 'pass' && verdict.decision === 'ask') {
      const approval = isPelagoDirectVaultProxyToolName(call.name)
        ? await runWithIdeAskVaultToctouPin({
            args: parsed.value, ctx: { ...liveCtx, vaultSecrets: liveCtx.secrets }, baseSecrets: liveCtx.secrets,
            requestApproval: () => requestDirectToolApproval(ctx, call.name, verdict)
          })
        : isPelagoControlledBrowserMutatingTool(call.name)
          ? await runWithIdeAskBrowserToctouPin({
              toolName: call.name, args: parsed.value, sessionId: liveCtx.sessionId,
              requestApproval: () => requestDirectToolApproval(ctx, call.name, verdict)
            })
          : await requestDirectToolApproval(ctx, call.name, verdict)
      if (approval.kind === 'interrupted') { emitToolRow('failed', approval.message, 'interrupted'); return { kind: 'interrupted' } }
      if (approval.kind === 'denied') { emitToolRow('failed', approval.message); return makeToolResult(call, approval.message, true, ctx.secrets) }
      pinnedVaultApproval = 'pinned' in approval ? (approval.pinned as PinnedVaultApprovalState) : null
      pinnedBrowserTarget = 'pinnedBrowser' in approval ? (approval.pinnedBrowser as ControlledBrowserPinnedTargetExpectation) : null
    }

    if (call.name === 'ask_user_question') {
      const questionResult = await executeDirectAskUserQuestion(ctx, parsed.value)
      if (questionResult.kind === 'interrupted') {
        emitToolRow('failed', questionResult.message, 'interrupted')
        return { kind: 'interrupted' }
      }
      if (questionResult.kind === 'error') {
        emitToolRow('failed', questionResult.message)
        return makeToolResult(call, questionResult.message, true, ctx.secrets)
      }
      emitToolRow('completed', questionResult.text)
      return makeToolResult(call, questionResult.text, false, ctx.secrets)
    }

    const preAudit = await capturePreExecutionAuditState(
      call,
      parsed.value,
      ctx,
      isAuthorizedSharedDeliverableMutation,
      approvedProposalId
    )

    const mcpMeta = ctx.mcpToolMeta?.get(call.name)
    if (mcpMeta) {
      if (!ctx.callMcpTool) {
        const msg = `Host MCP bridge unavailable for tool "${call.name}".`
        emitToolRow('failed', msg)
        return makeToolResult(call, msg, true, ctx.secrets)
      }
      const mcpOut = await ctx.callMcpTool(call.name, parsed.value, ctx.signal)
      await recordPostExecutionAudit(call, parsed.value, ctx, preAudit, {
        isError: mcpOut.isError,
        interrupted: ctx.signal.aborted
      })
      if (ctx.signal.aborted) {
        emitToolRow('failed', mcpOut.text || 'MCP tool call interrupted.', 'interrupted')
        return { kind: 'interrupted' }
      }
      emitToolRow(mcpOut.isError ? 'failed' : 'completed', mcpOut.text)
      const fenced = untrustedContent(
        `MCP tool ${mcpMeta.serverName}/${mcpMeta.displayToolName} output`,
        mcpOut.text
      )
      return makeToolResult(call, fenced, mcpOut.isError, ctx.secrets, undefined, ctx.maxToolResultBytes)
    }

    if (isPelagoDirectCollabToolName(call.name)) {
      const effectiveCollabBotId =
        ctx.initialBotId ??
        (ctx.hasBoundPersona &&
        (isPelagoDirectDevAndArtifactToolName(call.name) ||
          call.name === 'a2a_list_peers' ||
          call.name === 'a2a_delegate')
          ? (ctx.botId ?? null)
          : null)
      const collabOut = await executeDirectCollabTool(call.name, parsed.value, {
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
      if (call.name === 'im_send_file' || call.name === 'code_task_start' || call.name === 'a2a_delegate') {
        let a2aAuditMeta:
          | { peerName?: string; endpointHost?: string; remoteTaskId?: string; state?: string }
          | undefined
        if (call.name === 'a2a_delegate') {
          try {
            const parsedOut = JSON.parse(collabOut.text) as Record<string, unknown>
            a2aAuditMeta = {
              ...(typeof parsedOut.peerName === 'string' ? { peerName: parsedOut.peerName } : {}),
              ...(typeof parsedOut.endpointHost === 'string' ? { endpointHost: parsedOut.endpointHost } : {}),
              ...(typeof parsedOut.remoteTaskId === 'string' ? { remoteTaskId: parsedOut.remoteTaskId } : {}),
              ...(typeof parsedOut.state === 'string' ? { state: parsedOut.state } : {})
            }
          } catch {
            // Leave undefined if error text wasn't JSON.
          }
        }
        await recordPostExecutionAudit(call, parsed.value, liveCtx, preAudit, {
          isError: collabOut.isError,
          interrupted: liveCtx.signal.aborted,
          ...(a2aAuditMeta ? { a2aAuditMeta } : {})
        })
      }
      if (ctx.signal.aborted) {
        emitToolRow('failed', collabOut.text || 'Collaboration tool call interrupted.', 'interrupted')
        return { kind: 'interrupted' }
      }
      emitToolRow(collabOut.isError ? 'failed' : 'completed', collabOut.text)
      if (collabOut.untrustedSourceLabel) {
        const scrubbed = scrubDirectToolText(collabOut.text, liveCtx.secrets).replace(/>{32,}/g, '>>>')
        const resultCap = liveCtx.maxToolResultBytes ?? DIRECT_LLM_RESULT_BYTES
        const preCapped = boundUtf8HeadTail(scrubbed, Math.max(1_536, resultCap - 768)).text
        const fenced = untrustedContent(collabOut.untrustedSourceLabel, preCapped)
        return {
          kind: 'result',
          part: {
            kind: 'tool_result',
            callId: call.callId,
            name: call.name,
            callKind: 'function',
            text: fenced,
            isError: collabOut.isError
          }
        }
      }
      return makeToolResult(call, collabOut.text, collabOut.isError, ctx.secrets, undefined, ctx.maxToolResultBytes)
    }

    if (!isPelagoDirectToolName(call.name) || call.name === 'ask_user_question') {
      const unknownMsg = `Unknown tool "${call.name}".`
      emitToolRow('failed', unknownMsg)
      return makeToolResult(call, unknownMsg, true, ctx.secrets)
    }

    const postWaitWebPolicy =
      needsLiveWebPolicy && liveCtx.getWebAccessPolicy
        ? await liveCtx.getWebAccessPolicy().catch(() => ({ enabled: false, allowedDomains: [], blockedDomains: [] }))
        : liveCtx.webAccessPolicy
    const executed = await executeDirectSandboxedTool(call.name, parsed.value, {
      ...liveCtx, webAccessPolicy: postWaitWebPolicy, governancePolicy: execGate.governancePolicy, vaultSecrets: liveCtx.secrets,
      ...(pinnedVaultApproval ? { pinnedVaultApproval } : {}),
      ...(pinnedBrowserTarget ? { pinnedBrowserTarget } : {})
    })
    if (
      !executed.isError &&
      (call.name === 'write_file' || call.name === 'edit_file' || call.name === 'delete_file') &&
      typeof parsed.value.path === 'string'
    ) {
      liveCtx.pelagoDirectCollab?.notifyWorkspaceFileChanged?.({
        sessionId: liveCtx.sessionId,
        path: parsed.value.path,
        cwd: liveCtx.launchDirectory
      })
    }
    await recordPostExecutionAudit(call, parsed.value, liveCtx, preAudit, {
      isError: executed.isError, interrupted: liveCtx.signal.aborted, diffPatch: executed.diff?.patch,
      webAuditMeta: executed.webAuditMeta, vaultAuditMeta: executed.vaultAuditMeta,
      browserAuditMeta: executed.browserAuditMeta
    })
    if (liveCtx.signal.aborted) {
      emitToolRow('failed', executed.text || 'Tool call interrupted.', 'interrupted')
      return { kind: 'interrupted' }
    }
    emitToolRow(executed.isError ? 'failed' : 'completed', executed.text, undefined, executed.webSearchResults)
    if (executed.diff) {
      const safeDiffPath = scrubDirectToolText(executed.diff.path, liveCtx.secrets)
      liveCtx.sink.appendItem(
        buildDirectJournalIdentity(liveCtx.agent, liveCtx.sessionId, `pd-diff:${randomUUID()}`),
        { kind: 'diff', path: safeDiffPath, paths: [safeDiffPath], patch: buildDirectJournalPayload(executed.diff.patch, liveCtx.secrets) },
        { turnScope: liveCtx.turnScope }
      )
      liveCtx.sink.publish()
    }
    if (executed.untrustedSourceLabel) {
      // Scrub, collapse pathological `>` runs, and cap BEFORE wrapping so post-wrap clamping never breaks the fence.
      const scrubbed = scrubDirectToolText(executed.text, liveCtx.secrets).replace(/>{32,}/g, '>>>')
      const resultCap = liveCtx.maxToolResultBytes ?? DIRECT_LLM_RESULT_BYTES
      const preCapped = boundUtf8HeadTail(scrubbed, Math.max(1_536, resultCap - 768)).text
      const fenced = untrustedContent(executed.untrustedSourceLabel, preCapped)
      return {
        kind: 'result',
        part: {
          kind: 'tool_result',
          callId: call.callId,
          name: call.name,
          callKind: 'function',
          text: fenced,
          isError: executed.isError,
          ...(executed.images?.length ? { images: executed.images } : {})
        }
      }
    }
    return makeToolResult(call, executed.text, executed.isError, liveCtx.secrets, executed.images, liveCtx.maxToolResultBytes)
  } catch (error) {
    const errMsg = ctx.signal.aborted
      ? 'Tool call interrupted.'
      : scrubDirectToolText(
          error instanceof Error ? error.message : 'Unexpected tool dispatch error.',
          ctx.secrets
        )
    emitToolRow('failed', errMsg, ctx.signal.aborted ? 'interrupted' : undefined)
    return ctx.signal.aborted
      ? { kind: 'interrupted' }
      : makeToolResult(call, errMsg, true, ctx.secrets)
  }
}
