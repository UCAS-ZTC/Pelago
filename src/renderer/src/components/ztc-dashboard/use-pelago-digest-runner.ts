// Per-host React hook coordinating zero-token digest generation, manual Chief review drafts, and routine scheduling.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { savePelagoGovernanceSettings } from '../pelago-org/pelago-org-client'
import type { PelagoOperatingDigestMode } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import {
  PELAGO_DIGEST_CARD_IDS,
  type PelagoDigestPeriod
} from '../../../../shared/ztc-bots/pelago-operating-digest'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import {
  buildPelagoDigestSummaryForChief,
  fetchDigestHostTelemetry,
  generatePelagoOperatingDigestCard,
  openPelagoDigestRoutineScheduler
} from './pelago-digest-actions'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function usePelagoDigestRunner({
  hostId,
  target,
  offline,
  orgReady,
  eventsError,
  cards,
  bots,
  chiefBot,
  delegations,
  pendingProposalCount,
  rules,
  digestMode = 'ai',
  onRefreshCards,
  onRefreshOrg
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  orgReady: boolean
  eventsError: string | null
  cards: readonly ZtcCardRecord[]
  bots: readonly Bot[]
  chiefBot: Bot | null
  delegations: readonly PelagoDelegationRecord[]
  pendingProposalCount: number
  rules: readonly ZtcEventRule[]
  digestMode?: PelagoOperatingDigestMode
  onRefreshCards: () => Promise<void>
  onRefreshOrg?: () => Promise<void>
}): {
  digestBusy: boolean
  digestUnavailable: boolean
  digestMode: PelagoOperatingDigestMode
  savingDigestMode: boolean
  handleSetDigestMode: (mode: PelagoOperatingDigestMode) => void
  handleGenerateDigest: (
    period: PelagoDigestPeriod,
    pinned: boolean,
    explicitPin?: boolean,
    modeOverride?: PelagoOperatingDigestMode
  ) => void
  handleAskChiefDigest: (period: PelagoDigestPeriod) => void
  handleScheduleDigestRoutine: (period: PelagoDigestPeriod) => void
} {
  const t = useTranslate()
  const mountedRef = useRef(true)
  const hostIdRef = useRef(hostId)
  const busyHostsRef = useRef(new Set<string>())
  const savingModeHostsRef = useRef(new Set<string>())
  const [busyHostIds, setBusyHostIds] = useState<readonly string[]>([])
  const [savingModeHostIds, setSavingModeHostIds] = useState<readonly string[]>([])
  const [optimisticModeByHost, setOptimisticModeByHost] = useState<
    Readonly<Record<string, { mode: PelagoOperatingDigestMode; serverAtSave: PelagoOperatingDigestMode }>>
  >({})
  useLayoutEffect(() => {
    hostIdRef.current = hostId
  }, [hostId])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const isStillActive = (startedHost: string) =>
    mountedRef.current && hostIdRef.current === startedHost

  const optimisticEntry = optimisticModeByHost[hostId]
  const effectiveDigestMode: PelagoOperatingDigestMode =
    optimisticEntry && optimisticEntry.serverAtSave === digestMode
      ? optimisticEntry.mode
      : digestMode

  const digestUnavailable = offline || !orgReady || eventsError !== null

  const clearOptimisticHost = (targetHost: string) => {
    if (!mountedRef.current) { return }
    setOptimisticModeByHost((prev) => {
      if (!(targetHost in prev)) { return prev }
      const next = { ...prev }
      delete next[targetHost]
      return next
    })
  }

  const handleSetDigestMode = (mode: PelagoOperatingDigestMode) => {
    const startedHost = hostId
    if (savingModeHostsRef.current.has(startedHost) || offline || !orgReady || mode === effectiveDigestMode) {
      return
    }
    savingModeHostsRef.current.add(startedHost)
    setSavingModeHostIds((prev) => (prev.includes(startedHost) ? prev : [...prev, startedHost]))
    setOptimisticModeByHost((prev) => ({ ...prev, [startedHost]: { mode, serverAtSave: digestMode } }))
    void runWithFinally(
      async () => {
        try {
          await savePelagoGovernanceSettings({ operatingDigestMode: mode }, target)
          if (isStillActive(startedHost)) {
            await onRefreshOrg?.().catch(() => undefined)
            clearOptimisticHost(startedHost)
            toast.success(
              mode === 'ai'
                ? t('pelago.digest.modeSwitchedAi', 'Switched operating briefings to AI Executive Briefing (Desktop & IM).')
                : t('pelago.digest.modeSwitchedZero', 'Briefings on the desktop, Feishu and Telegram now show counts only, without AI.')
            )
          } else {
            clearOptimisticHost(startedHost)
          }
        } catch (err) {
          clearOptimisticHost(startedHost)
          if (isStillActive(startedHost)) {
            toast.error(err instanceof Error ? err.message : t('pelago.digest.modeSaveFailed', 'Failed to save briefing mode.'))
          }
        }
      },
      () => {
        savingModeHostsRef.current.delete(startedHost)
        if (mountedRef.current) {
          setSavingModeHostIds((prev) => prev.filter((id) => id !== startedHost))
        }
      }
    )
  }

  const handleGenerateDigest = (
    period: PelagoDigestPeriod,
    pinned: boolean,
    explicitPin = false,
    modeOverride?: PelagoOperatingDigestMode
  ) => {
    const startedHost = hostId
    if (busyHostsRef.current.has(startedHost) || digestUnavailable) {
      return
    }
    const existingCard = cards.find(
      (c) =>
        c.ownerBotId === ZTC_CARD_SHARED_OWNER_ID && c.cardId === PELAGO_DIGEST_CARD_IDS[period]
    )
    const runTarget = target
    const requestedMode = modeOverride ?? effectiveDigestMode
    busyHostsRef.current.add(startedHost)
    setBusyHostIds((prev) => (prev.includes(startedHost) ? prev : [...prev, startedHost]))
    void runWithFinally(
      async () => {
        try {
          const res = await generatePelagoOperatingDigestCard({
            period,
            mode: requestedMode,
            // Preserve an existing card's pin state unless user explicitly toggled pin or card is newly created.
            ...(existingCard && !explicitPin ? {} : { pinned }),
            preserveSpan: Boolean(existingCard),
            bots,
            delegations,
            pendingProposalCount,
            rules,
            target: runTarget,
            t
          })
          if (isStillActive(startedHost)) {
            await onRefreshCards().catch(() => undefined)
            if (isStillActive(startedHost)) {
              if (res.modeUsed === 'ai') {
                toast.success(
                  period === 'daily'
                    ? t('pelago.digest.generatedDailyAiToast', 'AI morning operating briefing updated.')
                    : t('pelago.digest.generatedWeeklyAiToast', 'AI weekly operating review updated.')
                )
              } else if (requestedMode === 'ai' && res.fallbackReason) {
                toast.info(
                  t(
                    'pelago.digest.fallbackZeroToast',
                    'The AI summary is not available right now, so only the counts were updated.'
                  )
                )
              } else {
                toast.success(
                  period === 'daily'
                    ? t('pelago.digest.generatedDailyToast', 'Morning operating digest updated.')
                    : t('pelago.digest.generatedWeeklyToast', 'Weekly operating review updated.')
                )
              }
            }
          }
        } catch (err) {
          if (isStillActive(startedHost)) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.digest.generateFailed', 'Failed to generate operating digest.')
            )
          }
        }
      },
      () => {
        busyHostsRef.current.delete(startedHost)
        if (mountedRef.current) {
          setBusyHostIds((prev) => prev.filter((id) => id !== startedHost))
        }
      }
    )
  }

  const handleAskChiefDigest = (period: PelagoDigestPeriod) => {
    const startedHost = hostId
    if (!chiefBot || busyHostsRef.current.has(startedHost) || digestUnavailable) {
      return
    }
    if (chiefBot.paused) {
      toast.warning(
        t(
          'pelago.home.askChief.pausedToast',
          '{{name}} is currently paused. Resume {{name}} first to send directives.',
          { name: chiefBot.name }
        )
      )
      return
    }
    const targetChief = chiefBot
    const runTarget = target
    busyHostsRef.current.add(startedHost)
    setBusyHostIds((prev) => (prev.includes(startedHost) ? prev : [...prev, startedHost]))
    void runWithFinally(
      async () => {
        try {
          const telemetry = await fetchDigestHostTelemetry(period, runTarget)
          if (!isStillActive(startedHost)) {
            return
          }
          const draft = buildPelagoDigestSummaryForChief({
            period,
            bots,
            delegations,
            pendingProposalCount,
            rules,
            events: telemetry.events,
            eventsTruncated: telemetry.eventsTruncated,
            finops: telemetry.finops,
            t
          })
          const opened = await openBotHomeTab(targetChief, { draft })
          if (!opened && isStillActive(startedHost)) {
            toast.error(
              t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
                name: targetChief.name
              })
            )
          }
        } catch (err) {
          if (isStillActive(startedHost)) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.digest.askChiefFailed', 'Failed to prepare Chief digest review.')
            )
          }
        }
      },
      () => {
        busyHostsRef.current.delete(startedHost)
        if (mountedRef.current) {
          setBusyHostIds((prev) => prev.filter((id) => id !== startedHost))
        }
      }
    )
  }

  const handleScheduleDigestRoutine = (period: PelagoDigestPeriod) => {
    openPelagoDigestRoutineScheduler(period, hostId, t)
  }

  return {
    digestBusy: busyHostIds.includes(hostId),
    digestUnavailable,
    digestMode: effectiveDigestMode,
    savingDigestMode: savingModeHostIds.includes(hostId),
    handleSetDigestMode,
    handleGenerateDigest,
    handleAskChiefDigest,
    handleScheduleDigestRoutine
  }
}
