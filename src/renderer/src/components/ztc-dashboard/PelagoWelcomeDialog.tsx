// Unified 4-step Pelago AI Company onboarding wizard (Theme -> Models -> Blueprint -> Launch) replacing dual startup modals.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  setPelagoExperienceMode,
  usePelagoExperienceMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useSystemPrefersDark } from '@/hooks/theme/use-system-prefers-dark'
import { useTranslate } from '@/i18n/use-translate'
import { useDetectedAgents } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { useBots } from '@/lib/bot-catalog'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import { ownBotHost, useLiveBotHosts } from '@/lib/bot-hosts'
import {
  isModelFabricProviderReady,
  isModelFabricReady
} from '@/pelago-shell/pelago-ide-agent-readiness'
import { useAppStore } from '@/store/index'
import { usePluginThemes } from '@/store/plugins/appearance/plugin-themes'
import {
  countUserAddedHostRepos,
  filterWelcomeInstalledAgents,
  resolveWelcomeDefaultBotAgent
} from './pelago-welcome-default-agent'
import { resetPelagoWelcomeActivationOptions } from './pelago-welcome-starter-options'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET,
  getPresetOrgTerminology
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import { usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import {
  captureThemeLookSettings,
  type ThemeLookSettings
} from '../onboarding/onboarding-theme-look-settings'
import type { PelagoCompanyBlueprintId } from './pelago-company-blueprints'
import {
  PELAGO_ONBOARDING_VERSION,
  setPelagoPrimaryFocus,
  usePelagoOnboardingPreferences
} from './pelago-onboarding-preferences'
import {
  findBlueprintById,
  PelagoWelcomeBlueprintStep,
  type PelagoBuiltinTerminologyPreset
} from './PelagoWelcomeBlueprintStep'
import {
  PelagoWelcomeWizardFooter,
  PelagoWelcomeWizardHeader,
  TERMINOLOGY_LABEL_KEY,
  usePelagoAutoWelcomeState,
  type PelagoWizardStep
} from './PelagoWelcomeChrome'
import { PelagoWelcomeEnvironmentStep } from './PelagoWelcomeEnvironmentStep'
import { PelagoWelcomeLaunchStep } from './PelagoWelcomeLaunchStep'
import { PelagoWelcomeModelConnect } from './PelagoWelcomeModelConnect'
import { PelagoWelcomeThemeStep, resolveActiveThemeSummaryLabel } from './PelagoWelcomeThemeStep'
import { usePelagoWelcomeActions } from './use-pelago-welcome-actions'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export { PELAGO_ONBOARDING_VERSION }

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
  onSuspendForChildModal?: (step: PelagoWizardStep) => void
  onOpenChange: (next: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const openModal = useAppStore((s) => s.openModal)
  const repos = useAppStore((s) => s.repos)
  const pluginThemes = usePluginThemes()
  const systemPrefersDark = useSystemPrefersDark()
  const { primaryFocus } = usePelagoOnboardingPreferences()
  const experienceMode = usePelagoExperienceMode()
  const suspendingForChildRef = useRef(false)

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

  useEffect(() => {
    if (open) {
      suspendingForChildRef.current = false
    } else if (!suspendingForChildRef.current) {
      resetPelagoWelcomeActivationOptions()
    }
  }, [open, resolvedHostId])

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
  const installedAgents = useMemo(
    () => filterWelcomeInstalledAgents(detected.detectedIds, settings),
    [detected.detectedIds, settings]
  )
  const repoCount = useMemo(
    () => countUserAddedHostRepos(repos, resolvedHostId),
    [repos, resolvedHostId]
  )
  const allBots = useBots(open)
  const hostBots = useMemo(
    () => allBots.filter((bot) => bot.hostId === resolvedHostId && !bot.paused),
    [allBots, resolvedHostId]
  )
  const chiefBot = useMemo(() => findChiefBot(hostBots, { activeOnly: true }), [hostBots])

  const currentTerms = usePelagoOrgTerminology(undefined, resolvedHostId)
  const [selectedBlueprintId, setSelectedBlueprintId] = useState<PelagoCompanyBlueprintId | null>(
    null
  )
  const [terminologyPresetOverride, setTerminologyPresetOverride] =
    useState<PelagoBuiltinTerminologyPreset | null>(null)
  const terminologyPreset: PelagoBuiltinTerminologyPreset =
    terminologyPresetOverride ??
    (currentTerms.preset === 'custom' ? DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET : currentTerms.preset)
  const terminologyDirty = terminologyPresetOverride !== null
  const previewTerms = useMemo(
    () => (terminologyDirty ? getPresetOrgTerminology(terminologyPreset, locale) : currentTerms),
    [currentTerms, locale, terminologyDirty, terminologyPreset]
  )
  const defaultChiefLabel =
    previewTerms.chiefLabel || t('ztc.onboarding.step2.defaultChiefName', 'Chief of Staff')
  const [chiefNameOverride, setChiefNameOverride] = useState<string | null>(null)
  const chiefName = chiefNameOverride ?? defaultChiefLabel

  const {
    providers: fabricProviders,
    routeGroups: fabricRouteGroups,
    reload: reloadFabricProviders
  } = useModelFabricProviders({
    hostId: resolvedHostId,
    target: resolvedTarget,
    enabled: open
  })
  const fabricProviderIds = useMemo(
    () => new Set(fabricProviders.map((p) => p.id)),
    [fabricProviders]
  )
  const [addFabricOpen, setAddFabricOpen] = useState(false)
  const hasReadyFabric = isModelFabricReady(fabricProviders, fabricRouteGroups)
  const hasReadyModel = hasReadyFabric || installedAgents.length > 0
  const readyServiceLabel =
    fabricProviders.find(isModelFabricProviderReady)?.label ??
    (hasReadyFabric ? (fabricProviders.find((p) => p.enabled)?.label ?? null) : null)
  const defaultBotAgent = useMemo(
    () => resolveWelcomeDefaultBotAgent(installedAgents, settings),
    [installedAgents, settings]
  )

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

  const themeLabel = resolveActiveThemeSummaryLabel(settings, t, pluginThemes, systemPrefersDark)
  const blueprintLabel = selectedBlueprint
    ? t(selectedBlueprint.titleKey, selectedBlueprint.titleFallback)
    : t('ztc.onboarding.launch.blueprintBlankNamed', 'Blank (1 {{chief}})', {
        chief: previewTerms.chiefLabel
      })
  const termMeta = TERMINOLOGY_LABEL_KEY[terminologyPreset]
  const terminologyLabel = t(termMeta.key, termMeta.fallback)

  const suspendAndOpenChild = (openChild: () => void) => {
    if (onSuspendForChildModal) {
      suspendingForChildRef.current = true
      onSuspendForChildModal(step)
      // Defer opening the child modal so Radix finishes closing this dialog before the child steals focus.
      window.setTimeout(openChild, 0)
    } else {
      onOpenChange(false)
      openChild()
    }
  }

  const primaryCtaLabel = selectedBlueprint
    ? t('ztc.onboarding.launch.deployAndEnter', 'Launch Company')
    : primaryFocus === 'code'
      ? t('ztc.onboarding.step3.enterCode', 'Open Code Workbench')
      : primaryFocus === 'team'
        ? t('ztc.onboarding.step3.enterTeam', 'Open Team Space')
        : t('ztc.onboarding.step3.enterHome', 'Start using Pelago')

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !actions.busyLockRef.current && !suspendingForChildRef.current) {
          actions.markSeenAndClose('dismissed')
        }
      }}
    >
      <DialogContent
        size="form"
        showCloseButton
        busy={actions.busy}
        // Coming back from the browser with a copied key often starts with a click beside the guide.
        onInteractOutside={(event) => event.preventDefault()}
        data-pelago-welcome-wizard=""
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-3xl"
      >
        <PelagoWelcomeWizardHeader
          step={step}
          busy={actions.busy}
          modelReady={hasReadyModel}
          onSelectStep={goToStep}
          onConnectModel={() => setAddFabricOpen(true)}
        />

        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto pr-1">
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
            detectedAgents={installedAgents}
            detectingAgents={detected.isLoading || detected.isRefreshing}
            detectionFailed={detected.detectionFailed}
            onRetryDetect={() => void detected.refresh()}
            uiLanguage={settings?.uiLanguage}
            onSelectLanguage={(uiLanguage) => void updateSettings({ uiLanguage })}
            hideLanguageBar
            focus={primaryFocus}
            onSelectFocus={setPelagoPrimaryFocus}
            hasReadyFabric={hasReadyFabric}
            fabricProviderIds={fabricProviderIds}
            fabricTarget={resolvedTarget}
            onConnectModel={() => setAddFabricOpen(true)}
            onFabricProviderAdded={() => {
              reloadFabricProviders()
              void detected.refresh()
            }}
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
            selectedBlueprintId={selectedBlueprint?.id ?? null}
            hasReadyFabric={hasReadyFabric !== false}
            hostId={resolvedHostId}
            terminologyLabel={terminologyLabel}
            chiefLabel={previewTerms.chiefLabel}
            bots={hostBots}
            chiefBot={chiefBot}
            repoCount={repoCount}
            defaultBotAgent={defaultBotAgent}
            modelServiceLabel={readyServiceLabel}
            chiefName={chiefName}
            onChiefNameChange={(v) => {
              setChiefNameOverride(v)
              actions.clearPendingAndError()
            }}
            busy={actions.busy}
            error={actions.stepError}
            onCreateChief={() => void actions.handleCreateChief()}
            onPromoteChief={(id) => void actions.handlePromoteChief(id)}
            onBrowseTemplates={() => suspendAndOpenChild(() => openModal('bot-templates'))}
            onAddProject={() =>
              suspendAndOpenChild(() =>
                openModal('add-repo', {
                  entryRequest: { id: Date.now(), hostId: resolvedHostId, kind: 'open' }
                })
              )
            }
          />
          )}
        </div>

        <div className="shrink-0">
          <PelagoWelcomeWizardFooter
            step={step}
            busy={actions.busy}
            primaryCtaLabel={primaryCtaLabel}
            onSkipAll={() => actions.markSeenAndClose('dismissed')}
            onSkipStep={() => {
              setSelectedBlueprintId(null)
              goToStep(4)
            }}
            onGoToStep={goToStep}
            onFinish={() => void actions.handleLaunch()}
          />
        </div>
        <PelagoWelcomeModelConnect
          open={open && addFabricOpen}
          onOpenChange={setAddFabricOpen}
          existingIds={fabricProviderIds}
          target={resolvedTarget}
          onChanged={() => {
            reloadFabricProviders()
            void detected.refresh()
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

export function PelagoAutoWelcomeMount(): React.JSX.Element | null {
  const auto = usePelagoAutoWelcomeState()
  const hasOpened = useLatchedOpen(auto.isOpen)
  if (!hasOpened) {
    return null
  }
  return (
    <PelagoWelcomeDialog
      open={auto.isOpen}
      target={auto.target}
      step={auto.step}
      onStepChange={auto.setStep}
      onBusyChange={auto.setBusy}
      onSuspendForChildModal={auto.suspendForChildModal}
      onOpenChange={auto.handleOpenChange}
    />
  )
}
