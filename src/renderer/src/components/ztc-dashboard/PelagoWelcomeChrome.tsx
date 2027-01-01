// Header step-progress pills, footer navigation controls, and child-modal suspend/resume state for Pelago's 4-step onboarding wizard.
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, KeyRound, Loader2, Sparkles } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { navigateFromRail, returnToTerminalView } from '@/components/app-rail/app-rail-navigation'
import {
  isBotOrGroupHomeWorkspace,
  openCodeWorkspaceFromRail
} from '@/components/app-rail/pelago-code-workspace-switch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLanguageReadiness } from '@/i18n/language-readiness'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import {
  PELAGO_ONBOARDING_VERSION,
  PELAGO_OPEN_WELCOME_EVENT,
  type PelagoPrimaryFocus
} from './pelago-onboarding-preferences'
import type { PelagoBuiltinTerminologyPreset } from './PelagoWelcomeBlueprintStep'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export type PelagoWizardStep = 1 | 2 | 3 | 4

export const TERMINOLOGY_LABEL_KEY: Record<
  PelagoBuiltinTerminologyPreset,
  { key: string; fallback: string }
> = {
  pragmatic: { key: 'ztc.org.terms.presetPragmatic', fallback: 'Pragmatic Tech' },
  corporate: { key: 'ztc.org.terms.presetCorporate', fallback: 'Modern Corporate' },
  alibaba: { key: 'ztc.org.terms.presetAlibaba', fallback: 'Alibaba Classic' },
  advisory: { key: 'ztc.org.terms.presetAdvisory', fallback: 'Advisory Council' }
}

export function normalizeWizardStep(raw: unknown): PelagoWizardStep {
  return raw === 2 || raw === 3 || raw === 4 ? raw : 1
}

export function resolvePelagoWelcomeSubtitle(
  step: PelagoWizardStep,
  t: (key: string, fallback: string) => string,
  modelReady = true
): string {
  if (step === 1) {
    return t(
      'ztc.onboarding.theme.subtitle',
      'Pick your interface language and visual palette. Changes preview live across the app.'
    )
  }
  if (step === 2) {
    return t(
      'pelago.onboarding.step2.subtitle',
      'Connect an AI model with an API key, or use Ollama on this computer. Then choose what you will mostly do; you can change it later.'
    )
  }
  if (step === 3) {
    return t(
      'ztc.onboarding.blueprint.subtitle',
      'Choose a ready-made team, or start with one Chief of Staff and add people later.'
    )
  }
  if (!modelReady) {
    return t(
      'pelago.onboarding.step4.missingModelSubtitle',
      'One step left: connect a model, or employees cannot work yet.'
    )
  }
  return t(
    'ztc.onboarding.step3.subtitle',
    'Everything is ready. Choose the view you prefer; you can switch anytime at the bottom left.'
  )
}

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

export function PelagoWelcomeWizardHeader({
  step,
  busy,
  modelReady,
  onSelectStep,
  onConnectModel
}: {
  step: PelagoWizardStep
  busy: boolean
  modelReady: boolean
  onSelectStep: (next: PelagoWizardStep) => void
  onConnectModel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DialogHeader className="shrink-0 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
        <Badge variant="secondary">
          <Sparkles className="size-3" />
          <span>{t('ztc.onboarding.badge4', 'Quick Start · 4 Steps')}</span>
        </Badge>
        <PelagoWelcomeStepPills
          step={step}
          busy={busy}
          modelReady={modelReady}
          onSelectStep={onSelectStep}
        />
      </div>
      <DialogTitle>{t('ztc.commandCenter.onboarding.title', 'Welcome to Pelago')}</DialogTitle>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DialogDescription>{resolvePelagoWelcomeSubtitle(step, t, modelReady)}</DialogDescription>
        {step === 4 && !modelReady ? (
          <Button type="button" size="xs" disabled={busy} onClick={onConnectModel}>
            <KeyRound className="size-3" aria-hidden />
            <span>{t('pelago.onboarding.connectApiKeyOrOllama', 'Connect a model')}</span>
          </Button>
        ) : null}
      </div>
    </DialogHeader>
  )
}

export function PelagoWelcomeStepPills({
  step,
  busy,
  modelReady = true,
  onSelectStep
}: {
  step: PelagoWizardStep
  busy: boolean
  modelReady?: boolean
  onSelectStep: (next: PelagoWizardStep) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labels: { id: PelagoWizardStep; label: string }[] = [
    { id: 1, label: t('ztc.onboarding.steps.theme', 'Theme') },
    { id: 2, label: t('ztc.onboarding.steps.models', 'Models') },
    { id: 3, label: t('ztc.onboarding.steps.blueprint', 'Team') },
    { id: 4, label: t('ztc.onboarding.steps.launch', 'Start') }
  ]
  return (
    <nav
      className="flex flex-wrap items-center gap-1"
      aria-label={t('ztc.onboarding.progressAria', 'Setup progress')}
    >
      {labels.map((item) => {
        const active = item.id === step
        const modelIncomplete = item.id === 2 && !modelReady
        const done = item.id < step && !modelIncomplete
        const notDone = item.id < step && modelIncomplete
        const stepState = active ? 'active' : done ? 'done' : notDone ? 'not-done' : 'upcoming'
        return (
          <button
            key={item.id}
            type="button"
            disabled={busy}
            aria-current={active ? 'step' : undefined}
            data-pelago-welcome-step={item.id}
            data-pelago-welcome-step-state={stepState}
            onClick={() => onSelectStep(item.id)}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-3xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none',
              active
                ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary/25'
                : done
                  ? 'border-border bg-muted/40 text-foreground'
                  : notDone
                    ? 'border-dashed border-status-warning-text/60 bg-background text-muted-foreground hover:text-foreground'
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
            {notDone ? (
              <span className="text-status-warning-text">
                {`· ${t('pelago.onboarding.stepNotDone', 'Not done')}`}
              </span>
            ) : null}
          </button>
        )
      })}
    </nav>
  )
}

export function usePelagoAutoWelcomeState() {
  const { settingsReady, onboardingSeenVersion } = useAppStore(
    useShallow((s) => ({
      settingsReady: s.settings !== null,
      onboardingSeenVersion: s.settings?.pelagoOnboardingSeenVersion ?? null
    }))
  )
  const languageReady = useLanguageReadiness((s) => s.ready)
  const activeModal = useAppStore((s) => s.activeModal)
  const [dismissedLocally, setDismissedLocally] = useState(false)
  const [step, setStep] = useState<PelagoWizardStep>(1)
  const [manual, setManual] = useState<{ open: boolean; target?: ZtcCardsRuntimeTarget }>({
    open: false
  })
  const [suspendedChild, setSuspendedChild] = useState<{
    step: PelagoWizardStep
    sawChild: boolean
  } | null>(null)
  const busyRef = useRef(false)

  useEffect(() => {
    const onOpen = (event: Event) => {
      if (busyRef.current) {
        return
      }
      const detail = (
        event as CustomEvent<{ initialStep?: PelagoWizardStep; target?: ZtcCardsRuntimeTarget }>
      ).detail
      setStep(normalizeWizardStep(detail?.initialStep))
      setSuspendedChild(null)
      setManual({ open: true, target: detail?.target })
    }
    window.addEventListener(PELAGO_OPEN_WELCOME_EVENT, onOpen)
    return () => window.removeEventListener(PELAGO_OPEN_WELCOME_EVENT, onOpen)
  }, [])

  useEffect(() => {
    if (!suspendedChild) {
      return
    }
    if (!suspendedChild.sawChild && activeModal !== 'none') {
      setSuspendedChild((prev) => (prev ? { ...prev, sawChild: true } : null))
      return
    }
    if (suspendedChild.sawChild && activeModal === 'none') {
      const restoreStep = suspendedChild.step
      const timer = window.setTimeout(() => {
        setStep(restoreStep)
        setDismissedLocally(false)
        setSuspendedChild(null)
      }, 0)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [activeModal, suspendedChild])

  const autoOpen =
    !dismissedLocally &&
    settingsReady &&
    languageReady &&
    activeModal === 'none' &&
    onboardingSeenVersion !== PELAGO_ONBOARDING_VERSION

  return {
    isOpen: suspendedChild === null && (manual.open || autoOpen),
    target: manual.open ? manual.target : undefined,
    step,
    setStep,
    setBusy: (next: boolean) => {
      busyRef.current = next
    },
    suspendForChildModal: (savedStep: PelagoWizardStep) =>
      setSuspendedChild({ step: savedStep, sawChild: false }),
    handleOpenChange: (next: boolean) => {
      if (!next) {
        setSuspendedChild(null)
        setManual((prev) => (prev.open ? { open: false } : prev))
        setDismissedLocally(true)
      }
    }
  }
}

export function PelagoWelcomeWizardFooter({
  step,
  busy,
  primaryCtaLabel,
  onSkipAll,
  onSkipStep,
  onGoToStep,
  onFinish
}: {
  step: PelagoWizardStep
  busy: boolean
  primaryCtaLabel: string
  onSkipAll: () => void
  onSkipStep?: () => void
  onGoToStep: (next: PelagoWizardStep) => void
  onFinish: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DialogFooter
      start={
        step > 1 ? (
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
        )
      }
    >
      {step < 4 ? (
        <>
          {step === 3 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => (onSkipStep ? onSkipStep() : onGoToStep(4))}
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
        <Button type="button" size="sm" disabled={busy} onClick={onFinish}>
          {busy ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : null}
          <span>{primaryCtaLabel}</span>
        </Button>
      )}
    </DialogFooter>
  )
}
