// Unified 4-step Pelago AI Company onboarding wizard (Theme -> Models -> Blueprint -> Launch) replacing dual startup modals.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import {
  setPelagoExperienceMode,
  usePelagoExperienceMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useSystemPrefersDark } from '@/hooks/theme/use-system-prefers-dark'
import { useTranslate } from '@/i18n/use-translate'
import { useDetectedAgents } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { useBots } from '@/lib/bot-catalog'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import { providerNeedsApiKey } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import { ownBotHost, useLiveBotHosts } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { usePluginThemes } from '@/store/plugins/appearance/plugin-themes'
import { BOT_NEW_AGENT_PRIORITY, type BotAgent } from '../../../../shared/bot-types'
import {
  getRepoExecutionHostId,
  toRuntimeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import { usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import {
  captureThemeLookSettings,
  type ThemeLookSettings
} from '../onboarding/onboarding-theme-look-settings'
import type { PelagoCompanyBlueprintId } from './pelago-company-blueprints'
import {
  PELAGO_ONBOARDING_VERSION,
  PELAGO_OPEN_WELCOME_EVENT,
  setPelagoPrimaryFocus,
  usePelagoOnboardingPreferences
} from './pelago-onboarding-preferences'
import {
  findBlueprintById,
  PelagoWelcomeBlueprintStep,
  type PelagoBuiltinTerminologyPreset
} from './PelagoWelcomeBlueprintStep'
import {
  PelagoWelcomeStepPills,
  PelagoWelcomeWizardFooter,
  type PelagoWizardStep
} from './PelagoWelcomeChrome'
import { PelagoWelcomeEnvironmentStep } from './PelagoWelcomeEnvironmentStep'
import { PelagoWelcomeLaunchStep } from './PelagoWelcomeLaunchStep'
import { PelagoWelcomeThemeStep, resolveActiveThemeSummaryLabel } from './PelagoWelcomeThemeStep'
import { usePelagoWelcomeActions } from './use-pelago-welcome-actions'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export { PELAGO_ONBOARDING_VERSION }

const TERMINOLOGY_LABEL_KEY: Record<
  PelagoBuiltinTerminologyPreset,
  { key: string; fallback: string }
> = {
  pragmatic: { key: 'ztc.org.terms.presetPragmatic', fallback: 'Pragmatic Tech' },
  corporate: { key: 'ztc.org.terms.presetCorporate', fallback: 'Modern Corporate' },
  alibaba: { key: 'ztc.org.terms.presetAlibaba', fallback: 'Alibaba Classic' },
  advisory: { key: 'ztc.org.terms.presetAdvisory', fallback: 'Advisory Council' }
}

function normalizeWizardStep(raw: unknown): PelagoWizardStep {
  return raw === 2 || raw === 3 || raw === 4 ? raw : 1
}

export function PelagoWelcomeDialog({
  open,
  target,
  step,
  onStepChange,
  onBusyChange,
  onSuspendForChildModal,
  onOpenChange
}: {
  open: boolean
  target?: ZtcCardsRuntimeTarget
  step: PelagoWizardStep
  onStepChange: (next: PelagoWizardStep) => void
  onBusyChange?: (busy: boolean) => void
  onSuspendForChildModal?: () => void
  onOpenChange: (next: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const openModal = useAppStore((s) => s.openModal)
  const repos = useAppStore((s) => s.repos)
  const pluginThemes = usePluginThemes()
  const systemPrefersDark = useSystemPrefersDark()
  const { primaryFocus } = usePelagoOnboardingPreferences()
  const experienceMode = usePelagoExperienceMode()

  const liveHosts = useLiveBotHosts()
  const localHost = ownBotHost()
  const fallbackHost =
    isWebClientLocation() || !liveHosts.some((h) => h.hostId === localHost.hostId)
      ? (liveHosts[0] ?? localHost)
      : localHost
  const resolvedHostId =
    target?.kind === 'environment'
      ? toRuntimeExecutionHostId(target.environmentId)
      : fallbackHost.hostId
  const resolvedTarget: ZtcCardsRuntimeTarget = target ?? fallbackHost.target

  const [themeBaseline, setThemeBaseline] = useState<{
    sessionOpen: boolean
    snapshot: ThemeLookSettings | null
  }>(() => ({
    sessionOpen: open,
    snapshot: open && settings ? captureThemeLookSettings(settings) : null
  }))
  if (open && (!themeBaseline.sessionOpen || (themeBaseline.snapshot === null && settings))) {
    setThemeBaseline({
      sessionOpen: true,
      snapshot: settings ? captureThemeLookSettings(settings) : null
    })
  } else if (!open && themeBaseline.sessionOpen) {
    setThemeBaseline({ sessionOpen: false, snapshot: null })
  }
  const activeThemeBaseline =
    themeBaseline.snapshot ?? (open && settings ? captureThemeLookSettings(settings) : null)

  const detectionTarget = useMemo(
    () =>
      open
        ? resolvedTarget.kind === 'environment'
          ? ({ kind: 'runtime', environmentId: resolvedTarget.environmentId } as const)
          : ({ kind: 'local' } as const)
        : undefined,
    [open, resolvedTarget]
  )
  const detected = useDetectedAgents(detectionTarget, 'all')
  const repoCount = useMemo(
    () => repos.filter((repo) => getRepoExecutionHostId(repo) === resolvedHostId).length,
    [repos, resolvedHostId]
  )
  const allBots = useBots(open)
  const hostBots = useMemo(
    () => allBots.filter((bot) => bot.hostId === resolvedHostId && !bot.paused),
    [allBots, resolvedHostId]
  )
  const chiefBot = useMemo(() => findChiefBot(hostBots, { activeOnly: true }), [hostBots])

  const currentTerms = usePelagoOrgTerminology(undefined, resolvedHostId)
  const defaultChiefLabel = t('ztc.onboarding.step2.defaultChiefName', 'Chief of Staff')
  const [chiefNameOverride, setChiefNameOverride] = useState<string | null>(null)
  const chiefName = chiefNameOverride ?? defaultChiefLabel
  const [selectedBlueprintId, setSelectedBlueprintId] = useState<PelagoCompanyBlueprintId | null>(
    null
  )
  const [terminologyPresetOverride, setTerminologyPresetOverride] =
    useState<PelagoBuiltinTerminologyPreset | null>(null)
  const terminologyPreset: PelagoBuiltinTerminologyPreset =
    terminologyPresetOverride ??
    (currentTerms.preset === 'custom' ? DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET : currentTerms.preset)
  const terminologyDirty = terminologyPresetOverride !== null

  const { providers: fabricProviders } = useModelFabricProviders({
    hostId: resolvedHostId,
    enabled: open && resolvedTarget.kind !== 'environment'
  })
  const hasReadyFabric = fabricProviders.some((p) => p.enabled && !providerNeedsApiKey(p))
  const defaultBotAgent = useMemo<BotAgent | undefined>(() => {
    if (detected.detectedIds && detected.detectedIds.length > 0) {
      const installed = new Set<string>(detected.detectedIds)
      return BOT_NEW_AGENT_PRIORITY.find((agent) => installed.has(agent))
    }
    return hasReadyFabric ? 'pelago-direct' : undefined
  }, [detected.detectedIds, hasReadyFabric])

  const selectedBlueprint = useMemo(
    () => findBlueprintById(selectedBlueprintId),
    [selectedBlueprintId]
  )

  const actions = usePelagoWelcomeActions({
    t,
    resolvedHostId,
    resolvedTarget,
    hostBots,
    chiefBot,
    chiefName,
    defaultChiefName: defaultChiefLabel,
    existingCompanyName: currentTerms.companyName,
    defaultBotAgent,
    primaryFocus,
    selectedBlueprint,
    terminologyPreset,
    terminologyDirty,
    onboardingVersion: PELAGO_ONBOARDING_VERSION,
    onClearBlueprint: () => setSelectedBlueprintId(null),
    onClearTerminologyDirty: () => setTerminologyPresetOverride(null),
    onPersistSeenVersion: (version) =>
      void updateSettings({ pelagoOnboardingSeenVersion: version }),
    onBusyChange,
    onOpenChange
  })

  const goToStep = (next: PelagoWizardStep) => {
    actions.setStepError(null)
    onStepChange(next)
  }

  const subtitle =
    step === 1
      ? t(
          'ztc.onboarding.theme.subtitle',
          'Pick your interface language and visual palette. Changes preview live across the app.'
        )
      : step === 2
        ? t(
            'ztc.onboarding.step1.subtitle',
            'Confirm your detected CLI engines, language, and workflow focus. Every feature stays available regardless of choice.'
          )
        : step === 3
          ? t(
              'ztc.onboarding.blueprint.subtitle',
              'Choose a starter AI company hierarchy and org terminology, or start blank with a single Chief.'
            )
          : t(
              'ztc.onboarding.step3.subtitle',
              'Everything is configured. Pick your starting visual density and jump right in.'
            )

  const themeLabel = resolveActiveThemeSummaryLabel(settings, t, pluginThemes, systemPrefersDark)
  const blueprintLabel = selectedBlueprint
    ? t(selectedBlueprint.titleKey, selectedBlueprint.titleFallback)
    : t('ztc.onboarding.launch.blueprintBlank', 'Blank (1 Chief)')
  const termMeta = TERMINOLOGY_LABEL_KEY[terminologyPreset]
  const terminologyLabel = t(termMeta.key, termMeta.fallback)

  const primaryCtaLabel = selectedBlueprint
    ? t('ztc.onboarding.launch.deployAndEnter', 'Launch Company')
    : primaryFocus === 'code'
      ? t('ztc.onboarding.step3.enterCode', 'Open Code Workbench')
      : primaryFocus === 'team'
        ? t('ztc.onboarding.step3.enterTeam', 'Open Team Space')
        : t('ztc.onboarding.step3.enterHome', 'Enter Pelago Home')

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !actions.busyLockRef.current) {
          actions.markSeenAndClose('dismissed')
        }
      }}
    >
      <DialogContent
        size="form"
        showCloseButton
        scrollable
        busy={actions.busy}
        data-pelago-welcome-wizard=""
        className="sm:max-w-3xl"
      >
        <DialogHeader className="text-left">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <Badge variant="secondary">
              <Sparkles className="size-3" />
              <span>{t('ztc.onboarding.badge4', 'Quick Start · 4 Steps')}</span>
            </Badge>
            <PelagoWelcomeStepPills step={step} busy={actions.busy} onSelectStep={goToStep} />
          </div>
          <DialogTitle>{t('ztc.commandCenter.onboarding.title', 'Welcome to Pelago')}</DialogTitle>
          <DialogDescription>{subtitle}</DialogDescription>
        </DialogHeader>

        {step === 1 ? (
          <PelagoWelcomeThemeStep
            settings={settings}
            baseline={activeThemeBaseline}
            busy={actions.busy}
            onApplySettings={(patch) => void updateSettings(patch)}
            onSelectLanguage={(uiLanguage) => void updateSettings({ uiLanguage })}
          />
        ) : step === 2 ? (
          <PelagoWelcomeEnvironmentStep
            detectedAgents={detected.detectedIds ?? []}
            detectingAgents={detected.isLoading || detected.isRefreshing}
            detectionFailed={detected.detectionFailed}
            onRetryDetect={() => void detected.refresh()}
            uiLanguage={settings?.uiLanguage}
            onSelectLanguage={(uiLanguage) => void updateSettings({ uiLanguage })}
            hideLanguageBar
            focus={primaryFocus}
            onSelectFocus={setPelagoPrimaryFocus}
          />
        ) : step === 3 ? (
          <PelagoWelcomeBlueprintStep
            selectedBlueprintId={selectedBlueprintId}
            onSelectBlueprint={setSelectedBlueprintId}
            terminologyPreset={terminologyPreset}
            onSelectTerminology={(preset) => setTerminologyPresetOverride(preset)}
            busy={actions.busy}
          />
        ) : (
          <PelagoWelcomeLaunchStep
            focus={primaryFocus}
            mode={experienceMode}
            onSelectMode={(next) => setPelagoExperienceMode(next)}
            themeLabel={themeLabel}
            blueprintLabel={blueprintLabel}
            terminologyLabel={terminologyLabel}
            bots={hostBots}
            chiefBot={chiefBot}
            repoCount={repoCount}
            defaultBotAgent={defaultBotAgent}
            chiefName={chiefName}
            onChiefNameChange={(v) => {
              setChiefNameOverride(v)
              actions.clearPendingAndError()
            }}
            busy={actions.busy}
            error={actions.stepError}
            onCreateChief={() => void actions.handleCreateChief()}
            onPromoteChief={(id) => void actions.handlePromoteChief(id)}
            onBrowseTemplates={() => {
              if (onSuspendForChildModal) {
                onSuspendForChildModal()
              } else {
                onOpenChange(false)
              }
              openModal('bot-templates')
            }}
            onAddProject={() => {
              if (onSuspendForChildModal) {
                onSuspendForChildModal()
              } else {
                onOpenChange(false)
              }
              openModal('add-repo', { entryRequest: { hostId: resolvedHostId, kind: 'pick' } })
            }}
          />
        )}

        <PelagoWelcomeWizardFooter
          step={step}
          busy={actions.busy}
          primaryCtaLabel={primaryCtaLabel}
          onSkipAll={() => actions.markSeenAndClose('dismissed')}
          onGoToStep={goToStep}
          onFinish={() => void actions.handleLaunch()}
        />
      </DialogContent>
    </Dialog>
  )
}

export function PelagoAutoWelcomeMount(): React.JSX.Element | null {
  const settings = useAppStore((s) => s.settings)
  const activeModal = useAppStore((s) => s.activeModal)
  const [dismissedLocally, setDismissedLocally] = useState(false)
  const [step, setStep] = useState<PelagoWizardStep>(1)
  const [manual, setManual] = useState<{ open: boolean; target?: ZtcCardsRuntimeTarget }>({
    open: false
  })
  const [suspendedForChild, setSuspendedForChild] = useState(false)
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
      setSuspendedForChild(false)
      setManual({ open: true, target: detail?.target })
    }
    window.addEventListener(PELAGO_OPEN_WELCOME_EVENT, onOpen)
    return () => window.removeEventListener(PELAGO_OPEN_WELCOME_EVENT, onOpen)
  }, [])

  const resumingFromChild = suspendedForChild && activeModal === 'none'
  const autoOpen =
    !dismissedLocally &&
    settings !== null &&
    activeModal === 'none' &&
    settings.pelagoOnboardingSeenVersion !== PELAGO_ONBOARDING_VERSION

  const isOpen = (!suspendedForChild && (manual.open || autoOpen)) || resumingFromChild
  const hasOpened = useLatchedOpen(isOpen)
  if (!hasOpened) {
    return null
  }
  return (
    <PelagoWelcomeDialog
      open={isOpen}
      target={manual.open ? manual.target : undefined}
      step={step}
      onStepChange={setStep}
      onBusyChange={(next) => {
        busyRef.current = next
      }}
      onSuspendForChildModal={() => setSuspendedForChild(true)}
      onOpenChange={(next) => {
        if (!next) {
          setSuspendedForChild(false)
          setManual((prev) => (prev.open ? { open: false } : prev))
          setDismissedLocally(true)
        }
      }}
    />
  )
}
