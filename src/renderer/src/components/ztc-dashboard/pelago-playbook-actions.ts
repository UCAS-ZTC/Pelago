// Executable 1-click playbook runners for the Pelago Command Center Quick Start tab.
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { addZtcSharedMemory } from '../settings/bots/ztc-shared/ztc-shared-bot-client'
import {
  buildLocalWebhookCurlSnippet,
  ZTC_LOCAL_WEBHOOK_DEFAULT_PORT,
  ZTC_LOCAL_WEBHOOK_DEFAULT_TOPIC
} from '../ztc-events/ZtcEventRulePresets'
import {
  configureZtcWebhook,
  getZtcWebhookStatus,
  upsertZtcEventRule
} from '../ztc-events/ztc-events-client'
import { buildZtcDemoCardPayload } from './ztc-sample-card'
import { upsertZtcCard, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

export type PelagoPlaybookId =
  | 'demo-card'
  | 'failure-triage'
  | 'eval-router'
  | 'shared-brain'
  | 'git-pr'
  | 'local-webhook'
  | 'hierarchy-escalation'

export type PelagoPlaybookContext = {
  target: ZtcCardsRuntimeTarget
  firstBotId: string
  t: Translate
  onNavigateSection: (section: ZtcDashboardSection) => void
  onCardsChanged: () => Promise<void>
  onEventsChanged: () => Promise<void>
}

export async function executePelagoPlaybook(
  id: PelagoPlaybookId,
  ctx: PelagoPlaybookContext
): Promise<boolean> {
  const { target, firstBotId, t, onNavigateSection, onCardsChanged, onEventsChanged } = ctx

  if (id === 'demo-card') {
    await upsertZtcCard(buildZtcDemoCardPayload(t), target)
    await onCardsChanged()
    toast.success(
      t(
        'ztc.commandCenter.guide.scenarios.demoCardDone',
        'Sample card created. Switching to Briefing.'
      )
    )
    onNavigateSection('cards')
    return true
  }

  if (id === 'failure-triage') {
    if (!firstBotId) {
      toast.info(
        t('ztc.commandCenter.guide.scenarios.needBotHint', 'Please create at least one bot first.')
      )
      return false
    }
    await upsertZtcEventRule(
      {
        id: 'pelago-playbook-failure-triage',
        name: t(
          'ztc.commandCenter.guide.scenarios.failureRuleName',
          'Routine & Worker Failure Triage'
        ),
        description: t(
          'ztc.commandCenter.guide.scenarios.failureRuleDesc',
          'Automatically wake your bot when any routine or worker fails.'
        ),
        eventTypes: ['automation.failed', 'worker.failed'],
        matchMode: 'first',
        maxDepth: 4,
        cooldownMs: 10_000,
        routes: [
          {
            id: 'triage-failure',
            name: t('ztc.commandCenter.guide.scenarios.failureRouteName', 'Wake triage bot'),
            action: {
              kind: 'wake_bot',
              botId: firstBotId,
              promptTemplate: t(
                'ztc.commandCenter.guide.scenarios.failurePrompt',
                'Routine/worker failed ({{event.type}}), result: {{result}}. Please analyze and suggest a fix.'
              )
            }
          }
        ]
      },
      target
    )
    await onEventsChanged()
    toast.success(
      t('ztc.commandCenter.guide.scenarios.failureTriageDone', 'Failure triage rule enabled.')
    )
    onNavigateSection('events')
    return true
  }

  if (id === 'eval-router') {
    await upsertZtcCard(buildZtcDemoCardPayload(t), target)
    const routes: Record<string, unknown>[] = [
      {
        id: 'patch-eval-card',
        name: t(
          'ztc.events.editor.route.presetEvalRoute1',
          'Append score to Dashboard chart (0-token)'
        ),
        action: {
          kind: 'patch_card',
          cardId: 'ztc-demo-command-metrics',
          shared: true,
          seriesId: 'accuracy',
          xTemplate: '{{payload.runId}}',
          yPath: 'result.score',
          detailMarkdownTemplate: t(
            'ztc.events.editor.route.presetEvalDetail',
            'Run `{{payload.runId}}` finished with score **{{result.score}}**.'
          )
        }
      }
    ]
    if (firstBotId) {
      routes.push({
        id: 'wake-on-regression',
        name: t('ztc.events.editor.route.presetEvalRoute2', 'Wake bot when result.score < 90'),
        when: { path: 'result.score', op: '<', value: 90 },
        action: {
          kind: 'wake_bot',
          botId: firstBotId,
          promptTemplate: t(
            'ztc.events.editor.route.presetEvalPrompt',
            'Evaluation regression detected (score={{result.score}}). Please analyze and propose a fix.'
          )
        }
      })
    }
    await upsertZtcEventRule(
      {
        id: 'pelago-playbook-eval-router',
        name: t('ztc.events.editor.route.presetEvalName', 'Eval Return Router'),
        description: t(
          'ztc.events.editor.route.presetEvalDesc',
          'Append score to a live chart card (0-token) and wake a bot when score < 90.'
        ),
        eventTypes: ['automation.completed'],
        matchMode: 'all',
        maxDepth: 6,
        cooldownMs: 0,
        routes
      },
      target
    )
    await Promise.all([onCardsChanged(), onEventsChanged()])
    toast.success(
      firstBotId
        ? t(
            'ztc.commandCenter.guide.scenarios.evalRouterDone',
            'Metric card and score router ready.'
          )
        : t(
            'ztc.commandCenter.guide.scenarios.evalRouterDoneNoBot',
            'Metric card and 0-token chart route created (create a bot to also enable regression wake-up).'
          )
    )
    onNavigateSection('events')
    return true
  }

  if (id === 'shared-brain') {
    await addZtcSharedMemory(
      t(
        'ztc.commandCenter.guide.scenarios.starterMemoryLine',
        'Respond concisely in the user’s preferred language and present key conclusions with structured bullets or tables.'
      ),
      target
    )
    toast.success(
      t(
        'ztc.commandCenter.guide.scenarios.sharedBrainDone',
        'Starter preference added to Shared Brain. Open Shared Brain anytime to edit.'
      )
    )
    onNavigateSection('shared')
    return true
  }

  if (id === 'git-pr') {
    if (!firstBotId) {
      toast.info(
        t('ztc.commandCenter.guide.scenarios.needBotHint', 'Please create at least one bot first.')
      )
      return false
    }
    await upsertZtcEventRule(
      {
        id: 'pelago-playbook-pr-checks',
        name: t('ztc.commandCenter.guide.scenarios.prRuleName', 'PR CI Failure Alert'),
        description: t(
          'ztc.commandCenter.guide.scenarios.prRuleDesc',
          'Automatically wake a bot when local PR checks finish with failures.'
        ),
        eventTypes: ['local.pr.checks_finished'],
        matchMode: 'first',
        maxDepth: 4,
        cooldownMs: 15_000,
        routes: [
          {
            id: 'pr-ci-fail',
            name: t('ztc.commandCenter.guide.scenarios.prRouteName', 'Wake review bot on CI fail'),
            when: { path: 'result.ok', op: '=', value: false },
            action: {
              kind: 'wake_bot',
              botId: firstBotId,
              promptTemplate: t(
                'ztc.commandCenter.guide.scenarios.prPrompt',
                'PR checks failed ({{subject}}). Result: {{result}}. Please inspect logs and propose a fix.'
              )
            }
          }
        ]
      },
      target
    )
    await onEventsChanged()
    toast.success(t('ztc.commandCenter.guide.scenarios.gitPrDone', 'PR CI failure rule enabled.'))
    onNavigateSection('events')
    return true
  }

  if (id === 'hierarchy-escalation') {
    await upsertZtcEventRule(
      {
        id: 'pelago-playbook-hierarchy-escalation',
        name: t(
          'ztc.events.editor.route.presetHierarchyName',
          'Subordinate Failure / Stall → Escalation Briefing Card'
        ),
        description: t(
          'ztc.events.editor.route.presetHierarchyDesc',
          'Record failed, stalled, or escalated subordinate delegations on a 0-token shared Briefing escalation card (superiors are already woken by PelagoDelegationSupervisor).'
        ),
        eventTypes: ['delegation.failed', 'delegation.stalled', 'delegation.escalated'],
        matchMode: 'first',
        maxDepth: 4,
        cooldownMs: 5_000,
        routes: [
          {
            id: 'log-escalation-briefing',
            name: t(
              'ztc.events.editor.route.presetHierarchyRoute',
              'Update shared escalation briefing card (0-token)'
            ),
            action: {
              kind: 'upsert_card',
              cardId: 'pelago-hierarchy-escalations',
              shared: true,
              titleTemplate: t(
                'ztc.events.editor.route.presetHierarchyCardTitle',
                'Delegation Escalation Alert'
              ),
              subtitleTemplate: '{{event.type}} · {{payload.delegationId}}',
              statusTemplate: 'attention',
              markdownTemplate: t(
                'ztc.events.editor.route.presetHierarchyPrompt',
                'Subordinate **{{payload.actor.name}}** triggered `{{event.type}}` on delegation `{{payload.delegationId}}`.\n\nDetail: {{result}}'
              ),
              tags: ['hierarchy', 'escalation']
            }
          }
        ]
      },
      target
    )
    await onEventsChanged()
    toast.success(
      t(
        'ztc.commandCenter.guide.scenarios.hierarchyDone',
        '0-token hierarchy escalation briefing card rule enabled.'
      )
    )
    onNavigateSection('events')
    return true
  }

  await configureZtcWebhook({ enabled: true }, target)
  const status = await getZtcWebhookStatus(true, target)
  const port = status.webhook.port ?? ZTC_LOCAL_WEBHOOK_DEFAULT_PORT
  const endpoint = (status.webhook.url ?? `http://127.0.0.1:${port}/events/<topic>`).replace(
    '<topic>',
    ZTC_LOCAL_WEBHOOK_DEFAULT_TOPIC
  )
  const snippet = buildLocalWebhookCurlSnippet({
    endpoint,
    token: status.webhook.token,
    body: { ok: true, step: 'ep-1', value: 94.2, source: 'local' }
  })
  await navigator.clipboard.writeText(snippet).catch(() => {})
  await onEventsChanged()
  toast.success(
    t(
      'ztc.commandCenter.guide.scenarios.localWebhookDone',
      'Local webhook enabled and curl copied.'
    )
  )
  onNavigateSection('events')
  return true
}
