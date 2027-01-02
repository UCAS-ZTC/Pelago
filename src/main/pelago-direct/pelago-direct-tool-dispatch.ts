// Per-call policy gate, CAS approval/question prompts, journal revision, and diff emission.
import { movedPlaceWords, toolArgumentsAtCurrentPlaces } from '../data-places/old-paths-in-orders'
import { lookAtBackgroundCommand } from './pelago-direct-background-look'
import { repeatVerdict } from './pelago-direct-repeat-guard'
import { randomUUID } from 'node:crypto'
import type { AgentJournalToolCallItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { NativeChatWebSearchResult } from '../../shared/native-chat/tools/native-chat-tool-identity'
import { isPelagoControlledBrowserMutatingTool } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { REPLY_ONLY_REFUSAL } from '../bots/bot-look-around-policy'
import { runWithIdeAskBrowserToctouPin } from './pelago-direct-browser-policy'
import type { ControlledBrowserPinnedTargetExpectation } from './pelago-direct-browser-port'
import { isPelagoDirectCollabToolName } from './pelago-direct-collab-tool-defs'
import { needsLiveWebPolicyForDirectCall } from './pelago-direct-gh-read'
import { ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'
import { answerMissingToolCall, answerToolSearch } from './pelago-direct-missing-tools'
import {
  buildDirectJournalIdentity,
  parseDirectToolArgsJson,
  scrubAndBoundDirectInput
} from './pelago-direct-journal-input'
import { buildDirectJournalPayload, scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { pickDirectReadScope } from './pelago-direct-plain-read'
import { STEER_SKIPPED_TOOL_OUTPUT } from './pelago-direct-steering'
import { countingStepToolCall } from './pelago-direct-step-tool-record'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import { isPelagoDirectToolName } from './pelago-direct-tool-definitions'
import {
  dispatchDirectCollabToolCall,
  dispatchDirectMcpToolCall,
  dispatchDirectSandboxedToolCall,
  makeDirectToolResult
} from './pelago-direct-tool-dispatch-executors'
import {
  applyGrantedExternalAccess,
  resolveAuthorizedSharedDeliverableFlags, resolveOwnAgentReadCheck,
  type DirectToolDispatchContext, type DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'
import {
  capturePreExecutionAuditState,
  evaluateExecutionGovernanceGate
} from './pelago-direct-tool-exec-gate'
import { emitOversizedNoUndoNoticeIfNeeded } from './pelago-direct-tool-exec-audit-preview'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import {
  executeDirectAskUserQuestion,
  requestDirectToolApproval
} from './pelago-direct-tool-prompts'
import {
  runWithIdeAskVaultToctouPin,
  type PinnedVaultApprovalState
} from './pelago-direct-vault-precheck'
import { isPelagoDirectVaultProxyToolName } from '../pelago-tools'

import { dispatchDirectPtcBatchToolCall } from './ptc/pelago-direct-ptc-dispatch'
import { PTC_TOOL_NAME } from './ptc/pelago-direct-ptc-types'
import {
  clearDirectSessionFileWrites,
  hasDirectSessionFileWrites,
  markDirectSessionFileWritten
} from './pelago-direct-tool-registry'
export {
  clearDirectSessionFileWrites,
  hasDirectSessionFileWrites,
  markDirectSessionFileWritten
}
export type {
  DirectToolDispatchContext,
  DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'

/** Validates, authorizes, runs, and journals one Pelago Direct tool call. */
export function dispatchDirectToolCall(
  call: PendingDirectToolCall,
  ctx: DirectToolDispatchContext
): Promise<DirectToolDispatchOutcome> {
  return countingStepToolCall(call, ctx, () => runDirectToolCall(call, ctx))
}

async function runDirectToolCall(
  call: PendingDirectToolCall,
  ctx: DirectToolDispatchContext
): Promise<DirectToolDispatchOutcome> {
  const given = parseDirectToolArgsJson(call.argsJson)
  const parsed =
    given.ok && !ctx.mcpToolMeta?.has(call.name)
      ? { ...given, value: toolArgumentsAtCurrentPlaces(call.name, given.value) }
      : given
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
    webSearchResults?: readonly NativeChatWebSearchResult[],
    untrustedSourceLabel?: string
  ): void => {
    const output =
      rawOutput !== undefined ? buildDirectJournalPayload(rawOutput, ctx.secrets) : undefined
    const cleanUntrustedLabel = untrustedSourceLabel
      ? scrubDirectToolText(untrustedSourceLabel, ctx.secrets).replace(/[\r\n]+/g, ' ').trim().slice(0, 180)
      : undefined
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
        ...(webSearchResults?.length ? { webSearchResults: [...webSearchResults] } : {}),
        ...(cleanUntrustedLabel ? { untrustedSourceLabel: cleanUntrustedLabel } : {})
      },
      { turnScope: ctx.turnScope }
    )
    ctx.sink.publish()
  }

  if (!parsed.ok) {
    const errText = `Invalid tool arguments: ${parsed.error}`
    emitToolRow('failed', errText)
    return makeDirectToolResult(call, errText, true, ctx.secrets, undefined, ctx.maxToolResultBytes)
  }

  if (ctx.steering?.hasPending() && call.name !== ENABLE_TOOLS_TOOL_NAME) {
    emitToolRow('completed', STEER_SKIPPED_TOOL_OUTPUT)
    return makeDirectToolResult(call, STEER_SKIPPED_TOOL_OUTPUT, false, ctx.secrets, undefined, ctx.maxToolResultBytes)
  }

  if (call.name === ENABLE_TOOLS_TOOL_NAME) {
    if (ctx.readOnlyMode === 'reply-only') {
      emitToolRow('failed', REPLY_ONLY_REFUSAL)
      return makeDirectToolResult(call, REPLY_ONLY_REFUSAL, true, ctx.secrets, undefined, ctx.maxToolResultBytes)
    }
    const text = await answerToolSearch(ctx, parsed.value)
    emitToolRow('completed', text)
    return makeDirectToolResult(call, text, false, ctx.secrets, undefined, ctx.maxToolResultBytes)
  }

  const moved = call.name === 'run_shell' ? movedPlaceWords(parsed.value.command) : null
  if (moved) {
    emitToolRow('failed', moved)
    return makeDirectToolResult(call, moved, true, ctx.secrets, undefined, ctx.maxToolResultBytes)
  }

  const looked = await lookAtBackgroundCommand(ctx, call.name, parsed.value.command)
  if (looked) {
    emitToolRow(looked.isError ? 'failed' : 'completed', looked.text)
    return makeDirectToolResult(call, looked.text, looked.isError, ctx.secrets, undefined, ctx.maxToolResultBytes)
  }

  const missing = ctx.mcpToolMeta?.has(call.name) ? null : await answerMissingToolCall(ctx, call.name)
  if (missing) {
    emitToolRow('failed', missing)
    return makeDirectToolResult(call, missing, true, ctx.secrets, undefined, ctx.maxToolResultBytes)
  }

  const isBotSession = ctx.isBotHomeSession === true
  const needsLiveWebPolicy = needsLiveWebPolicyForDirectCall(call.name, parsed.value)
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
  const { isAuthorizedSharedDeliverableWrite, isAuthorizedSharedDeliverableMutation, isAuthorizedExternalWrite } =
    await resolveAuthorizedSharedDeliverableFlags(call.name, parsed.value, liveCtx)
  const liveGovernancePolicy = liveCtx.pelagoDirectCollab
    ? await liveCtx.pelagoDirectCollab.readGovernancePolicy().catch(() => 'approval' as const)
    : undefined

  const ordinaryWorkCache = new Map()
  const verdict = repeatVerdict(ctx.sessionId, call.name, parsed.value) ?? classifyDirectToolPolicy(call.name, parsed.value, {
    ...pickDirectReadScope(liveCtx),
    permissionMode: liveCtx.permissionMode,
    interactionMode: liveCtx.interactionMode,
    readOnlyMode: liveCtx.readOnlyMode,
    alwaysAllowed: liveCtx.alwaysAllowed,
    sessionId: liveCtx.sessionId, botId: liveCtx.botId, turnId: liveCtx.turnId, externalWriteScope: liveCtx.externalWriteScope, canReadOwnAgentSession: resolveOwnAgentReadCheck(liveCtx),
    governancePolicy: liveGovernancePolicy, ordinaryWorkCache,
    secrets: liveCtx.secrets,
    platform: liveCtx.platform,
    mcpToolMeta: liveCtx.mcpToolMeta,
    isBotSession,
    hasBoundPersona: liveCtx.hasBoundPersona === true,
    isStructuredWorkerSession: liveCtx.isStructuredWorkerSession === true,
    hasSessionFileWrites: hasDirectSessionFileWrites(liveCtx.sessionId),
    vaultProxyEnabled: liveCtx.vaultProxyEnabled,
    hasCollabServices: Boolean(liveCtx.pelagoDirectCollab),
    isAuthorizedSharedDeliverableWrite,
    isAuthorizedExternalWrite,
    webAccessPolicy: liveCtx.webAccessPolicy
  })
  if (verdict.decision === 'deny') {
    emitToolRow('failed', verdict.reason)
    return makeDirectToolResult(call, verdict.reason, true, liveCtx.secrets, undefined, liveCtx.maxToolResultBytes)
  }
  ctx.compactToolController?.autoActivateIfAuthorized(call.name)

  emitToolRow('running')
  try {
    const execGate = await evaluateExecutionGovernanceGate(
      call,
      parsed.value,
      liveCtx,
      isAuthorizedSharedDeliverableMutation,
      { directPolicyDecision: verdict.decision, ordinaryWorkCache }
    )
    if (execGate.kind === 'interrupted') {
      emitToolRow('failed', execGate.message, 'interrupted')
      return { kind: 'interrupted' }
    }
    if (execGate.kind === 'deny') {
      emitToolRow('failed', execGate.reason)
      return makeDirectToolResult(call, execGate.reason, true, ctx.secrets)
    }
    let pinnedVaultApproval: PinnedVaultApprovalState | null =
      execGate.kind === 'approved' ? (execGate.pinnedVaultApproval ?? null) : null
    let pinnedBrowserTarget: ControlledBrowserPinnedTargetExpectation | null =
      execGate.kind === 'approved' ? (execGate.pinnedBrowserTarget ?? null) : null
    const pinnedA2aAnchor: string | null =
      execGate.kind === 'approved' ? (execGate.pinnedA2aAnchor ?? null) : null
    if (execGate.kind === 'pass' && verdict.decision === 'ask') {
      const approval = isPelagoDirectVaultProxyToolName(call.name)
        ? await runWithIdeAskVaultToctouPin({
            args: parsed.value,
            ctx: { ...liveCtx, vaultSecrets: liveCtx.secrets },
            baseSecrets: liveCtx.secrets,
            requestApproval: () => requestDirectToolApproval(ctx, call.name, verdict)
          })
        : isPelagoControlledBrowserMutatingTool(call.name)
          ? await runWithIdeAskBrowserToctouPin({
              toolName: call.name,
              args: parsed.value,
              sessionId: liveCtx.sessionId,
              requestApproval: () => requestDirectToolApproval(ctx, call.name, verdict)
            })
          : await requestDirectToolApproval(ctx, call.name, verdict)
      if (approval.kind === 'interrupted') {
        emitToolRow('failed', approval.message, 'interrupted')
        return { kind: 'interrupted' }
      }
      if (approval.kind === 'denied') {
        emitToolRow('failed', approval.message)
        return makeDirectToolResult(call, approval.message, true, ctx.secrets)
      }
      pinnedVaultApproval =
        'pinned' in approval ? (approval.pinned as PinnedVaultApprovalState) : null
      pinnedBrowserTarget =
        'pinnedBrowser' in approval
          ? (approval.pinnedBrowser as ControlledBrowserPinnedTargetExpectation)
          : null
    }

    if (call.name === 'ask_user_question') {
      const questionResult = await executeDirectAskUserQuestion(ctx, parsed.value)
      if (questionResult.kind === 'interrupted') {
        emitToolRow('failed', questionResult.message, 'interrupted')
        return { kind: 'interrupted' }
      }
      if (questionResult.kind === 'error') {
        emitToolRow('failed', questionResult.message)
        return makeDirectToolResult(call, questionResult.message, true, ctx.secrets)
      }
      emitToolRow('completed', questionResult.text)
      return makeDirectToolResult(call, questionResult.text, false, ctx.secrets)
    }

    const execCtx = execGate.kind === 'approved' ? applyGrantedExternalAccess(liveCtx, execGate) : liveCtx
    const preAudit =
      execGate.kind === 'approved' && execGate.preCapturedFileTarget
        ? {
            approvedProposalId: execGate.approvedProposalId,
            standingPermission: execGate.standingPermission,
            ownerSaidSo: execGate.ownerSaidSo,
            fileTarget: execGate.preCapturedFileTarget
          }
        : await capturePreExecutionAuditState(call, parsed.value, execCtx, isAuthorizedSharedDeliverableMutation, execGate.kind === 'approved' ? execGate : undefined)
    emitOversizedNoUndoNoticeIfNeeded(execGate.kind, preAudit.fileTarget?.before?.snapshotOmittedReason, ctx.emitApprovalWaitNotice)

    const mcpMeta = ctx.mcpToolMeta?.get(call.name)
    if (mcpMeta) {
      return await dispatchDirectMcpToolCall({ call, parsedArgs: parsed.value, ctx, mcpMeta, preAudit, emitToolRow })
    }
    if (isPelagoDirectCollabToolName(call.name)) {
      return await dispatchDirectCollabToolCall({
        call, toolName: call.name, parsedArgs: parsed.value, ctx, liveCtx, pinnedA2aAnchor, preAudit, emitToolRow
      })
    }
    if (call.name === PTC_TOOL_NAME) {
      return await dispatchDirectPtcBatchToolCall({ call, parsedArgs: parsed.value, liveCtx, emitToolRow, dispatchSubCall: dispatchDirectToolCall })
    }
    if (!isPelagoDirectToolName(call.name) || call.name === 'ask_user_question' || call.name === PTC_TOOL_NAME) {
      const unknownMsg = `Unknown tool "${call.name}".`
      emitToolRow('failed', unknownMsg)
      return makeDirectToolResult(call, unknownMsg, true, ctx.secrets)
    }
    return await dispatchDirectSandboxedToolCall({
      call, toolName: call.name, parsedArgs: parsed.value, liveCtx: execCtx,
      needsLiveWebPolicy, governancePolicy: execGate.governancePolicy,
      pinnedVaultApproval, pinnedBrowserTarget, scriptPins: execGate.scriptPins, preAudit, emitToolRow
    })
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
      : makeDirectToolResult(call, errMsg, true, ctx.secrets)
  }
}
