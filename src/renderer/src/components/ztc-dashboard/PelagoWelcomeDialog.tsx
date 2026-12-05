// Unified 3-step contextual Pelago onboarding wizard (Environment & Focus -> Chief/Project -> Ready) with single global mount.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import {
  setPelagoExperienceMode,
  usePelagoExperienceMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { assignPelagoBotOrg } from '@/components/pelago-org/pelago-org-client'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useDetectedAgents } from '@/lib/agent-session/launch/inventory/useDetectedAgents'
import { createBot, useBots } from '@/lib/bot-catalog'
import { ownBotHost, useLiveBotHosts } from '@/lib/bot-hosts'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import {
  BOT_NEW_AGENT_PRIORITY,
  NewBotNameSchema,
  type BotAgent
} from '../../../../shared/bot-types'
import {
  getRepoExecutionHostId,
  toRuntimeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  PELAGO_OPEN_WELCOME_EVENT,
  setPelagoPrimaryFocus,
  usePelagoOnboardingPreferences
} from './pelago-onboarding-preferences'
import {
  navigateAfterPelagoWizard,
  PelagoWelcomeStepPills,
  PelagoWelcomeWizardFooter,
  type PelagoWizardStep
} from './PelagoWelcomeChrome'
import { PelagoWelcomeEnvironmentStep } from './PelagoWelcomeEnvironmentStep'
import { PelagoWelcomeChiefStep, PelagoWelcomeReadyStep } from './PelagoWelcomeSetupSteps'
import { upsertZtcCard, type ZtcCardsRuntimeTarget } from './ztc-cards-client'
import { buildZtcDemoCardPayload } from './ztc-sample-card'

export const PELAGO_ONBOARDING_VERSION = '2.0'

export function PelagoWelcomeDialog({
  open,
  target,
  step,
  onStepChange,
  onBusyChange,
  onOpenChange
}: {
  open: boolean
  target?: ZtcCardsRuntimeTarget
  step: PelagoWizardStep
  onStepChange: (next: PelagoWizardStep) => void
  onBusyChange?: (busy: boolean) => void
  onOpenChange: (next: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const openModal = useAppStore((s) => s.openModal)
  const repos = useAppStore((s) => s.repos)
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

  const defaultChiefLabel = t('ztc.onboarding.step2.defaultChiefName', 'Chief of Staff')
  const [chiefNameOverride, setChiefNameOverride] = useState<string | null>(null)
  const chiefName = chiefNameOverride ?? defaultChiefLabel
  const [busy, setBusy] = useState(false)
  const [stepError, setStepError] = useState<string | null>(null)
  const pendingCreatedBotRef = useRef<{ id: string; name: string } | null>(null)

  const setBusyState = (next: boolean) => {
    setBusy(next)
    onBusyChange?.(next)
  }

  const defaultBotAgent = useMemo<BotAgent | undefined>(() => {
    if (!detected.detectedIds || detected.detectedIds.length === 0) {
      return undefined
    }
    const installed = new Set<string>(detected.detectedIds)
    return BOT_NEW_AGENT_PRIORITY.find((agent) => installed.has(agent))
  }, [detected.detectedIds])

  const markSeenAndClose = () => {
    pendingCreatedBotRef.current = null
    setStepError(null)
    void updateSettings({ pelagoOnboardingSeenVersion: PELAGO_ONBOARDING_VERSION })
    onOpenChange(false)
  }

  const goToStep = (next: PelagoWizardStep) => {
    setStepError(null)
    onStepChange(next)
  }

  const handleFinish = () => {
    setPelagoPrimaryFocus(primaryFocus)
    markSeenAndClose()
    navigateAfterPelagoWizard(primaryFocus)
  }

  const handleCreateChief = async () => {
    const parsed = NewBotNameSchema.safeParse(chiefName)
    if (!parsed.success) {
      setStepError(
        parsed.error.issues[0]?.message ??
          t('ztc.onboarding.step2.createFailed', 'Failed to create Chief of Staff bot.')
      )
      return
    }
    const chiefTitle = t('ztc.onboarding.step2.defaultChiefTitle', 'Chief of Staff')
    setStepError(null)
    setBusyState(true)
    await runWithFinally(
      async () => {
        try {
          let created = pendingCreatedBotRef.current
          if (!created || created.name !== parsed.data) {
            const bot = await createBot(resolvedHostId, {
              name: parsed.data,
              ...(defaultBotAgent ? { agent: defaultBotAgent } : {}),
              org: { role: 'chief', title: chiefTitle }
            })
            created = { id: bot.id, name: bot.name }
            if (bot.org?.role !== 'chief') {
              pendingCreatedBotRef.current = created
              await assignPelagoBotOrg(
                { botId: created.id, role: 'chief', title: chiefTitle },
                resolvedTarget
              )
            }
          } else {
            await assignPelagoBotOrg(
              { botId: created.id, role: 'chief', title: chiefTitle },
              resolvedTarget
            )
          }
          pendingCreatedBotRef.current = null
          toast.success(
            t('ztc.onboarding.step2.createdToast', 'Created Chief of Staff “{{name}}”.', {
              name: created.name
            })
          )
        } catch (err) {
          const msg =
            botErrorMessage(err) ||
            t('ztc.onboarding.step2.createFailed', 'Failed to create Chief of Staff bot.')
          setStepError(msg)
          toast.error(msg)
        }
      },
      () => setBusyState(false)
    )
  }

  const handlePromoteChief = async (botId: string) => {
    setStepError(null)
    setBusyState(true)
    await runWithFinally(
      async () => {
        try {
          await assignPelagoBotOrg({ botId, role: 'chief' }, resolvedTarget)
          const picked = hostBots.find((b) => b.id === botId)
          toast.success(
            t('ztc.onboarding.step2.promotedToast', 'Assigned “{{name}}” as Chief of Staff.', {
              name: picked?.name ?? botId
            })
          )
        } catch (err) {
          const msg =
            botErrorMessage(err) ||
            t('ztc.onboarding.step2.promoteFailed', 'Failed to assign Chief of Staff.')
          setStepError(msg)
          toast.error(msg)
        }
      },
      () => setBusyState(false)
    )
  }

  const handleSeedDemoAndEnter = async () => {
    setBusyState(true)
    await runWithFinally(
      async () => {
        try {
          await upsertZtcCard(buildZtcDemoCardPayload(t), resolvedTarget)
          markSeenAndClose()
          navigateAfterPelagoWizard('both')
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.commandCenter.loadDemoFailed', 'Failed to load demo card.')
          )
        }
      },
      () => setBusyState(false)
    )
  }

  const subtitle =
    step === 1
      ? t(
          'ztc.onboarding.step1.subtitle',
          'Confirm your detected CLI engines, language, and workflow focus. Every feature stays available regardless of choice.'
        )
      : step === 2
        ? t(
            'ztc.onboarding.step2.subtitle',
            'Spin up your first Chief of Staff bot in seconds, or open a project folder. You can skip and configure this later.'
          )
        : t(
            'ztc.onboarding.step3.subtitle',
            'Everything is configured. Pick your starting visual density and jump right in.'
          )

  const primaryCtaLabel =
    primaryFocus === 'code'
      ? t('ztc.onboarding.step3.enterCode', 'Open Code Workbench')
      : primaryFocus === 'team'
        ? t('ztc.onboarding.step3.enterTeam', 'Open Team Space')
        : t('ztc.onboarding.step3.enterHome', 'Enter Pelago Home')

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) {
          markSeenAndClose()
        }
      }}
    >
      <DialogContent scrollable busy={busy} data-pelago-welcome-wizard="" className="sm:max-w-2xl">
        <DialogHeader className="text-left">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <Badge variant="secondary">
              <Sparkles className="size-3" />
              <span>{t('ztc.onboarding.badge', 'Quick Start · 3 Steps')}</span>
            </Badge>
            <PelagoWelcomeStepPills step={step} busy={busy} onSelectStep={goToStep} />
          </div>
          <DialogTitle>{t('ztc.commandCenter.onboarding.title', 'Welcome to Pelago')}</DialogTitle>
          <DialogDescription>{subtitle}</DialogDescription>
        </DialogHeader>

        {step === 1 ? (
          <PelagoWelcomeEnvironmentStep
            detectedAgents={detected.detectedIds ?? []}
            detectingAgents={detected.isLoading || detected.isRefreshing}
            detectionFailed={detected.detectionFailed}
            onRetryDetect={() => void detected.refresh()}
            uiLanguage={settings?.uiLanguage}
            onSelectLanguage={(uiLanguage) => void updateSettings({ uiLanguage })}
            focus={primaryFocus}
            onSelectFocus={setPelagoPrimaryFocus}
          />
        ) : step === 2 ? (
          <PelagoWelcomeChiefStep
            focus={primaryFocus}
            bots={hostBots}
            chiefBot={chiefBot}
            repoCount={repoCount}
            defaultBotAgent={defaultBotAgent}
            chiefName={chiefName}
            onChiefNameChange={(v) => {
              setChiefNameOverride(v)
              pendingCreatedBotRef.current = null
              setStepError(null)
            }}
            busy={busy}
            error={stepError}
            onCreateChief={() => void handleCreateChief()}
            onPromoteChief={(id) => void handlePromoteChief(id)}
            onBrowseTemplates={() => {
              onOpenChange(false)
              openModal('bot-templates')
            }}
            onAddProject={() => {
              onOpenChange(false)
              openModal('add-repo', { entryRequest: { hostId: resolvedHostId, kind: 'pick' } })
            }}
          />
        ) : (
          <PelagoWelcomeReadyStep
            focus={primaryFocus}
            mode={experienceMode}
            onSelectMode={(next) => setPelagoExperienceMode(next)}
            chiefName={chiefBot?.name ?? null}
            repoCount={repoCount}
          />
        )}

        <PelagoWelcomeWizardFooter
          step={step}
          busy={busy}
          primaryCtaLabel={primaryCtaLabel}
          onSkipAll={markSeenAndClose}
          onGoToStep={goToStep}
          onSeedDemoAndEnter={() => void handleSeedDemoAndEnter()}
          onFinish={handleFinish}
        />
      </DialogContent>
    </Dialog>
  )
}

export function PelagoAutoWelcomeMount(): React.JSX.Element | null {
  const settings = useAppStore((s) => s.settings)
  const activeModal = useAppStore((s) => s.activeModal)
  const onboardingVisible = useAppStore((s) => s.contextualToursOnboardingVisible)
  const [dismissedLocally, setDismissedLocally] = useState(false)
  const [step, setStep] = useState<PelagoWizardStep>(1)
  const [manual, setManual] = useState<{ open: boolean; target?: ZtcCardsRuntimeTarget }>({
    open: false
  })
  const busyRef = useRef(false)

  useEffect(() => {
    const onOpen = (event: Event) => {
      if (busyRef.current || useAppStore.getState().contextualToursOnboardingVisible) {
        return
      }
      const detail = (
        event as CustomEvent<{ initialStep?: PelagoWizardStep; target?: ZtcCardsRuntimeTarget }>
      ).detail
      setStep(detail?.initialStep === 2 || detail?.initialStep === 3 ? detail.initialStep : 1)
      setManual({ open: true, target: detail?.target })
    }
    window.addEventListener(PELAGO_OPEN_WELCOME_EVENT, onOpen)
    return () => window.removeEventListener(PELAGO_OPEN_WELCOME_EVENT, onOpen)
  }, [])

  const autoOpen =
    !dismissedLocally &&
    settings !== null &&
    !onboardingVisible &&
    activeModal === 'none' &&
    settings.pelagoOnboardingSeenVersion !== PELAGO_ONBOARDING_VERSION

  const isOpen = !onboardingVisible && (manual.open || autoOpen)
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
      onOpenChange={(next) => {
        if (!next) {
          setManual((prev) => (prev.open ? { open: false } : prev))
          setDismissedLocally(true)
        }
      }}
    />
  )
}
