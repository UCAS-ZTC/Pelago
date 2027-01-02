// Interactive "Playbooks & Quick Start" tab inside Command Center with 7 genuinely runnable 1-click setups.
import { useState } from 'react'
import {
  AlertTriangle,
  BarChart3,
  Brain,
  Check,
  GitBranch,
  GitPullRequest,
  Loader2,
  Sparkles,
  Webhook,
  Zap
} from 'lucide-react'
import { toast } from 'sonner'
import { openEventRule } from '@/components/automations/overview/automatic-work-requests'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoCompanyBlueprintsSection } from './PelagoCompanyBlueprintsSection'
import { pickTriageBot } from '../../../../shared/ztc-bots/pelago-triage-bot'
import { useZtcEventsData } from '../ztc-events/ztc-events-client'
import {
  executePelagoPlaybook,
  PLAYBOOK_RULE_IDS,
  type PelagoPlaybookId
} from './pelago-playbook-actions'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoPlaybookGuideTab({
  hostId,
  target,
  bots,
  departments,
  orgReady,
  offline,
  onNavigateSection,
  onCardsChanged,
  onEventsChanged,
  onOrgChanged,
  onOpenWelcome
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  orgReady: boolean
  offline?: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onCardsChanged: () => Promise<void>
  onEventsChanged: () => Promise<void>
  onOrgChanged: () => Promise<void>
  onOpenWelcome: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busyId, setBusyId] = useState<PelagoPlaybookId | null>(null)
  const [appliedIds, setAppliedIds] = useState<PelagoPlaybookId[]>([])
  const events = useZtcEventsData({ hostId, target, enabled: !offline })
  /** What is set up on this computer now, not only what was clicked here. */
  const setUpState = (id: PelagoPlaybookId): { on: boolean; open: () => void } | null => {
    if (id === 'local-webhook') {
      return events.webhook?.enabled ? { on: true, open: () => onNavigateSection('events') } : null
    }
    const ruleId = PLAYBOOK_RULE_IDS[id]
    const rule = ruleId ? events.rules.find((entry) => entry.id === ruleId) : undefined
    return rule
      ? { on: rule.enabled && !rule.circuitBroken, open: () => openEventRule(rule.id) }
      : null
  }

  const runScenario = async (id: PelagoPlaybookId) => {
    setBusyId(id)
    await runWithFinally(
      async () => {
        try {
          const ok = await executePelagoPlaybook(id, {
            target,
            firstBotId: pickTriageBot(bots)?.id ?? '',
            triageBot: pickTriageBot(bots),
            t,
            onNavigateSection,
            onCardsChanged,
            onEventsChanged
          })
          if (ok) {
            setAppliedIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
          }
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.commandCenter.guide.scenarios.applyFailed', 'Could not set this up.')
          )
        }
      },
      () => setBusyId(null)
    )
  }

  const items: {
    id: PelagoPlaybookId
    icon: React.ReactNode
    title: string
    desc: string
    action: string
    isSample?: boolean
  }[] = [
    {
      id: 'demo-card',
      icon: <BarChart3 className="size-4 shrink-0 text-primary" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.demoCardTitle',
        '1. See what a Home card looks like'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.demoCardDesc',
        'Puts a sample card on Home with figures, a line chart and a table you can click for details. The data is made up, not your real results.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.demoCardAction', 'Create sample card'),
      isSample: true
    },
    {
      id: 'failure-triage',
      icon: <AlertTriangle className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.failureTriageTitle',
        '2. Ask an employee to look when something fails'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.failureTriageDesc',
        'When a scheduled task, a background task or an employee reply fails, the employee in charge of systems or engineering gets the error summary. You can choose someone else in Events.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.failureTriageAction', 'Turn on')
    },
    {
      id: 'eval-router',
      icon: <Zap className="size-4 shrink-0 text-ztc-chart-1" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.evalRouterTitle',
        '3. Ask an employee to look when a task scores low'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.evalRouterDesc',
        'After each scheduled task, its score is added to a line chart on Home at no model cost. Below 90, an employee is asked to find out why. The task result must contain a score.'
      ),
      action: t(
        'ztc.commandCenter.guide.scenarios.evalRouterAction',
        'Turn on and create a sample chart'
      ),
      isSample: true
    },
    {
      id: 'shared-brain',
      icon: <Brain className="size-4 shrink-0 text-ztc-chart-2" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.sharedBrainTitle',
        '4. Give all employees one shared rule'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.sharedBrainDesc',
        'Adds one line to the shared memory: answer briefly in your language and show key conclusions as bullets or tables. Every employee sees it from the next reply on, and you can edit it at any time.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.sharedBrainAction', 'Add this rule')
    },
    {
      id: 'git-pr',
      icon: <GitPullRequest className="size-4 shrink-0 text-primary" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.gitPrTitle',
        '5. Ask an employee to look when code checks fail'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.gitPrDesc',
        'For teams that write code. When Pelago sees that the automatic checks of a pull request failed, it asks an employee to find out why.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.gitPrAction', 'Turn on')
    },
    {
      id: 'local-webhook',
      icon: <Webhook className="size-4 shrink-0 text-ztc-chart-4" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.localWebhookTitle',
        '6. Receive notices from other programs on your computer'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.localWebhookDesc',
        'Turns on receiving and copies an example command. Run it in your script to send results to Pelago. To show them on a card, add a rule in Events.'
      ),
      action: t(
        'ztc.commandCenter.guide.scenarios.localWebhookAction',
        'Turn on and copy an example'
      )
    },
    {
      id: 'hierarchy-escalation',
      icon: <GitBranch className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.hierarchyTitle',
        '7. Note delegated tasks in trouble on a card'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.hierarchyDesc',
        'When a delegated task fails, stops making progress or needs a manager, it is noted on a Home card at no model cost. The direct manager is told separately and automatically.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.hierarchyAction', 'Turn on the alert card')
    }
  ]

  return (
    <div className="@container mx-auto flex w-full max-w-[min(108rem,100%)] flex-col gap-4">
      <Card size="sm">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-primary" aria-hidden />
                <CardTitle>
                  {t('ztc.commandCenter.guide.heroTitle', 'Start with a ready-made setup')}
                </CardTitle>
                <Badge variant="secondary">{t('ztc.brand.name', 'Pelago')}</Badge>
              </div>
              <CardDescription>
                {t(
                  'ztc.commandCenter.guide.heroDesc',
                  'Each card below is a common way to use Pelago. Click its button and Pelago sets it up. You can change or delete it at any time.'
                )}
              </CardDescription>
            </div>
            <Button size="xs" variant="outline" onClick={onOpenWelcome}>
              {t('ztc.commandCenter.guide.replayWelcome', 'Replay Welcome Tour')}
            </Button>
          </div>
        </CardHeader>
      </Card>

      <PelagoCompanyBlueprintsSection
        hostId={hostId}
        target={target}
        bots={bots}
        departments={departments}
        orgReady={orgReady}
        offline={offline}
        onOrgChanged={onOrgChanged}
        onOpenOrgChart={() => onNavigateSection('org')}
      />

      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @6xl:grid-cols-3">
        {items.map((item, idx) => {
          const setUp = setUpState(item.id)
          const isApplied = setUp !== null || appliedIds.includes(item.id)
          const isLast = idx === items.length - 1
          const spanTwo = items.length % 2 === 1 && isLast
          const spanThree = items.length % 3 === 1 && isLast
          const spanClass =
            [
              spanTwo ? '@2xl:col-span-2' : '',
              spanThree ? '@6xl:col-span-3' : spanTwo ? '@6xl:col-span-1' : ''
            ]
              .filter(Boolean)
              .join(' ') || undefined
          return (
            <div key={item.id} className={spanClass}>
              <Card size="sm" className="h-full">
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.icon}
                      <CardTitle>{item.title}</CardTitle>
                      {item.isSample ? (
                        <Badge variant="outline">
                          {t('pelago.playbooks.sampleBadge', 'Sample')}
                        </Badge>
                      ) : null}
                    </div>
                    {isApplied ? (
                      <Badge variant="secondary">
                        <Check className="size-3" aria-hidden />
                        <span>
                          {setUp === null
                            ? t('ztc.commandCenter.guide.applied', 'Done')
                            : setUp.on
                              ? t('pelago.playbooks.on', 'On')
                              : t('pelago.playbooks.off', 'Turned off')}
                        </span>
                      </Badge>
                    ) : null}
                  </div>
                  <CardDescription>{item.desc}</CardDescription>
                </CardHeader>
                <CardContent className="mt-auto">
                  <Button
                    size="xs"
                    variant={isApplied ? 'ghost' : 'outline'}
                    disabled={offline || busyId !== null}
                    onClick={() => (setUp ? setUp.open() : void runScenario(item.id))}
                  >
                    {busyId === item.id ? (
                      <Loader2
                        className="size-3 animate-spin motion-reduce:animate-none"
                        aria-hidden
                      />
                    ) : null}
                    <span>
                      {setUp ? t('pelago.playbooks.view', 'View or change') : item.action}
                    </span>
                  </Button>
                </CardContent>
              </Card>
            </div>
          )
        })}
      </div>
    </div>
  )
}
