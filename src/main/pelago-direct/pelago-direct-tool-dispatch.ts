// Per-call policy gate, CAS approval/question prompts, journal revision, and diff emission.
import { randomUUID } from 'node:crypto'
import type { AgentJournalToolCallItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { untrustedContent } from '../../shared/quoted-text-fence'
import {
  buildDirectJournalIdentity,
  parseDirectToolArgsJson,
  scrubAndBoundDirectInput
} from './pelago-direct-journal-input'
import {
  buildDirectJournalPayload,
  buildDirectLlmToolText,
  scrubDirectToolText
} from './pelago-direct-output-sanitizer'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import { isPelagoDirectToolName } from './pelago-direct-tool-definitions'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import { isPelagoDirectCollabToolName } from './pelago-direct-collab-tool-defs'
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
  const { isAuthorizedSharedDeliverableWrite, isAuthorizedSharedDeliverableMutation } =
    await resolveAuthorizedSharedDeliverableFlags(call.name, parsed.value, ctx)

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
