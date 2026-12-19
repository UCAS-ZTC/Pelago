// Host-scoped 7d FinOps ROI strip mounted at the top of the Shared Brain Model Routing tab.
import { useEffect, useMemo, useState } from 'react'
import { fetchPelagoModelFinopsSummary } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoFinopsRoiCard } from './PelagoFinopsRoiCard'
import type { PelagoModelPolicy } from './pelago-roi-policy-guard'

export function PelagoModelRoutingRoiStrip({
  target,
  companyPolicy,
  offline = false,
  refreshSignal = 0
}: {
  target: ZtcSharedRuntimeTarget
  companyPolicy?: PelagoModelPolicy | null
  offline?: boolean
  refreshSignal?: number
}): React.JSX.Element | null {
  const envId = target.kind === 'environment' ? target.environmentId : null
  const stableTarget = useMemo<ZtcSharedRuntimeTarget>(
    () => (envId === null ? ownBotHost().target : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const targetHostId = envId === null ? ownBotHost().hostId : toRuntimeExecutionHostId(envId)

  const [summary, setSummary] = useState<PelagoModelFinopsSummary | null>(null)
  const [prevHostId, setPrevHostId] = useState(targetHostId)
  if (prevHostId !== targetHostId) {
    setPrevHostId(targetHostId)
    setSummary(null)
  }
  const [localRefresh, setLocalRefresh] = useState(0)
  const bots = useBots(true)

  const hostBots = useMemo(
    () => bots.filter((bot) => bot.hostId === targetHostId),
    [bots, targetHostId]
  )
  const botNameById = useMemo(() => new Map(hostBots.map((bot) => [bot.id, bot.name])), [hostBots])

  useEffect(() => {
    if (offline) {
      setSummary(null)
      return
    }
    let canceled = false
    void fetchPelagoModelFinopsSummary({ windowDays: 7 }, stableTarget)
      .then((res) => {
        if (!canceled) {
          setSummary(res)
        }
      })
      .catch(() => {
        if (!canceled) {
          setSummary(null)
        }
      })
    return () => {
      canceled = true
    }
  }, [localRefresh, offline, refreshSignal, stableTarget])

  if (!summary) {
    return null
  }

  return (
    <PelagoFinopsRoiCard
      key={targetHostId}
      summary={summary}
      target={stableTarget}
      botNameById={botNameById}
      bots={hostBots}
      companyPolicy={companyPolicy}
      offline={offline}
      collapsible
      surface="card"
      onPolicyApplied={() => setLocalRefresh((n) => n + 1)}
    />
  )
}
