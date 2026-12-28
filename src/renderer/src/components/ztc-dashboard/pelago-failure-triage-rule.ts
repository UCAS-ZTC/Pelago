// The one-click rule that wakes an employee when a routine, a worker or a chat turn fails, in the owner's language.
import type { Translate } from '@/i18n/use-translate'
import {
  failureTriageRule,
  type FailureTriageRuleInput
} from '../../../../shared/ztc-events/pelago-failure-triage'

export function buildFailureTriageRule(triageBotId: string, t: Translate): FailureTriageRuleInput {
  return failureTriageRule(triageBotId, {
    name: t(
      'ztc.commandCenter.guide.scenarios.failureRuleName',
      'Ask an employee to look when something fails'
    ),
    description: t(
      'ztc.commandCenter.guide.scenarios.failureRuleDesc',
      'When a scheduled task, a background task or an employee reply fails, the chosen employee looks for the cause.'
    ),
    routeName: t(
      'ztc.commandCenter.guide.scenarios.failureRouteName',
      'Ask an employee to look'
    ),
    prompt: t(
      'ztc.commandCenter.guide.scenarios.failurePrompt',
      'Something failed ({{event.type}}), result: {{result}}. Please analyze and suggest a fix.'
    )
  })
}
