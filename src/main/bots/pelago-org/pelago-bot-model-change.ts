// Reads what a default-model change would leave an employee with, next to what they have now.
import type { Bot } from '../../../shared/bot-types'
import { applyBotUpdates, type BotHostUpdates } from '../../../shared/rpc-contract/bots-params'
import {
  formatPelagoModelChange,
  type PelagoModelChange,
  type PelagoModelSetup
} from '../../../shared/ztc-bots/pelago-model-change'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoModelClassificationOverride } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { readModelCatalogOverrides } from '../pelago-model-routing/pelago-model-registry-store'

function setupOf(
  bot: Pick<Bot, 'agent' | 'launch' | 'modelFabric'>,
  overrides: readonly PelagoModelClassificationOverride[]
): PelagoModelSetup {
  const model = bot.modelFabric?.modelId ?? bot.launch?.model
  const providerId = bot.modelFabric?.providerId
  const effort = bot.launch?.options?.effort
  return {
    agent: bot.agent,
    ...(providerId ? { providerId } : {}),
    ...(model
      ? { model, tier: resolveModelClassification(bot.agent, model, overrides, providerId).tier }
      : {}),
    ...(effort ? { effort } : {})
  }
}

/** The same rules as the save itself, so a model or effort kept for another agent shows up too. */
export async function describeBotModelChange(
  bot: Bot,
  { agent, launch, modelFabric }: Pick<BotHostUpdates, 'agent' | 'launch' | 'modelFabric'>
): Promise<PelagoModelChange> {
  const overrides = await readModelCatalogOverrides().catch(() => [])
  const before = setupOf(bot, overrides)
  const changed = applyBotUpdates(bot, { ...(agent ? { agent } : {}), launch, modelFabric })
  const after = setupOf(changed, overrides)
  return { before, after, summary: formatPelagoModelChange({ before, after }) }
}
