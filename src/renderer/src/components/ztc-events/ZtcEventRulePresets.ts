// Starter presets and cross-platform webhook snippet helpers for the visual ZTC Event Rule Builder.
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import type { Translate } from '@/i18n/use-translate'
import type { ZtcEventRoute, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'

export const ZTC_LOCAL_WEBHOOK_DEFAULT_PORT = 47831
export const ZTC_LOCAL_WEBHOOK_DEFAULT_TOPIC = 'local.webhook'

const BUILT_IN_EVENT_TRIGGER_FALLBACKS: Readonly<Record<string, string>> = {
  'pipeline.run.started': 'Pipeline Started',
  'pipeline.run.completed': 'Pipeline Completed',
  'pipeline.run.failed': 'Pipeline Failed',
  'pipeline.run.paused': 'Pipeline Paused',
  'pipeline.run.canceled': 'Pipeline Canceled',
  'pipeline.step.completed': 'Pipeline Step Completed',
  'pipeline.gate.failed': 'Pipeline Gate Missed'
}

export function translateEventTriggerLabel(t: Translate, eventType: string): string {
  return t(
    `ztc.events.editor.triggerLabels.${eventType}`,
    BUILT_IN_EVENT_TRIGGER_FALLBACKS[eventType] ?? eventType
  )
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
    eventTypes: ['automation.completed'],
    matchMode: 'all',
    maxDepth: 6,
    cooldownMs: 0,
    routes: [createEmptyRoute(defaultBotId, t)]
  }
}

export function createEmptyRoute(defaultBotId: string, t: Translate): ZtcEventRoute {
  return {
    id: `route-${Date.now().toString(36).slice(-4)}`,
    name: t('ztc.events.editor.route.emptyRouteName', 'Wake Bot on Match'),
    when: { path: 'result.ok', op: '=', value: false },
    action: {
      kind: 'wake_bot',
      botId: defaultBotId,
      promptTemplate: t(
        'ztc.events.editor.route.defaultWakePrompt',
        'Event {{event.type}} triggered with result: {{result}}'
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
      label: t('ztc.events.editor.presetEval', 'Eval regression → Update summary and wake employee'),
      draft: {
        name: t('ztc.events.editor.route.presetEvalName', 'Eval Return Router'),
        description: t(
          'ztc.events.editor.route.presetEvalDesc',
          'Update the summary card with the latest score (0 tokens) and wake an employee if the score is below 90.'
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
              'Update Eval Summary card on Dashboard (0-token)'
            ),
            action: {
              kind: 'upsert_card',
              cardId: 'eval-regression-summary',
              shared: true,
              titleTemplate: t(
                'ztc.events.editor.route.presetEvalCardTitle',
                'Eval Summary · {{payload.automationName}}'
              ),
              statusTemplate: 'ok',
              markdownTemplate: t(
                'ztc.events.editor.route.presetEvalDetail',
                'Run `{{payload.runId}}` finished with score **{{result.score}}** (`{{result.status}}`).'
              ),
              tags: ['eval', 'metrics']
            }
          },
          {
            id: 'wake-on-regression',
            name: t('ztc.events.editor.route.presetEvalRoute2', 'Wake bot when result.score < 90'),
            when: { path: 'result.score', op: '<', value: 90 },
            action: {
              kind: 'wake_bot',
              botId: defaultBotId,
              promptTemplate: t(
                'ztc.events.editor.route.presetEvalPrompt',
                'Evaluation regression detected (score={{result.score}}). Please analyze and propose a fix.'
              )
            }
          }
        ]
      }
    },
    {
      label: t('ztc.events.editor.presetWorker', 'Worker Failed -> Triage Bot'),
      draft: {
        name: t('ztc.events.editor.route.presetWorkerName', 'Worker Failure Triage'),
        description: t(
          'ztc.events.editor.route.presetWorkerDesc',
          'Wake a specialist bot immediately whenever a background worker fails.'
        ),
        eventTypes: ['worker.failed'],
        matchMode: 'first',
        maxDepth: 4,
        cooldownMs: 10_000,
        routes: [
          {
            id: 'triage-worker',
            name: t('ztc.events.editor.route.presetWorkerRoute', 'Wake triage bot'),
            action: {
              kind: 'wake_bot',
              botId: triageBotId,
              promptTemplate: t(
                'ztc.events.editor.route.presetWorkerPrompt',
                'Worker {{payload.fromHandle}} failed (dispatch {{payload.dispatchId}}). Summary: {{result.summary}}'
              )
            }
          }
        ]
      }
    },
    {
      label: t('ztc.events.editor.presetWebhook', 'Local Webhook -> Live Card'),
      draft: {
        name: t('ztc.events.editor.route.presetWebhookName', 'Local Webhook -> Live Card'),
        description: t(
          'ztc.events.editor.route.presetWebhookDesc',
          'Auto-create and update a shared live card at 0 LLM cost whenever a local script posts JSON.'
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
              'Upsert live card from webhook payload'
            ),
            action: {
              kind: 'upsert_card',
              cardId: 'local-webhook-live',
              shared: true,
              titleTemplate: t(
                'ztc.events.editor.route.presetWebhookCardTitle',
                'Local Webhook · {{event.type}}'
              ),
              statusTemplate: 'ok',
              markdownTemplate: t(
                'ztc.events.editor.route.presetWebhookDetail',
                'Latest event **{{event.type}}** (`{{subject}}`): step **{{result.step}}**, value `{{result.value}}`.\n\n{{result.summary}}'
              ),
              tags: ['webhook', 'live']
            }
          }
        ]
      }
    },
    {
      label: t('ztc.events.editor.presetHierarchy', 'Delegation Fail/Stall -> Alert Card'),
      draft: {
        name: t(
          'ztc.events.editor.route.presetHierarchyName',
          'Delegation Failure / Stall → Live Alert Card'
        ),
        description: t(
          'ztc.events.editor.route.presetHierarchyDesc',
          'Record failed, stalled, or escalated subordinate delegations on a shared Live Alert Card (managers are already notified automatically by the Delegation Supervisor).'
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
              'Update shared Delegation Alert card (0-token)'
            ),
            action: {
              kind: 'upsert_card',
              cardId: 'delegation-alerts',
              shared: true,
              titleTemplate: t(
                'ztc.events.editor.route.presetHierarchyCardTitle',
                'Delegation Alert · {{event.type}}'
              ),
              statusTemplate: 'error',
              markdownTemplate: t(
                'ztc.events.editor.route.presetHierarchyPrompt',
                'Subordinate **{{payload.actor.name}}** triggered `{{event.type}}` on delegation `{{payload.delegationId}}`.\n\nDetail: {{result}}'
              ),
              tags: ['delegation', 'alert']
            }
          }
        ]
      }
    }
  ]
}
