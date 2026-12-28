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
import { pickTriageBot } from '../ztc-events/pelago-triage-bot'
import { executePelagoPlaybook, type PelagoPlaybookId } from './pelago-playbook-actions'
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

  const runScenario = async (id: PelagoPlaybookId) => {
    setBusyId(id)
    await runWithFinally(
      async () => {
        try {
          const ok = await executePelagoPlaybook(id, {
            target,
            firstBotId: bots[0]?.id ?? '',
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
              : t('ztc.commandCenter.guide.scenarios.applyFailed', 'Failed to apply playbook.')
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
        '1. Interactive Briefing Metric Card'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.demoCardDesc',
        'Create an interactive Briefing card with KPI sparklines, clickable multi-series charts, and a sortable table.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.demoCardAction', 'Generate Demo Card'),
      isSample: true
    },
    {
      id: 'failure-triage',
      icon: <AlertTriangle className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.failureTriageTitle',
        '2. Auto-Triage Routine/Worker Failures'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.failureTriageDesc',
        'Automatically wake your chosen bot with the failure summary whenever a routine or worker fails.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.failureTriageAction', 'Enable Failure Triage')
    },
    {
      id: 'eval-router',
      icon: <Zap className="size-4 shrink-0 text-ztc-chart-1" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.evalRouterTitle',
        '3. Return-Value Routing (0-Token Chart + Escalation)'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.evalRouterDesc',
        'Append scores to a live chart at zero LLM cost and wake a bot only when result.score < 90.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.evalRouterAction', 'Apply Router + Card'),
      isSample: true
    },
    {
      id: 'shared-brain',
      icon: <Brain className="size-4 shrink-0 text-ztc-chart-2" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.sharedBrainTitle',
        '4. Initialize Shared Team Brain'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.sharedBrainDesc',
        'Write global reply language and team conventions once; every existing and new bot inherits them live.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.sharedBrainAction', 'Seed Shared Memory')
    },
    {
      id: 'git-pr',
      icon: <GitPullRequest className="size-4 shrink-0 text-primary" aria-hidden />,
      title: t('ztc.commandCenter.guide.scenarios.gitPrTitle', '5. Local Git & PR Check Alerts'),
      desc: t(
        'ztc.commandCenter.guide.scenarios.gitPrDesc',
        'No cloud webhook needed: notify your review bot automatically when local PR checks finish failing.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.gitPrAction', 'Enable PR Check Alert')
    },
    {
      id: 'local-webhook',
      icon: <Webhook className="size-4 shrink-0 text-ztc-chart-4" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.localWebhookTitle',
        '6. Cloud-Free Local Webhook'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.localWebhookDesc',
        'Enable the loopback 127.0.0.1 HTTP receiver so local Python scripts and CI jobs stream metrics via curl.'
      ),
      action: t('ztc.commandCenter.guide.scenarios.localWebhookAction', 'Enable & Copy curl')
    },
    {
      id: 'hierarchy-escalation',
      icon: <GitBranch className="size-4 shrink-0 text-ztc-chart-3" aria-hidden />,
      title: t(
        'ztc.commandCenter.guide.scenarios.hierarchyTitle',
        '7. Hierarchy Failure & Stall Escalation Card (0-Token)'
      ),
      desc: t(
        'ztc.commandCenter.guide.scenarios.hierarchyDesc',
        'Record failed, stalled, or escalated subordinate delegations on a 0-token shared Briefing escalation card (direct managers are already notified automatically).'
      ),
      action: t('ztc.commandCenter.guide.scenarios.hierarchyAction', 'Enable Escalation Card')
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
                  {t('ztc.commandCenter.guide.heroTitle', 'Welcome to Pelago Playbooks')}
                </CardTitle>
                <Badge variant="secondary">{t('ztc.brand.name', 'Pelago')}</Badge>
              </div>
              <CardDescription>
                {t(
                  'ztc.commandCenter.guide.heroDesc',
                  'Combine hierarchical AI teams, Shared Brain, live metric cards, and zero-token event-driven automation in minutes. Every playbook below can be applied in one click.'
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
          const isApplied = appliedIds.includes(item.id)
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
                        <span>{t('ztc.commandCenter.guide.applied', 'Applied')}</span>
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
                    onClick={() => void runScenario(item.id)}
                  >
                    {busyId === item.id ? (
                      <Loader2
                        className="size-3 animate-spin motion-reduce:animate-none"
                        aria-hidden
                      />
                    ) : null}
                    <span>{item.action}</span>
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
