// In-process zero-CLI Model Fabric text generation for commit messages, PRs, branches, Jira & dictation.
import { randomUUID } from 'node:crypto'
import { stripPrefilledReasoningPreamble } from '../../../shared/source-control/ai/generation/commit-message-agent-output'
import type { ResolvedSourceControlAiGenerationParams } from '../../../shared/source-control/ai/source-control-ai-operation-resolution'
import { parseReasoningEffort } from '../../model-fabric/model-fabric-ir-normalization'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import { resolvePelagoDirectSelection } from '../../pelago-direct/pelago-direct-model-catalog'
import { cleanAgentAnswer, emptyResultFailure } from '../failures/source-control-agent-failure'
import type {
  CommitMessageGenerationTarget,
  InternalTextGenerationResult,
  TextGenerationOperation
} from '../source-control-text-generation-types'
import {
  CANCELED_GENERATION_RESULT,
  clearLocalGenerationCancelToken,
  localGenerationLaneKey,
  setLocalGenerationCancelToken
} from './source-control-generation-lanes'
import { SOURCE_CONTROL_GENERATION_TIMEOUT_MS } from './source-control-generation-limits'

const LABEL = 'Pelago Direct'

function maxTokensForOperation(operation: TextGenerationOperation): number {
  switch (operation) {
    case 'pull-request-fields':
      return 2048
    case 'jira-issue-summary':
    case 'dictation-cleanup':
    case 'bot-suggestions':
      return 1024
    case 'commit-message':
      return 512
    case 'branch-name':
    case 'conversation-name':
      return 128
  }
}

/** Runs one non-interactive text generation task directly over Model Fabric without spawning any CLI. */
export async function runPelagoDirectTextGeneration(input: {
  params: ResolvedSourceControlAiGenerationParams
  prompt: string
  target: CommitMessageGenerationTarget
  operation: TextGenerationOperation
  shouldExecute?: () => boolean
}): Promise<InternalTextGenerationResult> {
  if (input.shouldExecute && !input.shouldExecute()) {
    return CANCELED_GENERATION_RESULT
  }
  const explicitModel =
    input.params.model && input.params.model !== 'default' ? input.params.model : undefined
  const resolved =
    (explicitModel
      ? await resolvePelagoDirectSelection({ turnModelOption: explicitModel })
      : null) ?? (await resolvePelagoDirectSelection({}))
  if (!resolved) {
    return {
      success: false,
      error:
        'No active Model Routing Center provider is configured for Pelago Direct. Configure a provider in Model Routing Center settings.'
    }
  }
  if (input.shouldExecute && !input.shouldExecute()) {
    return CANCELED_GENERATION_RESULT
  }

  const controller = new AbortController()
  let canceled = false
  let timedOut = false
  const laneKey =
    input.target.kind === 'local'
      ? localGenerationLaneKey(input.operation, input.target.cwd, input.target.laneId)
      : null
  const onCancel = (): void => {
    canceled = true
    controller.abort(new Error('Generation canceled.'))
  }
  if (laneKey) {
    setLocalGenerationCancelToken(laneKey, onCancel)
  }
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error(`${LABEL} timed out.`))
  }, SOURCE_CONTROL_GENERATION_TIMEOUT_MS)
  timer.unref?.()

  try {
    const reasoningEffort = parseReasoningEffort(input.params.thinkingLevel)
    const res = await getHostModelFabricService().completeIrText(
      {
        sessionId: `pd-textgen:${input.operation}:${randomUUID()}`,
        agent: 'pelago-direct',
        selection: resolved.selection,
        routingSource: `pelago-direct-${input.operation}`,
        signal: controller.signal
      },
      {
        model: resolved.selection.modelId,
        system: [],
        messages: [{ role: 'user', parts: [{ kind: 'text', text: input.prompt }] }],
        tools: [],
        maxTokens: maxTokensForOperation(input.operation),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        stream: false
      }
    )
    if (canceled || (input.shouldExecute && !input.shouldExecute())) {
      return CANCELED_GENERATION_RESULT
    }
    const rawText = res.text ?? ''
    const cleaned =
      input.operation === 'pull-request-fields' ||
      input.operation === 'jira-issue-summary' ||
      input.operation === 'bot-suggestions'
        ? cleanAgentAnswer(rawText, input.operation)
        : cleanAgentAnswer(stripPrefilledReasoningPreamble(rawText), input.operation)
    if (!cleaned) {
      return { success: false, ...emptyResultFailure(input.operation, LABEL) }
    }
    return { success: true, rawOutput: cleaned, agentLabel: LABEL }
  } catch (error) {
    if (canceled) {
      return CANCELED_GENERATION_RESULT
    }
    if (timedOut) {
      return {
        success: false,
        error: `${LABEL} timed out after ${Math.round(SOURCE_CONTROL_GENERATION_TIMEOUT_MS / 1000)}s.`
      }
    }
    const message = error instanceof Error ? error.message : String(error)
    return { success: false, error: `${LABEL} failed: ${message}` }
  } finally {
    clearTimeout(timer)
    if (laneKey) {
      clearLocalGenerationCancelToken(laneKey, onCancel)
    }
  }
}
