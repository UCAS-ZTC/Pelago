// Compact, permanently dismissible 3-step live quick-start strip shown on Pelago Home until finished or dismissed.
import { CheckCircle2, Compass, Crown, Sparkles, X, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import {
  setPelagoQuickStartDismissed,
  usePelagoOnboardingPreferences
} from './pelago-onboarding-preferences'

export function PelagoQuickStartStrip({
  hostId,
  hasChief,
  hasCards,
  hasActiveRule,
  seedingDemo,
  onOpenChiefSetup,
  onSeedDemoCard,
  onNavigateSection
}: {
  hostId?: string
  hasChief: boolean
  hasCards: boolean
  hasActiveRule: boolean
  seedingDemo: boolean
  onOpenChiefSetup: () => void
  onSeedDemoCard: () => void
  onNavigateSection: (section: ZtcDashboardSection) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const { quickStartDismissed } = usePelagoOnboardingPreferences()

  if (quickStartDismissed) {
    return null
  }

  const steps = [
    {
      id: 'chief',
      done: hasChief,
      icon: Crown,
      label: t('ztc.quickStart.stepChief', 'Set up {{label}}', { label: terms.chiefLabel }),
      onClick: hasChief ? () => onNavigateSection('org') : onOpenChiefSetup
    },
    {
      id: 'card',
      done: hasCards,
      icon: Sparkles,
      label: t('ztc.quickStart.stepCard', 'Create a live card'),
      disabled: !hasCards && seedingDemo,
      onClick: hasCards ? () => onNavigateSection('guide') : onSeedDemoCard
    },
    {
      id: 'rule',
      done: hasActiveRule,
      icon: Zap,
      label: t('ztc.quickStart.stepRule', 'Enable an event rule'),
      onClick: () => onNavigateSection('events')
    }
  ]

  const doneCount = steps.filter((s) => s.done).length
  const allDone = doneCount === steps.length

  return (
    <div
      data-pelago-quickstart-strip=""
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-1.5"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1.5 pr-1 text-2xs font-medium text-muted-foreground">
          <Compass className="size-3.5 text-primary" aria-hidden />
          <span>
            {allDone
              ? t('ztc.quickStart.allDone', 'Quick start complete (3/3)')
              : t('ztc.quickStart.progress', 'Quick start · {{done}}/3', { done: doneCount })}
          </span>
        </span>
        {steps.map((step, index) => {
          const Icon = step.icon
          return (
            <button
              key={step.id}
              type="button"
              disabled={step.disabled}
              onClick={step.onClick}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-2xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none',
                step.done
                  ? 'border-border/70 bg-muted/40 text-muted-foreground hover:text-foreground'
                  : 'border-border bg-background text-foreground hover:bg-accent'
              )}
            >
              {step.done ? (
                <CheckCircle2 className="size-3 shrink-0 text-ztc-chart-2" aria-hidden />
              ) : (
                <span
                  aria-hidden
                  className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-semibold text-foreground"
                >
                  {index + 1}
                </span>
              )}
              <Icon className="size-3 shrink-0" aria-hidden />
              <span>{step.label}</span>
              <span className="sr-only">
                {step.done
                  ? t('ztc.quickStart.statusDoneSr', '(completed)')
                  : t('ztc.quickStart.statusPendingSr', '(step {{num}}, pending)', {
                      num: index + 1
                    })}
              </span>
            </button>
          )
        })}
      </div>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="ml-auto"
        onClick={() => setPelagoQuickStartDismissed(true)}
        aria-label={t('ztc.quickStart.dismissAria', 'Dismiss quick-start bar permanently')}
      >
        <X className="size-3" />
        <span>
          {allDone
            ? t('ztc.quickStart.finishHide', 'Done')
            : t('ztc.quickStart.dismiss', 'Dismiss')}
        </span>
      </Button>
    </div>
  )
}
