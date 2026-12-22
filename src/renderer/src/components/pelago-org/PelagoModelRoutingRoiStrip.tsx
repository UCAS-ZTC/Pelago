// Host-scoped live FinOps, 3-tier routing trace, and ROI strip mounted in the Model Routing Center tab.
import { useMemo } from 'react'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { PelagoModelFinopsCard } from './PelagoModelFinopsCard'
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
}): React.JSX.Element {
  const envId = target.kind === 'environment' ? target.environmentId : null
  const stableTarget = useMemo<ZtcSharedRuntimeTarget>(
    () => (envId === null ? ownBotHost().target : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const targetHostId = envId === null ? ownBotHost().hostId : toRuntimeExecutionHostId(envId)
  const bots = useBots(true)
  const hostBots = useMemo(
    () => bots.filter((bot) => bot.hostId === targetHostId),
    [bots, targetHostId]
  )
  const botNameById = useMemo(() => new Map(hostBots.map((bot) => [bot.id, bot.name])), [hostBots])

  return (
    <PelagoModelFinopsCard
      key={targetHostId}
      target={stableTarget}
      botNameById={botNameById}
      bots={hostBots}
      companyPolicy={companyPolicy}
      offline={offline}
      refreshSeq={refreshSignal}
    />
  )
}
