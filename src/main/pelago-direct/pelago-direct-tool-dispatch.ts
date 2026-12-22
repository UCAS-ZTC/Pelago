// Per-call policy gate, CAS approval/question prompts, journal revision, and diff emission.
import { randomUUID } from 'node:crypto'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type { AgentJournalToolCallItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { BotAgent } from '../../shared/bot-types'
import { untrustedContent } from '../../shared/quoted-text-fence'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { RegisteredReadableWorkspace } from '../bots/pelago-registered-workspaces'
import type { ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import {
  buildDirectJournalIdentity,
  parseDirectToolArgsJson,
  scrubAndBoundDirectInput
} from './pelago-direct-journal-input'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import {
  buildDirectJournalPayload,
  buildDirectLlmToolText,
  scrubDirectToolText
} from './pelago-direct-output-sanitizer'
import type {
  DirectReadSandboxOptions,
  DirectWriteSandboxOptions
} from './pelago-direct-path-sandbox'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type { PelagoDirectEventSink, PendingDirectToolCall } from './pelago-direct-stream-iteration'
import {
  isPelagoDirectToolName,
  type PelagoDirectInteractionMode,
  type PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import { isPelagoDirectCollabToolName } from './pelago-direct-collab-tool-defs'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import {
  resolveAllowedExternalDeletePath,
  resolveAllowedExternalWritePath
} from './pelago-direct-writable-allowlist'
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

export type DirectToolDispatchContext = DirectReadSandboxOptions &
  DirectWriteSandboxOptions & {
  sessionId: string
  agent: BotAgent
  botId?: string
  initialBotId?: string | null
  isBotHomeSession?: boolean
  isStructuredWorkerSession?: boolean
  actsForOwner?: boolean
  pelagoDirectCollab?: PelagoDirectCollabServices
  worktreeId?: string | null
  spawnToken?: string
  botToolsToken?: string
  getBotToolsToken?: () => string | undefined
  launchDirectory: string
  turnScope: AgentJournalTurnScope
  permissionMode: PelagoDirectPermissionMode
  interactionMode: PelagoDirectInteractionMode
  readOnlyMode: ReadOnlySessionMode | null
  alwaysAllowed: Set<string>
  prompts: PelagoDirectPromptRegistry
  sink: PelagoDirectEventSink
  signal: AbortSignal
  secrets: readonly string[]
  allowedTiers?: readonly PelagoRoutableTier[]
  readonlyAllowedWorkspaces?: readonly RegisteredReadableWorkspace[]
  baseEnv?: Readonly<Record<string, string | undefined>>
  modelFabricService?: Pick<ModelFabricRuntimeService, 'streamIr' | 'completeIrText' | 'store'>
  checkBudgetHardLocked?: () => Promise<string | null> | string | null
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  mcpToolMeta?: ReadonlyMap<string, PelagoDirectMcpToolMeta>
  callMcpTool?: (
    qualifiedName: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ) => Promise<{ text: string; isError: boolean }>
}

export type DirectToolDispatchOutcome =
  | { kind: 'result'; part: ModelFabricIrPart }
  | { kind: 'interrupted' }

function makeToolResult(
  call: PendingDirectToolCall,
  text: string,
  isError: boolean,
  secrets: readonly string[]
): DirectToolDispatchOutcome {
  return {
    kind: 'result',
    part: {
      kind: 'tool_result',
      callId: call.callId,
      name: call.name,
      callKind: 'function',
      text: buildDirectLlmToolText(text, secrets),
      isError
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
    endedAs?: AgentJournalToolCallItem['endedAs']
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
        ...(output ? { output } : {})
      },
      { turnScope: ctx.turnScope }
    )
    ctx.sink.publish()
  }

  if (!parsed.ok) {
    const errText = `Invalid tool arguments: ${parsed.error}`
    emitToolRow('failed', errText)
    return makeToolResult(call, errText, true, ctx.secrets)
  }

  const isBotSession = ctx.isBotHomeSession === true
  let isAuthorizedSharedDeliverableWrite = false
  let isAuthorizedSharedDeliverableMutation = false
  if (
    (call.name === 'write_file' || call.name === 'edit_file' || call.name === 'delete_file') &&
    isBotSession &&
    ctx.actsForOwner === true &&
    ctx.writableAllowedDirs &&
    ctx.writableAllowedDirs.length > 0 &&
    typeof parsed.value.path === 'string' &&
    parsed.value.path.trim().length > 0
  ) {
    const resolvedShared =
      call.name === 'delete_file'
        ? await resolveAllowedExternalDeletePath(parsed.value.path.trim(), {
            writableAllowedDirs: ctx.writableAllowedDirs
          }).catch(() => null)
        : await resolveAllowedExternalWritePath(parsed.value.path.trim(), {
            writableAllowedDirs: ctx.writableAllowedDirs
          }).catch(() => null)
    isAuthorizedSharedDeliverableMutation = resolvedShared !== null
    isAuthorizedSharedDeliverableWrite =
      call.name !== 'delete_file' && isAuthorizedSharedDeliverableMutation
  }

  const verdict = classifyDirectToolPolicy(call.name, parsed.value, {
    permissionMode: ctx.permissionMode,
    interactionMode: ctx.interactionMode,
    readOnlyMode: ctx.readOnlyMode,
    alwaysAllowed: ctx.alwaysAllowed,
    mcpToolMeta: ctx.mcpToolMeta,
    isBotSession,
    isStructuredWorkerSession: ctx.isStructuredWorkerSession === true,
    actsForOwner: ctx.actsForOwner,
    hasCollabServices: Boolean(ctx.pelagoDirectCollab),
    isAuthorizedSharedDeliverableWrite
  })
  if (verdict.decision === 'deny') {
    emitToolRow('failed', verdict.reason)
    return makeToolResult(call, verdict.reason, true, ctx.secrets)
  }

  emitToolRow('running')
  try {
    const execGate = await evaluateExecutionGovernanceGate(
      call,
      parsed.value,
      ctx,
      isAuthorizedSharedDeliverableMutation
    )
    if (execGate.kind === 'interrupted') {
      emitToolRow('failed', execGate.message, 'interrupted')
      return { kind: 'interrupted' }
    }
    if (execGate.kind === 'deny') {
      emitToolRow('failed', execGate.reason)
      return makeToolResult(call, execGate.reason, true, ctx.secrets)
    }
    const approvedProposalId =
      execGate.kind === 'approved' ? execGate.approvedProposalId : undefined
    if (execGate.kind === 'pass' && verdict.decision === 'ask') {
      const approval = await requestDirectToolApproval(ctx, call.name, verdict)
      if (approval.kind === 'interrupted') {
        emitToolRow('failed', approval.message, 'interrupted')
        return { kind: 'interrupted' }
      }
      if (approval.kind === 'denied') {
        emitToolRow('failed', approval.message)
        return makeToolResult(call, approval.message, true, ctx.secrets)
      }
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
      return makeToolResult(call, fenced, mcpOut.isError, ctx.secrets)
    }

    if (isPelagoDirectCollabToolName(call.name)) {
      const collabOut = await executeDirectCollabTool(call.name, parsed.value, {
        sessionId: ctx.sessionId,
        initialBotId: ctx.initialBotId ?? null,
        services: ctx.pelagoDirectCollab,
        secrets: ctx.secrets
      })
      if (ctx.signal.aborted) {
        emitToolRow('failed', collabOut.text || 'Collaboration tool call interrupted.', 'interrupted')
        return { kind: 'interrupted' }
      }
      emitToolRow(collabOut.isError ? 'failed' : 'completed', collabOut.text)
      return makeToolResult(call, collabOut.text, collabOut.isError, ctx.secrets)
    }

    if (!isPelagoDirectToolName(call.name) || call.name === 'ask_user_question') {
      const unknownMsg = `Unknown tool "${call.name}".`
      emitToolRow('failed', unknownMsg)
      return makeToolResult(call, unknownMsg, true, ctx.secrets)
    }

    const executed = await executeDirectSandboxedTool(call.name, parsed.value, {
      ...ctx,
      vaultSecrets: ctx.secrets
    })
    await recordPostExecutionAudit(call, parsed.value, ctx, preAudit, {
      isError: executed.isError,
      interrupted: ctx.signal.aborted,
      diffPatch: executed.diff?.patch
    })
    if (ctx.signal.aborted) {
      emitToolRow('failed', executed.text || 'Tool call interrupted.', 'interrupted')
      return { kind: 'interrupted' }
    }
    emitToolRow(executed.isError ? 'failed' : 'completed', executed.text)
    if (executed.diff) {
      const safeDiffPath = scrubDirectToolText(executed.diff.path, ctx.secrets)
      ctx.sink.appendItem(
        buildDirectJournalIdentity(ctx.agent, ctx.sessionId, `pd-diff:${randomUUID()}`),
        {
          kind: 'diff',
          path: safeDiffPath,
          paths: [safeDiffPath],
          patch: buildDirectJournalPayload(executed.diff.patch, ctx.secrets)
        },
        { turnScope: ctx.turnScope }
      )
      ctx.sink.publish()
    }
    return makeToolResult(call, executed.text, executed.isError, ctx.secrets)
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
