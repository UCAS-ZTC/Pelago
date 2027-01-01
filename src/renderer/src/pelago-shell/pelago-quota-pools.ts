// Some programs keep a quota for each family of models: Antigravity has one for Gemini and one for Claude and GPT.
// The card speaks of the ones the employees use up; a family nobody works with is only in the details.
import type { Bot } from '../../../shared/bot-types'
import { isGroupedUsagePool } from '../../../shared/agent-usage/display/grouped-usage-pool'
import type { ProviderRateLimits, RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'

/** Programs whose quota is always read once they are in use; the others may never give a reading. */
const ALWAYS_READ = ['codex', 'antigravity'] as const

/** No number yet because the first reading is under way, not because there is nothing to read. */
export function quotaIsBeingRead(
  agents: readonly string[],
  readings: Pick<RateLimitState, (typeof ALWAYS_READ)[number]>
): boolean {
  return ALWAYS_READ.some(
    (id) => agents.includes(id) && (!readings[id] || readings[id].status === 'fetching')
  )
}

/** What a program runs on when no model is chosen for the employee. */
const OWN_FAMILY: Partial<Record<ProviderRateLimits['provider'], string>> = { antigravity: 'gemini' }
const NO_FAMILY = new Set(['and', 'models', 'model', 'other'])

const familiesOf = (group: string): string[] =>
  (group.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((word) => !NO_FAMILY.has(word))

/** The reading without the pools of model families that none of `employees` works with. */
export function readingOfPoolsInUse(
  reading: ProviderRateLimits,
  employees: readonly Pick<Bot, 'agent' | 'paused' | 'modelFabric' | 'launch'>[]
): ProviderRateLimits {
  const pools = reading.buckets?.filter(isGroupedUsagePool) ?? []
  const models = employees
    .filter((bot) => bot.agent === reading.provider && !bot.paused && !bot.modelFabric)
    .map((bot) => (bot.launch?.model ?? OWN_FAMILY[reading.provider] ?? '').toLowerCase())
  if (pools.length === 0 || pools.length !== reading.buckets?.length || models.length === 0) {
    return reading
  }
  const used = pools.filter(({ group }) =>
    familiesOf(group).some((family) => models.some((model) => model.includes(family)))
  )
  // The program's own weekly number is that of its fullest pool, in use or not.
  return used.length > 0 && used.length < pools.length
    ? { ...reading, buckets: used, session: null, weekly: null }
    : reading
}
