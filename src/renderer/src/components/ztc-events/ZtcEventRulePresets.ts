// Starter presets and cross-platform webhook snippet helpers for the visual ZTC Event Rule Builder.
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import type { Translate } from '@/i18n/use-translate'
import {
  ZTC_EVENT_DEFAULT_COOLDOWN_MS,
  type ZtcEventRoute,
  type ZtcEventRule
} from '../../../../shared/ztc-events/ztc-event-types'

export const ZTC_LOCAL_WEBHOOK_DEFAULT_PORT = 47831
export const ZTC_LOCAL_WEBHOOK_DEFAULT_TOPIC = 'local.webhook'

const BUILT_IN_EVENT_TRIGGER_FALLBACKS: Readonly<Record<string, string>> = {
  'automation.completed': 'Scheduled task finished',
  'automation.failed': 'Scheduled task failed',
  'automation.missed': 'Scheduled task did not run',
  'bot.turn.completed': 'Employee replied',
  'bot.turn.failed': 'Employee reply failed',
  'worker.done': 'Background task finished',
  'worker.failed': 'Background task failed',
  'bot.item.changed': 'Employee task updated',
  'card.action': 'Card button clicked',
  'local.webhook': 'Notice from a local program',
  'local.git.changed': 'Local code changed',
  'local.pr.checks_finished': 'Pull request checks finished',
  'bot.custom': 'Custom event',
  'delegation.assigned': 'Delegated task sent',
  'delegation.reported': 'Delegated task reported',
  'delegation.failed': 'Delegated task failed',
  'delegation.escalated': 'Help asked from manager',
  'delegation.rejected': 'Sent back by manager',
  'delegation.stalled': 'Delegated task without progress',
  'delegation.accepted': 'Accepted by manager',
  'delegation.escalated_tier': 'Tried again after a failure',
  'delegation.canceled': 'Delegated task canceled',
  'delegation.batch.completed': 'Whole batch finished',
  'pipeline.run.started': 'Pipeline Started',
  'pipeline.run.completed': 'Pipeline Completed',
  'pipeline.run.failed': 'Pipeline Failed',
  'pipeline.run.paused': 'Pipeline Paused',
  'pipeline.run.canceled': 'Pipeline Canceled',
  'pipeline.step.completed': 'Pipeline Step Completed',
  'pipeline.gate.failed': 'Pipeline check not passed'
}

export function translateEventTriggerLabel(t: Translate, eventType: string): string {
  return t(
    `ztc.events.editor.triggerLabels.${eventType}`,
    BUILT_IN_EVENT_TRIGGER_FALLBACKS[eventType] ?? eventType
  )
}

export type EventTriggerChip = { label: string; eventTypes: string }

/** Short chips for a rule template: each name once, with the exact event names kept for the tooltip. */
export function eventTriggerChips(t: Translate, eventTypes: readonly string[]): EventTriggerChip[] {
  const byLabel = new Map<string, string[]>()
  for (const eventType of eventTypes) {
    const label = translateEventTriggerLabel(t, eventType.replace(/\.\*$/, ''))
    byLabel.set(label, [...(byLabel.get(label) ?? []), eventType])
  }
  return [...byLabel].map(([label, types]) => ({ label, eventTypes: types.join(', ') }))
}

export function resolveWebhookCurlPlatform(override?: NodeJS.Platform | null): NodeJS.Platform {
  return override ?? getRendererAppPlatform()
}

/** Builds a copy-ready webhook request command: PowerShell-native `Invoke-RestMethod` on Windows, POSIX `curl` elsewhere. */
export function buildLocalWebhookCurlSnippet(input: {
  endpoint: string
  token?: string | null
  body: Record<string, unknown>
  platform?: NodeJS.Platform | null
}): string {
  const safeToken = input.token ?? '<TOKEN>'
  const jsonBody = JSON.stringify(input.body)
  if (resolveWebhookCurlPlatform(input.platform) === 'win32') {
    const safePsJson = jsonBody.replace(/'/g, "''")
    return `Invoke-RestMethod -Method Post -Uri "${input.endpoint}" -Headers @{ Authorization = "Bearer ${safeToken}" } -ContentType "application/json" -Body '${safePsJson}'`
  }
  const safePosixJson = jsonBody.replace(/'/g, "'\\''")
  return [
    `curl -X POST "${input.endpoint}"`,
    `-H "Content-Type: application/json"`,
    `-H "Authorization: Bearer ${safeToken}"`,
    `-d '${safePosixJson}'`
  ].join(' \\\n  ')
}

export type ZtcRuleDraft = {
  id?: string
  name: string
  description: string
  eventTypes: string[]
  matchMode: 'all' | 'first'
  maxDepth: number
  cooldownMs: number
  routes: ZtcEventRoute[]
}

export function createInitialRuleDraft(
  editing: ZtcEventRule | null,
  defaultBotId: string,
  t: Translate
): ZtcRuleDraft {
  if (editing) {
    return {
      id: editing.id,
      name: editing.name,
      description: editing.description ?? '',
      eventTypes: [...editing.eventTypes],
      matchMode: editing.matchMode,
      maxDepth: editing.maxDepth,
      cooldownMs: editing.cooldownMs,
      routes: structuredClone(editing.routes)
    }
  }
  return {
    name: '',
    description: '',
    eventTypes: ['automation.failed'],
    matchMode: 'all',
    maxDepth: 6,
    cooldownMs: ZTC_EVENT_DEFAULT_COOLDOWN_MS,
    routes: [createEmptyRoute(defaultBotId, t)]
  }
}

export function createEmptyRoute(defaultBotId: string, t: Translate): ZtcEventRoute {
  return {
    id: `route-${Date.now().toString(36).slice(-4)}`,
    name: t('ztc.events.editor.route.emptyRouteName', 'Ask an employee when the conditions match'),
    action: {
      kind: 'wake_bot',
      botId: defaultBotId,
      promptTemplate: t(
        'ztc.events.editor.route.defaultWakePrompt',
        'Something happened that needs a look. Read what is below and handle it.'
      )
    }
  }
}

export function buildZtcEventPresets(
  defaultBotId: string,
  t: Translate,
  triageBotId = defaultBotId
): { label: string; draft: ZtcRuleDraft }[] {
  return [
    {
      label: t('ztc.events.editor.presetEval', 'Low task score: ask an employee to look'),
      draft: {
        name: t('ztc.events.editor.route.presetEvalName', 'Tell an employee when a task scores low'),
        description: t(
          'ztc.events.editor.route.presetEvalDesc',
          'After each scheduled task, its score goes on a Home card at no model cost. Below 90, an employee is asked to find out why. The task result must contain a score.'
        ),
        eventTypes: ['automation.completed'],
        matchMode: 'all',
        maxDepth: 6,
        cooldownMs: 0,
        routes: [
          {
            id: 'upsert-eval-card',
            name: t(
              'ztc.events.editor.route.presetEvalRoute1',
              'Put the score on a Home card'
            ),
            action: {
              kind: 'upsert_card',
              cardId: 'eval-regression-summary',
              shared: true,
              titleTemplate: t(
                'ztc.events.editor.route.presetEvalCardTitle',
                'Task score · {{payload.automationName}}'
              ),
              statusTemplate: 'ok',
              markdownTemplate: t(
                'ztc.events.editor.route.presetEvalDetail',
                'This run finished with a score of **{{result.score}}**.'
              ),
              tags: ['eval', 'metrics']
            }
          },
          {
            id: 'wake-on-regression',
            name: t('ztc.events.editor.route.presetEvalRoute2', 'Below 90, ask an employee to look'),
            when: { path: 'result.score', op: '<', value: 90 },
            action: {
              kind: 'wake_bot',
              botId: defaultBotId,
              promptTemplate: t(
                'ztc.events.editor.route.presetEvalPrompt',
                'This scheduled task scored {{result.score}}, which is below 90. Find out why and suggest how to do better.'
              )
            }
          }
        ]
      }
    },
    {
      label: t('ztc.events.editor.presetWorker', 'Background task failed: ask an employee to look'),
      draft: {
        name: t('ztc.events.editor.route.presetWorkerName', 'Tell an employee when a background task fails'),
        description: t(
          'ztc.events.editor.route.presetWorkerDesc',
          'When a background task fails, the employee you choose gets the error summary right away and looks into it.'
        ),
        eventTypes: ['worker.failed'],
        matchMode: 'first',
        maxDepth: 4,
        cooldownMs: 10_000,
        routes: [
          {
            id: 'triage-worker',
            name: t('ztc.events.editor.route.presetWorkerRoute', 'Ask an employee to look'),
            action: {
              kind: 'wake_bot',
              botId: triageBotId,
              promptTemplate: t(
                'ztc.events.editor.route.presetWorkerPrompt',
                'A background task failed. Find out why and suggest a fix.'
              )
            }
          }
        ]
      }
    },
    {
      label: t('ztc.events.editor.presetWebhook', 'Another program sends data: update a card'),
      draft: {
        name: t('ztc.events.editor.route.presetWebhookName', 'Update a card with data from another program'),
        description: t(
          'ztc.events.editor.route.presetWebhookDesc',
          'When a script or program on your computer sends data, a Home card is created or updated, at no model cost. Turn on receiving in Settings → Advanced first.'
        ),
        eventTypes: ['local.webhook', 'local.webhook.*'],
        matchMode: 'all',
        maxDepth: 4,
        cooldownMs: 0,
        routes: [
          {
            id: 'upsert-from-webhook',
            name: t(
              'ztc.events.editor.route.presetWebhookRoute',
              'Update the card with the data received'
            ),
            action: {
              kind: 'upsert_card',
              cardId: 'local-webhook-live',
              shared: true,
              titleTemplate: t(
                'ztc.events.editor.route.presetWebhookCardTitle',
                'From a program on this computer'
              ),
              statusTemplate: 'ok',
              markdownTemplate: t(
                'ztc.events.editor.route.presetWebhookDetail',
                'Step: {{result.step}}\n\nValue: {{result.value}}\n\n{{result.summary}}'
              ),
              tags: ['webhook', 'live']
            }
          }
        ]
      }
    },
    {
      label: t('ztc.events.editor.presetHierarchy', 'Delegated task in trouble: note it on a card'),
      draft: {
        name: t(
          'ztc.events.editor.route.presetHierarchyName',
          'Note delegated tasks in trouble on a card'
        ),
        description: t(
          'ztc.events.editor.route.presetHierarchyDesc',
          'When a delegated task fails, stops making progress or needs a manager, it is noted on a Home card. The direct manager is told separately and automatically.'
        ),
        eventTypes: ['delegation.failed', 'delegation.stalled', 'delegation.escalated'],
        matchMode: 'first',
        maxDepth: 4,
        cooldownMs: 5_000,
        routes: [
          {
            id: 'upsert-delegation-alert-card',
            name: t(
              'ztc.events.editor.route.presetHierarchyRoute',
              'Update the alert card'
            ),
            action: {
              kind: 'upsert_card',
              cardId: 'delegation-alerts',
              shared: true,
              titleTemplate: t(
                'ztc.events.editor.route.presetHierarchyCardTitle',
                'Delegated task alert · {{payload.title}}'
              ),
              statusTemplate: 'error',
              markdownTemplate: t(
                'ztc.events.editor.route.presetHierarchyPrompt',
                '{{payload.actor.name}} has a problem with the task "{{payload.title}}".\n\n{{result.error}}{{result.reason}}\n\nYou can retry it or give it to someone else.'
              ),
              tags: ['delegation', 'alert']
            }
          }
        ]
      }
    }
  ]
}
