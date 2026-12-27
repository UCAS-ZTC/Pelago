// Lazy Home Dashboard wrapper that renders the opt-in Team Ops Quick-Init card only when eligible.
import React, { useEffect, useState } from 'react'
import { normalizeOperatingDigestSchedule } from '../../../../shared/ztc-bots/pelago-operating-digest-schedule'
import type { PelagoOperatingDigestScheduleInput } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { isDefaultZtcSharedSoul } from '../../../../shared/ztc-bots/ztc-shared-seed-templates'
import { PelagoTeamOpsQuickInitCard } from '../settings/bots/ztc-shared/PelagoTeamOpsQuickInitCard'
import {
  readZtcSharedHub,
  type ZtcSharedRuntimeTarget
} from '../settings/bots/ztc-shared/ztc-shared-bot-client'
import { readTeamOpsQuickInitDismissed } from './pelago-dashboard-session-storage'

export function PelagoHomeTeamOpsQuickInitBanner({
  hostId,
  target,
  offline,
  hasBots,
  schedule,
  onApplied
}: {
  hostId: string
  target: ZtcSharedRuntimeTarget
  offline: boolean
  hasBots: boolean
  schedule: PelagoOperatingDigestScheduleInput | null | undefined
  onApplied?: () => Promise<void>
}): React.JSX.Element | null {
  const normalized = normalizeOperatingDigestSchedule(schedule)
  const briefingsOff = !normalized.dailyEnabled && !normalized.weeklyEnabled
  const dismissed = readTeamOpsQuickInitDismissed(hostId)
  const shouldProbe = hasBots && !offline && briefingsOff && !dismissed
  const [hubState, setHubState] = useState<{
    hostId: string
    soul: string
    soulSignature: string
  } | null>(null)

  useEffect(() => {
    if (!shouldProbe) {
      return
    }
    let live = true
    void readZtcSharedHub(target)
      .then((loaded) => {
        if (live) {
          setHubState({ hostId, soul: loaded.soul, soulSignature: loaded.soulSignature })
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [hostId, shouldProbe, target])

  if (!shouldProbe || !hubState || hubState.hostId !== hostId || !isDefaultZtcSharedSoul(hubState.soul)) {
    return null
  }

  return (
    <PelagoTeamOpsQuickInitCard
      hostId={hostId}
      target={target}
      soul={hubState.soul}
      soulSignature={hubState.soulSignature}
      schedule={schedule}
      offline={offline}
      onApplied={async ({ soulText, soulSignature }) => {
        setHubState((prev) =>
          prev
            ? { ...prev, soul: soulText, soulSignature: soulSignature ?? prev.soulSignature }
            : null
        )
        await onApplied?.()
      }}
    />
  )
}
