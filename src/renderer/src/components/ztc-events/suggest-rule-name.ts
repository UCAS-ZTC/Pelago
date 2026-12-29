// A name for a rule nobody named: when it runs and what it does.
import type { Bot } from '../../../../shared/bot-types'
import { ruleRows, type AutomaticWorkWords } from '../automations/overview/automatic-work-rows'
import type { ZtcRuleDraft } from './ZtcEventRulePresets'

const NAME_LIMIT = 80

export function suggestRuleName(
  draft: ZtcRuleDraft,
  bots: readonly Bot[],
  words: AutomaticWorkWords
): string {
  const rule = {
    ...draft,
    id: draft.id ?? 'new',
    enabled: true,
    failureCount: 0,
    circuitBroken: false,
    createdAt: 0,
    updatedAt: 0
  }
  const [row] = ruleRows({ rules: [rule], bots }, words)
  return row ? [row.when, row.who].filter(Boolean).join(' · ').slice(0, NAME_LIMIT) : ''
}
