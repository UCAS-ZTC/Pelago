// Per-call policy gate, CAS approval/question prompts, journal revision, and diff emission.
import { randomUUID } from 'node:crypto'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type {
  AgentJournalItemBody,
  AgentJournalToolCallItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import type { BotAgent } from '../../shared/bot-types'
import { untrustedContent } from '../../shared/quoted-text-fence'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import {
  buildDirectJournalIdentity,
  formatDirectQuestionAnswersText,
  normalizeDirectQuestionOptions,
  parseDirectToolArgsJson,
  scrubAndBoundDirectInput
} from './pelago-direct-journal-input'
import {
  buildDirectJournalPayload,
  buildDirectLlmToolText,
  scrubDirectToolText
} from './pelago-direct-output-sanitizer'
import {
  buildDirectApprovalItem,
  buildDirectQuestionItem,
  type PelagoDirectPromptRegistry
} from './pelago-direct-prompt-registry'
import type { PelagoDirectEventSink, PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { DirectReadSandboxOptions } from './pelago-direct-path-sandbox'
import {
  isPelagoDirectToolName,
  type PelagoDirectInteractionMode,
  type PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'

export type DirectToolDispatchContext = DirectReadSandboxOptions & {
  sessionId: string
  agent: BotAgent
  botId?: string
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

function admitPromptCard(
  ctx: DirectToolDispatchContext,
  requestId: string,
  body: AgentJournalItemBody
): boolean {
  const identity = buildDirectJournalIdentity(ctx.agent, ctx.sessionId, requestId)
  // Bind synchronously before append so readers reacting to the SQLite listener never race `onCommit`.
  ctx.prompts.bindItem(requestId, agentJournalItemKey(identity))
  const onCommit = (item: { itemId: string }): void => ctx.prompts.bindItem(requestId, item.itemId)
  if (ctx.sink.tryAppendItem) {
    const admission = ctx.sink.tryAppendItem(identity, body, { turnScope: ctx.turnScope }, onCommit)
    if (!admission.accepted) {
      ctx.prompts.cancelRequest(requestId)
      return false
    }
  } else {
    ctx.sink.appendItem(identity, body, { turnScope: ctx.turnScope }, onCommit)
  }
  ctx.sink.publish()
  return true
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

  const verdict = classifyDirectToolPolicy(call.name, parsed.value, {
    permissionMode: ctx.permissionMode,
    interactionMode: ctx.interactionMode,
    readOnlyMode: ctx.readOnlyMode,
    alwaysAllowed: ctx.alwaysAllowed,
    mcpToolMeta: ctx.mcpToolMeta
  })
  if (verdict.decision === 'deny') {
    emitToolRow('failed', verdict.reason)
    return makeToolResult(call, verdict.reason, true, ctx.secrets)
  }

  emitToolRow('running')
  try {
    if (verdict.decision === 'ask') {
      const scrubbedDetail = scrubDirectToolText(verdict.detail, ctx.secrets)
      const detail =
        scrubbedDetail.length > 280
          ? `${scrubbedDetail.slice(0, 280)}… (truncated, ${Buffer.byteLength(scrubbedDetail, 'utf8')} bytes)`
          : scrubbedDetail
      const waiter = ctx.prompts.createApproval(ctx.signal)
      const admitted = admitPromptCard(
        ctx,
        waiter.requestId,
        buildDirectApprovalItem({
          toolName: call.name,
          title: scrubDirectToolText(verdict.title, ctx.secrets),
          detail,
          ...(verdict.blockedPath
            ? { blockedPath: scrubDirectToolText(verdict.blockedPath, ctx.secrets) }
            : {})
        })
      )
      if (!admitted) {
        const msg = 'Unable to present approval prompt (session output closed).'
        emitToolRow('failed', msg)
        return makeToolResult(call, msg, true, ctx.secrets)
      }
      const outcome = await waiter.promise
      if (outcome.kind === 'cancelled' || ctx.signal.aborted) {
        emitToolRow('failed', 'Cancelled before approval.', 'interrupted')
        return { kind: 'interrupted' }
      }
      if (outcome.kind === 'reject') {
        const denied = 'User denied permission for this tool call.'
        emitToolRow('failed', denied)
        return makeToolResult(call, denied, true, ctx.secrets)
      }
      if (outcome.kind === 'allow_always') {
        ctx.alwaysAllowed.add(verdict.approvalKey)
      }
    }

    if (call.name === 'ask_user_question') {
      const questionText =
        typeof parsed.value.question === 'string' ? parsed.value.question.trim() : ''
      if (!questionText) {
        const msg = 'ask_user_question requires a non-empty "question" string.'
        emitToolRow('failed', msg)
        return makeToolResult(call, msg, true, ctx.secrets)
      }
      const rawHeader = typeof parsed.value.header === 'string' ? parsed.value.header : undefined
      const built = buildDirectQuestionItem({
        question: scrubDirectToolText(questionText, ctx.secrets),
        header: rawHeader ? scrubDirectToolText(rawHeader, ctx.secrets) : undefined,
        options: normalizeDirectQuestionOptions(parsed.value.options, ctx.secrets),
        multiSelect: parsed.value.multi_select === true,
        allowFreeText: parsed.value.allow_free_text !== false
      })
      const waiter = ctx.prompts.createQuestion(ctx.signal, {
        allowFreeText: built.allowFreeText,
        optionLabels: built.optionLabels
      })
      if (!admitPromptCard(ctx, waiter.requestId, built.body)) {
        const msg = 'Unable to present question prompt (session output closed).'
        emitToolRow('failed', msg)
        return makeToolResult(call, msg, true, ctx.secrets)
      }
      const qOutcome = await waiter.promise
      if (qOutcome.kind === 'cancelled' || ctx.signal.aborted) {
        emitToolRow('failed', 'Question cancelled.', 'interrupted')
        return { kind: 'interrupted' }
      }
      const answerText = formatDirectQuestionAnswersText(
        qOutcome.answers,
        qOutcome.selectedOptionId,
        qOutcome.optionLabels
      )
      emitToolRow('completed', answerText)
      return makeToolResult(call, answerText, false, ctx.secrets)
    }

    const mcpMeta = ctx.mcpToolMeta?.get(call.name)
    if (mcpMeta) {
      if (!ctx.callMcpTool) {
        const msg = `Host MCP bridge unavailable for tool "${call.name}".`
        emitToolRow('failed', msg)
        return makeToolResult(call, msg, true, ctx.secrets)
      }
      const mcpOut = await ctx.callMcpTool(call.name, parsed.value, ctx.signal)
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

    if (!isPelagoDirectToolName(call.name) || call.name === 'ask_user_question') {
      const unknownMsg = `Unknown tool "${call.name}".`
      emitToolRow('failed', unknownMsg)
      return makeToolResult(call, unknownMsg, true, ctx.secrets)
    }

    const executed = await executeDirectSandboxedTool(call.name, parsed.value, {
      ...ctx,
      vaultSecrets: ctx.secrets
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
