// Multi-iteration streaming IR agent loop for Pelago Direct (`streamIr` + live text + sandboxed tools).
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type { BotAgent } from '../../shared/bot-types'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ModelFabricInProcessStreamResult } from '../model-fabric/model-fabric-inprocess-dispatch'
import type {
  ModelFabricIrMessage,
  ModelFabricIrPart,
  ModelFabricIrRequest,
  ModelFabricIrUsage
} from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { rememberSessionExecutedModel } from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { addDirectIrUsage } from './pelago-direct-journal-input'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import {
  streamDirectIteration,
  type DirectStreamIterationResult,
  type PelagoDirectEventSink
} from './pelago-direct-stream-iteration'
import { dispatchDirectToolCall } from './pelago-direct-tool-dispatch'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type {
  PelagoDirectInteractionMode,
  PelagoDirectPermissionMode
} from './pelago-direct-tool-definitions'
import { toolsForDirectMode } from './pelago-direct-tool-policy'

export const PELAGO_DIRECT_MAX_ITERATIONS = 32

export type PelagoDirectTurnParams = {
  sessionId: string
  agent: BotAgent
  botId?: string
  worktreeId?: string | null
  fence?: number
  spawnToken?: string
  launchDirectory: string
  turnScope: AgentJournalTurnScope
  selection: ModelFabricSelectionRef
  explicitSelection?: boolean
  systemPrompts: readonly string[]
  history: readonly ModelFabricIrMessage[]
  userParts: readonly ModelFabricIrPart[]
  permissionMode: PelagoDirectPermissionMode
  getPermissionMode?: () => PelagoDirectPermissionMode
  interactionMode: PelagoDirectInteractionMode
  readOnlyMode: ReadOnlySessionMode | null
  alwaysAllowed: Set<string>
  prompts: PelagoDirectPromptRegistry
  sink: PelagoDirectEventSink
  modelFabricService: Pick<ModelFabricRuntimeService, 'streamIr'> &
    Partial<Pick<ModelFabricRuntimeService, 'completeIrText' | 'store'>>
  signal: AbortSignal
  maxIterations?: number
  vaultSecrets?: readonly string[]
  allowedTiers?: readonly PelagoRoutableTier[]
  baseEnv?: Readonly<Record<string, string | undefined>>
  checkBudgetHardLocked?: () => Promise<string | null> | string | null
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  mcpTools?: readonly PelagoDirectMcpToolMeta[]
  callMcpTool?: (
    qualifiedName: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ) => Promise<{ text: string; isError: boolean }>
}

export type PelagoDirectTurnResult = {
  outcome: 'completed' | 'interrupted' | 'failed'
  iterations: number
  executedModel?: string
  usage: ModelFabricIrUsage
  errorMessage?: string
}

function collectHistoryCallIds(history: readonly ModelFabricIrMessage[]): Set<string> {
  const seen = new Set<string>()
  for (const msg of history) {
    for (const part of msg.parts) {
      if (part.kind === 'tool_call' && part.id) {
        seen.add(part.id)
      }
    }
  }
  return seen
}

/** Runs one complete Pelago Direct user turn (up to `maxIterations` streaming tool cycles). */
export async function runPelagoDirectTurnLoop(
  params: PelagoDirectTurnParams
): Promise<PelagoDirectTurnResult> {
  const rawMax = params.maxIterations
  const maxIterations =
    rawMax !== undefined && Number.isFinite(rawMax)
      ? Math.max(1, Math.floor(rawMax))
      : PELAGO_DIRECT_MAX_ITERATIONS
  const secrets = params.vaultSecrets ?? []
  const mcpTools = params.mcpTools ?? []
  const mcpToolMeta =
    mcpTools.length > 0 ? new Map(mcpTools.map((meta) => [meta.qualifiedName, meta])) : undefined
  const tools = toolsForDirectMode(params.readOnlyMode, params.interactionMode, mcpTools)
  const messages: ModelFabricIrMessage[] = [
    ...params.history.map((m) => ({ role: m.role, parts: [...m.parts] })),
    { role: 'user', parts: [...params.userParts] }
  ]
  const seenCallIds = collectHistoryCallIds(params.history)
  const totalUsage: ModelFabricIrUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0
  }
  let executedModel: string | undefined
  const interrupted = (iterations: number): PelagoDirectTurnResult => ({
    outcome: 'interrupted',
    iterations,
    executedModel,
    usage: totalUsage
  })
  const failed = (iterations: number, errorMessage: string): PelagoDirectTurnResult => ({
    outcome: 'failed',
    iterations,
    executedModel,
    usage: totalUsage,
    errorMessage
  })

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    if (params.signal.aborted) {
      return interrupted(iteration - 1)
    }
    let lockReason: string | null = null
    try {
      lockReason = (await params.checkBudgetHardLocked?.()) ?? null
    } catch (error) {
      if (params.signal.aborted) {
        return interrupted(iteration - 1)
      }
      return failed(
        iteration - 1,
        scrubDirectToolText(
          error instanceof Error ? error.message : 'Budget check failed.',
          secrets
        )
      )
    }
    if (params.signal.aborted) {
      return interrupted(iteration - 1)
    }
    if (lockReason) {
      return failed(iteration - 1, lockReason)
    }
    const ir: ModelFabricIrRequest = {
      model: params.selection.modelId,
      system: [...params.systemPrompts],
      messages: messages.map((m) => ({ role: m.role, parts: [...m.parts] })),
      tools: [...tools],
      stream: true
    }
    let stream: ModelFabricInProcessStreamResult
    try {
      stream = await params.modelFabricService.streamIr(
        {
          sessionId: params.sessionId,
          agent: params.agent,
          selection: params.selection,
          ...(params.botId ? { botId: params.botId } : {}),
          ...(params.explicitSelection !== undefined ? { explicit: params.explicitSelection } : {}),
          ...(params.fence !== undefined ? { fence: params.fence } : {}),
          routingSource: 'pelago-direct',
          signal: params.signal
        },
        ir
      )
    } catch (error) {
      if (params.signal.aborted) {
        return interrupted(iteration)
      }
      return failed(
        iteration,
        scrubDirectToolText(
          error instanceof Error ? error.message : 'Model Fabric stream failed.',
          secrets
        )
      )
    }

    executedModel = `${stream.providerId}/${stream.modelId}`
    let iterOut: DirectStreamIterationResult
    try {
      iterOut = await streamDirectIteration({
        agent: params.agent,
        sessionId: params.sessionId,
        turnScope: params.turnScope,
        sink: params.sink,
        signal: params.signal,
        stream,
        iteration,
        seenCallIds
      })
    } catch (error) {
      addDirectIrUsage(totalUsage, stream.getUsage())
      if (params.signal.aborted) {
        return interrupted(iteration)
      }
      return failed(
        iteration,
        scrubDirectToolText(
          error instanceof Error ? error.message : 'Upstream stream interrupted.',
          secrets
        )
      )
    }
    addDirectIrUsage(totalUsage, stream.getUsage())
    if (params.signal.aborted) {
      return interrupted(iteration)
    }
    if (iterOut.streamError) {
      return failed(iteration, scrubDirectToolText(iterOut.streamError, secrets))
    }
    if (iterOut.stopReason === 'incomplete' || iterOut.stopReason === 'content_filter') {
      return failed(
        iteration,
        iterOut.stopReason === 'content_filter'
          ? 'Upstream response stopped by content filter.'
          : 'Upstream stream ended prematurely (incomplete response).'
      )
    }
    if (params.fence !== undefined) {
      rememberSessionExecutedModel(params.sessionId, params.fence, iterOut.modelLabel)
    }
    if (iterOut.toolCalls.length === 0) {
      return { outcome: 'completed', iterations: iteration, executedModel, usage: totalUsage }
    }

    const assistantParts: ModelFabricIrPart[] = [
      ...iterOut.thinkingParts,
      ...iterOut.textParts,
      ...iterOut.toolCalls.map((call): ModelFabricIrPart => ({
        kind: 'tool_call',
        id: call.callId,
        name: call.name,
        argsJson: call.argsJson,
        callKind: 'function',
        ...(call.thoughtSignature ? { thoughtSignature: call.thoughtSignature } : {})
      }))
    ]
    messages.push({ role: 'assistant', parts: assistantParts })

    const resultParts: ModelFabricIrPart[] = []
    for (const call of iterOut.toolCalls) {
      if (params.signal.aborted) {
        return interrupted(iteration)
      }
      const dispatched = await dispatchDirectToolCall(call, {
        sessionId: params.sessionId,
        agent: params.agent,
        botId: params.botId,
        worktreeId: params.worktreeId,
        spawnToken: params.spawnToken,
        launchDirectory: params.launchDirectory,
        turnScope: params.turnScope,
        permissionMode: params.getPermissionMode
          ? params.getPermissionMode()
          : params.permissionMode,
        interactionMode: params.interactionMode,
        readOnlyMode: params.readOnlyMode,
        alwaysAllowed: params.alwaysAllowed,
        prompts: params.prompts,
        sink: params.sink,
        signal: params.signal,
        secrets,
        allowedTiers: params.allowedTiers,
        baseEnv: params.baseEnv,
        modelFabricService:
          params.modelFabricService.completeIrText && params.modelFabricService.store
            ? {
                streamIr: params.modelFabricService.streamIr,
                completeIrText: params.modelFabricService.completeIrText,
                store: params.modelFabricService.store
              }
            : undefined,
        checkBudgetHardLocked: params.checkBudgetHardLocked,
        saveVerifiedArtifact: params.saveVerifiedArtifact,
        mcpToolMeta,
        callMcpTool: params.callMcpTool
      })
      if (dispatched.kind === 'interrupted') {
        return interrupted(iteration)
      }
      resultParts.push(dispatched.part)
    }
    messages.push({ role: 'user', parts: resultParts })
  }

  const limitMsg = `Reached maximum tool loop iterations (${maxIterations}).`
  return {
    outcome: 'failed',
    iterations: maxIterations,
    executedModel,
    usage: totalUsage,
    errorMessage: limitMsg
  }
}
