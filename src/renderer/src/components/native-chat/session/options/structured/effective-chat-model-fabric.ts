// The key and model of the Model Routing Center a chat runs on: its own choice, or the one its employee has.
import type { Bot } from '../../../../../../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../../../../../../shared/model-fabric/model-fabric-identifiers'

export function effectiveChatModelFabric(chat: {
  pendingModelFabric?: ModelFabricSelectionRef | null
  activeModelFabric?: ModelFabricSelectionRef | null
  activeAgent: string
  activeModel?: string | null
  bot: Pick<Bot, 'agent' | 'launch' | 'modelFabric'> | null
}): ModelFabricSelectionRef | null {
  const { pendingModelFabric, activeModelFabric, activeAgent, bot } = chat
  if (pendingModelFabric !== undefined) {
    return pendingModelFabric
  }
  if (activeModelFabric !== undefined) {
    return activeModelFabric
  }
  const model = chat.activeModel?.trim() ?? ''
  const inherits =
    bot?.modelFabric !== undefined &&
    activeAgent === bot.agent &&
    (!model || model === bot.modelFabric.modelId || model === bot.launch?.model)
  return inherits ? (bot.modelFabric ?? null) : null
}

/** The same for a chat without a switch in progress, from what its host says of it. */
export const chatModelFabricOf = (
  execution: { modelFabric?: ModelFabricSelectionRef | null; model?: string | null },
  activeAgent: string,
  bot: Pick<Bot, 'agent' | 'launch' | 'modelFabric'> | null
): ModelFabricSelectionRef | null =>
  effectiveChatModelFabric({
    activeModelFabric: execution.modelFabric,
    activeAgent,
    activeModel: execution.model,
    bot
  })
