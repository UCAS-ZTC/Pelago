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
    name: t('ztc.commandCenter.guide.scenarios.failureRuleName', 'Routine & Worker Failure Triage'),
    description: t(
      'ztc.commandCenter.guide.scenarios.failureRuleDesc',
      'Automatically wake your bot when any routine, worker or chat turn fails.'
    ),
    eventTypes: ['automation.failed', 'worker.failed', 'bot.turn.failed'],
    matchMode: 'first',
    maxDepth: 4,
    cooldownMs: 10_000,
    routes: [
      {
        id: 'triage-failure',
        name: t('ztc.commandCenter.guide.scenarios.failureRouteName', 'Wake triage bot'),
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
