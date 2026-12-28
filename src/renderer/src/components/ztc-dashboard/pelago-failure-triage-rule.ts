// The one-click rule that wakes an employee when a routine, a worker or a chat turn fails.
import type { Translate } from '@/i18n/use-translate'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import type { upsertZtcEventRule } from '../ztc-events/ztc-events-client'

export function buildFailureTriageRule(
  triageBotId: string,
  t: Translate
): Parameters<typeof upsertZtcEventRule>[0] & Pick<ZtcEventRule, 'eventTypes' | 'routes'> {
  return {
    id: 'pelago-playbook-failure-triage',
    name: t(
      'ztc.commandCenter.guide.scenarios.failureRuleName',
      'Ask an employee to look when something fails'
    ),
    description: t(
      'ztc.commandCenter.guide.scenarios.failureRuleDesc',
      'When a scheduled task, a background task or an employee reply fails, the chosen employee looks for the cause.'
    ),
    eventTypes: ['automation.failed', 'worker.failed', 'bot.turn.failed'],
    matchMode: 'first',
    maxDepth: 4,
    cooldownMs: 10_000,
    routes: [
      {
        id: 'triage-failure',
        name: t('ztc.commandCenter.guide.scenarios.failureRouteName', 'Ask an employee to look'),
        // A failed delegation or routine already reports itself, and nobody looks into their own failed turn:
        // with the model service down that would wake them forever.
        when: {
          all: [
            { path: 'payload.delegationHandled', op: '!exists' },
            { path: 'payload.automationHandled', op: '!exists' },
            { path: 'payload.botId', op: '!=', value: triageBotId }
          ]
        },
        action: {
          kind: 'wake_bot',
          botId: triageBotId,
          promptTemplate: t(
            'ztc.commandCenter.guide.scenarios.failurePrompt',
            'Something failed ({{event.type}}), result: {{result}}. Please analyze and suggest a fix.'
          )
        }
      }
    ]
  }
}
