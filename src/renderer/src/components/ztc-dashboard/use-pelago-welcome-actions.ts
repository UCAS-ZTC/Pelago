// Stateful async launch and Chief setup hook for PelagoWelcomeDialog (<= 300 lines).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import {
  assignPelagoBotOrg,
  savePelagoGovernanceSettings
} from '@/components/pelago-org/pelago-org-client'
import { publishPelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import type { Translate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { OnboardingOutcome } from '../../../../shared/onboarding/onboarding-state-types'
import { applyPelagoCompanyBlueprint } from './pelago-company-blueprint-runner'
import type { PelagoCompanyBlueprint } from './pelago-company-blueprints'
import { setPelagoPrimaryFocus, type PelagoPrimaryFocus } from './pelago-onboarding-preferences'
import {
  closeUpstreamOnboarding,
  ensurePelagoChiefCreated,
  isPendingApprovalResponse,
  type PendingCreatedChief
} from './pelago-welcome-setup-ops'
import type { PelagoBuiltinTerminologyPreset } from './PelagoWelcomeBlueprintStep'
import { navigateAfterPelagoWizard } from './PelagoWelcomeChrome'
import { upsertZtcCard, type ZtcCardsRuntimeTarget } from './ztc-cards-client'
import { buildZtcDemoCardPayload } from './ztc-sample-card'

type WelcomeActionsParams = {
  t: Translate
  resolvedHostId: ExecutionHostId
  resolvedTarget: ZtcCardsRuntimeTarget
  hostBots: readonly Bot[]
  chiefBot: Bot | null
  chiefName: string
  defaultChiefName: string
  existingCompanyName: string
  defaultBotAgent: BotAgent | undefined
  primaryFocus: PelagoPrimaryFocus
  selectedBlueprint: PelagoCompanyBlueprint | null
  terminologyPreset: PelagoBuiltinTerminologyPreset
  terminologyDirty: boolean
  onboardingVersion: string
  onClearBlueprint: () => void
  onClearTerminologyDirty: () => void
  onPersistSeenVersion: (version: string) => void
  onBusyChange?: (busy: boolean) => void
  onOpenChange: (open: boolean) => void
}

export function usePelagoWelcomeActions(params: WelcomeActionsParams) {
  const { t, resolvedHostId, resolvedTarget, hostBots, chiefBot, defaultBotAgent } = params
  const mountedRef = useRef(true)
  const hostIdRef = useRef(resolvedHostId)
  const busyLockRef = useRef(false)
  const pendingCreatedBotRef = useRef<PendingCreatedChief | null>(null)
  const [busy, setBusy] = useState(false)
  const [stepError, setStepError] = useState<string | null>(null)

  useLayoutEffect(() => {
    hostIdRef.current = resolvedHostId
    if (pendingCreatedBotRef.current && pendingCreatedBotRef.current.hostId !== resolvedHostId) {
      pendingCreatedBotRef.current = null
    }
  }, [resolvedHostId])

  useEffect(() => {
    if (chiefBot) {
      pendingCreatedBotRef.current = null
    }
  }, [chiefBot])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const setBusyState = (next: boolean) => {
    busyLockRef.current = next
    if (mountedRef.current) {
      setBusy(next)
    }
    params.onBusyChange?.(next)
  }

  const clearPendingAndError = () => {
    pendingCreatedBotRef.current = null
    setStepError(null)
  }

  const markSeenAndClose = (outcome: OnboardingOutcome = 'dismissed') => {
    clearPendingAndError()
    params.onPersistSeenVersion(params.onboardingVersion)
    closeUpstreamOnboarding(outcome)
    params.onOpenChange(false)
  }

  const reportError = (err: unknown, fallback: string) => {
    const msg = botErrorMessage(err) || (err instanceof Error ? err.message : fallback)
    setStepError(msg)
    toast.error(msg)
  }

  const notifyHostChanged = () => {
    if (!mountedRef.current) {
      return
    }
    const msg = t(
      'ztc.onboarding.launch.hostChanged',
      'Active host changed during setup. Review your selections and retry.'
    )
    setStepError(msg)
    toast.error(msg)
  }

  const runExclusive = async (work: () => Promise<void>) => {
    if (busyLockRef.current) {
      return
    }
    setStepError(null)
    setBusyState(true)
    await runWithFinally(work, () => setBusyState(false))
  }

  const handleCreateChief = () =>
    runExclusive(async () => {
      const startedHost = resolvedHostId
      try {
        const created = await ensurePelagoChiefCreated({
          t,
          hostId: startedHost,
          target: resolvedTarget,
          chiefName: params.chiefName,
          defaultChiefName: params.defaultChiefName,
          defaultBotAgent,
          pendingRef: pendingCreatedBotRef,
          allowFallbackName: false,
          retainUntilLaunchDone: false
        })
        if (mountedRef.current && hostIdRef.current === startedHost) {
          toast.success(
            t('ztc.onboarding.step2.createdToast', 'Created Chief of Staff “{{name}}”.', {
              name: created.name
            })
          )
        }
      } catch (err) {
        if (mountedRef.current && hostIdRef.current === startedHost) {
          reportError(
            err,
            t('ztc.onboarding.step2.createFailed', 'Failed to create Chief of Staff bot.')
          )
        }
      }
    })

  const handlePromoteChief = (botId: string) =>
    runExclusive(async () => {
      const startedHost = resolvedHostId
      try {
        await assignPelagoBotOrg({ botId, role: 'chief' }, resolvedTarget)
        if (mountedRef.current && hostIdRef.current === startedHost) {
          const picked = hostBots.find((b) => b.id === botId)
          toast.success(
            t('ztc.onboarding.step2.promotedToast', 'Assigned “{{name}}” as Chief of Staff.', {
              name: picked?.name ?? botId
            })
          )
        }
      } catch (err) {
        if (mountedRef.current && hostIdRef.current === startedHost) {
          reportError(
            err,
            t('ztc.onboarding.step2.promoteFailed', 'Failed to assign Chief of Staff.')
          )
        }
      }
    })

  const handleLaunch = (seedDemoCard: boolean) =>
    runExclusive(async () => {
      const startedHost = resolvedHostId
      const startedTarget = resolvedTarget
      const isSameHost = () => hostIdRef.current === startedHost
      try {
        if (params.terminologyDirty) {
          const trimmedCompany = params.existingCompanyName.trim()
          const payload = {
            preset: params.terminologyPreset,
            ...(trimmedCompany ? { companyName: trimmedCompany } : {})
          }
          const saveRes = await savePelagoGovernanceSettings(
            { orgTerminology: payload },
            startedTarget
          )
          if (!isSameHost()) {
            notifyHostChanged()
            return
          }
          if (isPendingApprovalResponse(saveRes)) {
            toast.info(
              t(
                'ztc.onboarding.launch.termsPendingApproval',
                'Terminology change queued for approval under current governance policy.'
              )
            )
          } else {
            publishPelagoOrgTerminology(startedHost, payload)
          }
          params.onClearTerminologyDirty()
        }
        if (params.selectedBlueprint && !chiefBot) {
          const created = await ensurePelagoChiefCreated({
            t,
            hostId: startedHost,
            target: startedTarget,
            chiefName: params.chiefName,
            defaultChiefName: params.defaultChiefName,
            defaultBotAgent,
            pendingRef: pendingCreatedBotRef,
            allowFallbackName: true,
            retainUntilLaunchDone: true
          })
          if (!isSameHost()) {
            notifyHostChanged()
            return
          }
          if (created.freshlyCreated) {
            toast.success(
              t('ztc.onboarding.step2.createdToast', 'Created Chief of Staff “{{name}}”.', {
                name: created.name
              })
            )
          }
        }
        if (params.selectedBlueprint) {
          const { createdCount } = await applyPelagoCompanyBlueprint(
            params.selectedBlueprint,
            startedTarget,
            t,
            isSameHost
          )
          if (!isSameHost()) {
            notifyHostChanged()
            return
          }
          if (createdCount > 0) {
            toast.success(
              t('ztc.onboarding.launch.blueprintToast', 'Deployed “{{name}}” ({{count}} units).', {
                name: t(params.selectedBlueprint.titleKey, params.selectedBlueprint.titleFallback),
                count: createdCount
              })
            )
          }
          params.onClearBlueprint()
        }
        if (seedDemoCard) {
          await upsertZtcCard(buildZtcDemoCardPayload(t), startedTarget)
        }
        if (!isSameHost()) {
          notifyHostChanged()
          return
        }
        if (!mountedRef.current) {
          return
        }
        setPelagoPrimaryFocus(params.primaryFocus)
        markSeenAndClose('completed')
        navigateAfterPelagoWizard(seedDemoCard ? 'both' : params.primaryFocus)
      } catch (err) {
        if (mountedRef.current && isSameHost()) {
          reportError(err, t('ztc.onboarding.launch.failed', 'Failed to complete workspace setup.'))
        }
      }
    })

  return {
    busy,
    busyLockRef,
    stepError,
    setStepError,
    clearPendingAndError,
    markSeenAndClose,
    handleCreateChief,
    handlePromoteChief,
    handleLaunch
  }
}
