// Executable 1-click playbook runners for the Pelago Command Center Quick Start tab.
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { FAILURE_TRIAGE_RULE_ID } from '../../../../shared/ztc-events/pelago-failure-triage'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { showPelagoPlace } from '@/pelago-shell/pelago-page-places'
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
import { buildFailureTriageRule } from './pelago-failure-triage-rule'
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

/** The rule each setup adds. One that is there already may hold the user's own changes. */
export const PLAYBOOK_RULE_IDS: Readonly<Partial<Record<PelagoPlaybookId, string>>> = {
  'failure-triage': FAILURE_TRIAGE_RULE_ID,
  'eval-router': 'pelago-playbook-eval-router',
  'git-pr': 'pelago-playbook-pr-checks',
  'hierarchy-escalation': 'pelago-playbook-hierarchy-escalation'
}

export type PelagoPlaybookContext = {
  target: ZtcCardsRuntimeTarget
  firstBotId: string
  /** Who looks into failures; null without a working employee. */
  triageBot?: Pick<Bot, 'id' | 'name'> | null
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
      t('ztc.commandCenter.guide.scenarios.demoCardDone', 'Sample card created. Opening Home.')
    )
    onNavigateSection('cards')
    return true
  }

  if (id === 'failure-triage') {
    const { triageBot } = ctx
    if (!triageBot) {
      toast.info(t('ztc.commandCenter.guide.scenarios.needBotHint', 'Create an employee first.'))
      return false
    }
    await upsertZtcEventRule(buildFailureTriageRule(triageBot.id, t), target)
    await onEventsChanged()
    toast.success(
      t(
        'ztc.commandCenter.guide.scenarios.failureTriageDone',
        'Turned on. {{bot}} will look into failures.',
        { bot: triageBot.name }
      )
    )
    onNavigateSection('events')
    return true
  }

  if (id === 'eval-router') {
    await upsertZtcCard(buildZtcDemoCardPayload(t), target)
    const routes: Record<string, unknown>[] = [
      {
        id: 'patch-eval-card',
        name: t('ztc.events.editor.route.presetEvalRoute1', 'Put the score on a Home card'),
        action: {
          kind: 'patch_card',
          cardId: 'ztc-demo-command-metrics',
          shared: true,
          seriesId: 'accuracy',
          xTemplate: '{{payload.runId}}',
          yPath: 'result.score',
          detailMarkdownTemplate: t(
            'ztc.events.editor.route.presetEvalDetail',
            'This run finished with a score of **{{result.score}}**.'
          )
        }
      }
    ]
    if (firstBotId) {
      routes.push({
        id: 'wake-on-regression',
        name: t('ztc.events.editor.route.presetEvalRoute2', 'Below 90, ask an employee to look'),
        when: { path: 'result.score', op: '<', value: 90 },
        action: {
          kind: 'wake_bot',
          botId: firstBotId,
          promptTemplate: t(
            'ztc.events.editor.route.presetEvalPrompt',
            'This scheduled task scored {{result.score}}, which is below 90. Find out why and suggest how to do better.'
          )
        }
      })
    }
    await upsertZtcEventRule(
      {
        id: 'pelago-playbook-eval-router',
        name: t(
          'ztc.events.editor.route.presetEvalName',
          'Tell an employee when a task scores low'
        ),
        description: t(
          'ztc.events.editor.route.presetEvalDesc',
          'After each scheduled task, its score goes on a Home card at no model cost. Below 90, an employee is asked to find out why. The task result must contain a score.'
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
            'Sample chart created. Task scores will be added to it.'
          )
        : t(
            'ztc.commandCenter.guide.scenarios.evalRouterDoneNoBot',
            'Sample chart created. Task scores will be added to it. Create an employee and click again so that someone looks into low scores.'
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
        'It is in the shared memory. You can edit it there at any time.'
      )
    )
    showPelagoPlace('memory')
    return true
  }

  if (id === 'git-pr') {
    if (!firstBotId) {
      toast.info(t('ztc.commandCenter.guide.scenarios.needBotHint', 'Create an employee first.'))
      return false
    }
    await upsertZtcEventRule(
      {
        id: 'pelago-playbook-pr-checks',
        name: t(
          'ztc.commandCenter.guide.scenarios.prRuleName',
          'Ask an employee to look when code checks fail'
        ),
        description: t(
          'ztc.commandCenter.guide.scenarios.prRuleDesc',
          'When the automatic checks of a pull request fail, an employee finds out why and suggests a fix.'
        ),
        eventTypes: ['local.pr.checks_finished'],
        matchMode: 'first',
        maxDepth: 4,
        cooldownMs: 15_000,
        routes: [
          {
            id: 'pr-ci-fail',
            name: t('ztc.commandCenter.guide.scenarios.prRouteName', 'Ask an employee to look'),
            when: { path: 'result.ok', op: '=', value: false },
            action: {
              kind: 'wake_bot',
              botId: firstBotId,
              promptTemplate: t(
                'ztc.commandCenter.guide.scenarios.prPrompt',
                'The automatic checks of a pull request did not pass. Read the logs, find out why and suggest a fix.'
              )
            }
          }
        ]
      },
      target
    )
    await onEventsChanged()
    toast.success(
      t(
        'ztc.commandCenter.guide.scenarios.gitPrDone',
        'Turned on. An employee will look when code checks fail.'
      )
    )
    onNavigateSection('events')
    return true
  }

  if (id === 'hierarchy-escalation') {
    await upsertZtcEventRule(
      {
        id: 'pelago-playbook-hierarchy-escalation',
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
            id: 'log-escalation-briefing',
            name: t('ztc.events.editor.route.presetHierarchyRoute', 'Update the alert card'),
            action: {
              kind: 'upsert_card',
              cardId: 'pelago-hierarchy-escalations',
              shared: true,
              titleTemplate: t(
                'ztc.events.editor.route.presetHierarchyCardTitle',
                'Delegated task alert · {{payload.title}}'
              ),
              subtitleTemplate: '{{payload.actor.name}}',
              statusTemplate: 'warn',
              markdownTemplate: t(
                'ztc.events.editor.route.presetHierarchyPrompt',
                '{{payload.actor.name}} has a problem with the task "{{payload.title}}".\n\n{{result.error}}{{result.reason}}\n\nYou can retry it or give it to someone else.'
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
        'Turned on. Delegated tasks in trouble will be noted on a Home card.'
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
      'Receiving is on and the example command is copied.'
    )
  )
  onNavigateSection('events')
  return true
}
