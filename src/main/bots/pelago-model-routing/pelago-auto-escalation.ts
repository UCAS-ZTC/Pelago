// Whether an employee may try failed work once more. It does so on its own model.
import type { Bot } from '../../../shared/bot-types'
import { isFailClosedLocked } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { evaluateLayeredBotBudgetStatus } from './pelago-layered-budget'
import { loadEffectiveModelPolicyForBot } from './pelago-model-router-runtime'
import { isRateLimitFailureText } from './pelago-turn-usage-stats'

export function isNonEscalatableErrorText(errorText: string | null | undefined): boolean {
  if (!errorText) {
    return false
  }
  if (isRateLimitFailureText(errorText)) {
    return true
  }
  return /\b(?:abort(?:ed)?|cancel(?:ed|led)?|interrupted|supersed(?:ed)?|budget(?:\s+hard\s+cap)?|cost\s+cap|spend\s+cap|maxTotalCostUsd|policy\s+ceiling|paused|permission\s+denied|unauthorized|forbidden|invalid\s+api\s+key|authentication\s+failed|payment\s+required)\b|\b(?:http|status|code|error)\s*[:=]?\s*(?:401|402|403|429)\b/i.test(
    errorText
  )
}

/** Whether an employee may try a failed task once more; it does so on its own model. */
export async function mayRetryOnMainAgent(
  runtime: OrcaRuntimeService,
  bot: Bot,
  input: { tried: number; errorText: string }
): Promise<boolean> {
  if (input.tried >= 1 || bot.paused || isNonEscalatableErrorText(input.errorText)) {
    return false
  }
  const loaded = await loadEffectiveModelPolicyForBot(runtime, bot).catch(() => null)
  if (!loaded || !loaded.effective.escalateOnFailure || isFailClosedLocked(loaded.effective)) {
    return false
  }
  const { effective, company, departments, departmentsUnavailable } = loaded
  const budget = await evaluateLayeredBotBudgetStatus({
    bot,
    companyPolicy: company,
    departments,
    departmentsUnavailable,
    allBots: runtime.bots.list(),
    effectiveBudget: effective.budget
  })
  return !budget.hardLocked
}
