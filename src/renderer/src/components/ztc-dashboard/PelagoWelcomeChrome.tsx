// Header step-progress pills and footer navigation controls for Pelago's unified 4-step onboarding wizard.
import { ArrowLeft, ArrowRight, Check, Loader2, Sparkles } from 'lucide-react'
import { navigateFromRail, returnToTerminalView } from '@/components/app-rail/app-rail-navigation'
import {
  isBotOrGroupHomeWorkspace,
  openCodeWorkspaceFromRail
} from '@/components/app-rail/pelago-code-workspace-switch'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { PelagoPrimaryFocus } from './pelago-onboarding-preferences'

export type PelagoWizardStep = 1 | 2 | 3 | 4

/** Navigates after finishing the 4-step onboarding wizard without collapsing an already-open Code sidebar or bypassing Settings discard checks. */
export function navigateAfterPelagoWizard(selected: PelagoPrimaryFocus): void {
  navigateFromRail(() => {
    const state = useAppStore.getState()
    if (state.activeView === 'settings') {
      state.closeSettingsPage()
    }
    const next = useAppStore.getState()
    if (selected === 'code') {
      if (isBotOrGroupHomeWorkspace(next.activeWorktreeId, next.activeWorkspaceExecutionHostId)) {
        openCodeWorkspaceFromRail(useAppStore)
        return
      }
      returnToTerminalView(useAppStore)
      const after = useAppStore.getState()
      after.setSidebarBody('workspaces')
      if (!after.sidebarOpen) {
        after.setSidebarOpen(true)
      }
      return
    }
    next.openZtcDashboardPage(selected === 'team' ? 'org' : 'cards')
  })
}

export function PelagoWelcomeStepPills({
  step,
  busy,
  onSelectStep
}: {
  step: PelagoWizardStep
  busy: boolean
  onSelectStep: (next: PelagoWizardStep) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labels: { id: PelagoWizardStep; label: string }[] = [
    { id: 1, label: t('ztc.onboarding.steps.theme', 'Theme') },
    { id: 2, label: t('ztc.onboarding.steps.models', 'Models') },
    { id: 3, label: t('ztc.onboarding.steps.blueprint', 'Blueprint') },
    { id: 4, label: t('ztc.onboarding.steps.launch', 'Launch') }
  ]
  return (
    <nav
      className="flex flex-wrap items-center gap-1"
      aria-label={t('ztc.onboarding.progressAria', 'Setup progress')}
    >
      {labels.map((item) => {
        const done = item.id < step
        const active = item.id === step
        return (
          <button
            key={item.id}
            type="button"
            disabled={busy}
            aria-current={active ? 'step' : undefined}
            onClick={() => onSelectStep(item.id)}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-3xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
              active
                ? 'border-foreground/45 bg-accent text-accent-foreground ring-1 ring-foreground/15'
                : done
                  ? 'border-border bg-muted/40 text-foreground'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
            )}
          >
            {done ? (
              <>
                <Check className="size-2.5" aria-hidden />
                <span className="sr-only">
                  {t('ztc.onboarding.stepDoneSr', 'Step {{id}} completed:', { id: item.id })}
                </span>
              </>
            ) : (
              <span aria-hidden>{item.id}</span>
            )}
            <span>{item.label}</span>
          </button>
        )
      })}
    </nav>
  )
}

export function PelagoWelcomeWizardFooter({
  step,
  busy,
  primaryCtaLabel,
  onSkipAll,
  onGoToStep,
  onSeedDemoAndEnter,
  onFinish
}: {
  step: PelagoWizardStep
  busy: boolean
  primaryCtaLabel: string
  onSkipAll: () => void
  onGoToStep: (next: PelagoWizardStep) => void
  onSeedDemoAndEnter: () => void
  onFinish: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DialogFooter className="sm:justify-between">
      <div>
        {step > 1 ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => onGoToStep((step - 1) as PelagoWizardStep)}
          >
            <ArrowLeft className="size-3.5" />
            <span>{t('ztc.onboarding.backBtn', 'Back')}</span>
          </Button>
        ) : (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onSkipAll}>
            {t('ztc.onboarding.skipBtn', 'Skip for now')}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {step < 4 ? (
          <>
            {step === 3 ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => onGoToStep(4)}
              >
                {t('ztc.onboarding.skipStepBtn', 'Skip step')}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => onGoToStep((step + 1) as PelagoWizardStep)}
            >
              <span>{t('ztc.onboarding.nextBtn', 'Next')}</span>
              <ArrowRight className="size-3.5" />
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={onSeedDemoAndEnter}
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Sparkles className="size-3.5" />
              )}
              <span>{t('ztc.onboarding.step3.demoAndEnter', 'Load Demo Card & Enter')}</span>
            </Button>
            <Button type="button" size="sm" disabled={busy} onClick={onFinish}>
              {busy ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : null}
              <span>{primaryCtaLabel}</span>
            </Button>
          </>
        )}
      </div>
    </DialogFooter>
  )
}
