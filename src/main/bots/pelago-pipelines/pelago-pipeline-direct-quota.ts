// A step that is one plain call goes to the next model the owner allows when its own has no quota left. Such a call
// uses no tools, so nothing was done before and it is simply made again.
import type { Bot } from '../../../shared/bot-types'
import { formatModelRegistryKey } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { pelagoQuotaEndText, type PelagoQuotaEnd } from '../../../shared/ztc-bots/pelago-system-note'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isBotHardBudgetLocked } from '../pelago-model-routing/pelago-model-runtime-hook-helpers'
import { modelRouteProviderScope } from '../pelago-model-routing/pelago-model-router'
import {
  loadEffectiveModelPolicyForBot,
  resolveBotModelRouteRuntime
} from '../pelago-model-routing/pelago-model-router-runtime'
import { MAX_FAILOVER_PER_TURN } from '../pelago-model-routing/pelago-quota-failover-state'
import { isEmptyAccountText } from '../pelago-model-routing/pelago-turn-usage-stats'

type PlainModel = { providerId: string; modelId: string }

export async function onNextModelWithoutQuota<T>(input: {
  runtime: OrcaRuntimeService
  bot: Bot
  first: PlainModel
  /** The owner named the model on the step. */
  isNamedOnStep: boolean
  tier?: PelagoRoutableTier
  actsForOwner: boolean
  signal: AbortSignal
  run: (model: PlainModel) => Promise<T>
}): Promise<T> {
  const { runtime, bot } = input
  const tried: PlainModel[] = [input.first]
  for (;;) {
    const current = tried.at(-1)!
    try {
      return await input.run(current)
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error)
      if (input.signal.aborted || !isEmptyAccountText(said)) {
        throw error
      }
      const end = (why: PelagoQuotaEnd): Error =>
        new Error(pelagoQuotaEndText(current.providerId, why), { cause: error })
      if (input.isNamedOnStep) {
        throw end('step')
      }
      if (await isBotHardBudgetLocked(runtime, bot)) {
        throw end('budget')
      }
      const { effective } = await loadEffectiveModelPolicyForBot(runtime, bot)
      if (effective.routingMode === 'fixed' || !effective.quotaFailover) {
        throw end('fixed')
      }
      const next =
        tried.length > MAX_FAILOVER_PER_TURN
          ? null
          : await resolveBotModelRouteRuntime(runtime, bot, {
              tier: input.tier ?? 'balanced',
              requiresTools: false,
              allowHttpDirect: true,
              actsForOwner: input.actsForOwner,
              excludeProviders: new Set(
                tried.map(({ providerId }) => modelRouteProviderScope('pelago-direct', providerId))
              ),
              excludeKeys: new Set(
                tried.map(({ providerId, modelId }) =>
                  formatModelRegistryKey('pelago-direct', modelId, providerId).toLowerCase()
                )
              )
            }).catch(() => null)
      const providerId = next?.decision.providerId
      const modelId = next?.decision.model
      if (!providerId || !modelId || tried.some((model) => model.providerId === providerId)) {
        throw end('noOther')
      }
      tried.push({ providerId, modelId })
    }
  }
}
