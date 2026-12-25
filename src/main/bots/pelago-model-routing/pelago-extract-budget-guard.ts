// Resolves allowed tiers & 3-layer budget hard-cap guard for `pelago.artifacts.extract`.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveCompanyAllowedTiers } from '../../pelago-direct/pelago-direct-model-policy'
import { evaluateLayeredBotBudgetStatus } from './pelago-layered-budget'
import { readCompanyModelPolicy } from './pelago-model-registry-store'
import { loadEffectiveModelPolicyForBot } from './pelago-model-router-runtime'

export async function resolveExtractBudgetGuard(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg' | 'bots'>,
  callerBot: Bot | null
): Promise<{
  allowedTiers?: readonly PelagoRoutableTier[]
  checkBudgetHardLocked: () => Promise<string | null>
}> {
  if (!callerBot) {
    const companyPolicy = await readCompanyModelPolicy()
    return {
      allowedTiers: resolveCompanyAllowedTiers(companyPolicy),
      checkBudgetHardLocked: async () => {
        const c = await evaluateLayeredBotBudgetStatus({ bot: null, companyPolicy })
        return c.hardLocked
          ? `Company budget hard cap reached (${c.reasons.join('; ') || 'hard cap'}).`
          : null
      }
    }
  }
  const policy = await loadEffectiveModelPolicyForBot(runtime, callerBot)
  const allowedTiers: readonly PelagoRoutableTier[] =
    policy.effective.maxTier === 'economy'
      ? ['economy']
      : policy.effective.maxTier === 'balanced'
        ? ['economy', 'balanced']
        : ['economy', 'balanced', 'frontier']
  return {
    allowedTiers,
    checkBudgetHardLocked: async () => {
      const c = await evaluateLayeredBotBudgetStatus({
        bot: callerBot,
        companyPolicy: policy.company,
        departments: policy.departments,
        departmentsUnavailable: policy.departmentsUnavailable,
        allBots: runtime.bots.list(),
        effectiveBudget: policy.effective.budget
      })
      return c.hardLocked
        ? `Bot "${callerBot.name}" hit budget hard cap (${c.reasons.join('; ') || 'hard cap'}).`
        : null
    }
  }
}
