// Model-level reasoning/thinking capability checks to prevent HTTP 400 when switching or failing over to non-reasoning models.
import type { ModelFabricIrRequest } from './model-fabric-ir-types'

const CLAUDE_THINKING_MODEL_RE = /claude-(?:opus-4|sonnet-4|haiku-4[.-]5|3[.-]7)/i
const GENERAL_REASONING_MODEL_RE =
  /(?:^|[/:_-])(?:o1|o3|o4|gpt-5|gemini-(?:2\.5|3)|deepseek-r1|deepseek-reasoner|qwq|glm-4[.-]5|minimax-m1|reasoner|thinking)(?:$|[.:_-])/i
const QWEN3_THINKING_RE = /(?:^|[/:_-])qwen3(?:$|[.:_-])/i
const NON_REASONING_VARIANT_RE = /(?:^|[/:_-])(?:instruct|chat|non-?thinking)(?:$|[.:_-])/i

/** True when `modelId` is known to accept reasoning-effort / thinking-budget parameters upstream. */
export function isReasoningEffortCapableModel(modelId: string): boolean {
  const trimmed = modelId.trim()
  if (!trimmed) {
    return false
  }
  if (CLAUDE_THINKING_MODEL_RE.test(trimmed)) {
    return true
  }
  if (GENERAL_REASONING_MODEL_RE.test(trimmed)) {
    return true
  }
  if (QWEN3_THINKING_RE.test(trimmed) && !NON_REASONING_VARIANT_RE.test(trimmed)) {
    return true
  }
  return false
}

/** Strips `reasoningEffort` and `thinkingBudgetTokens` when targeting a non-reasoning model. */
export function stripUnsupportedReasoningFromIr(
  ir: ModelFabricIrRequest,
  targetModel: string
): ModelFabricIrRequest {
  if (ir.reasoningEffort === undefined && ir.thinkingBudgetTokens === undefined) {
    return ir
  }
  const effectiveModel = targetModel.trim() || ir.model.trim()
  if (isReasoningEffortCapableModel(effectiveModel)) {
    return ir
  }
  const { reasoningEffort: _effort, thinkingBudgetTokens: _budget, ...rest } = ir
  return rest
}
