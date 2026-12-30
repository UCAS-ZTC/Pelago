// Pairs PelagoGovernancePolicyCard with PelagoStandingPermissionsCard and opens both on cross-page standing links.
import { useEffect, useState } from 'react'
import type { PelagoGovernancePolicy } from '../../../../shared/ztc-bots/pelago-org-schema'
import { PelagoGovernancePolicyCard } from './PelagoGovernancePolicyCard'
import { PelagoStandingPermissionsCard } from './PelagoStandingPermissionsCard'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import {
  consumePelagoOrgStandingNavigation,
  usePendingPelagoOrgStandingNavigation
} from './pelago-org-rail-navigation'

export function PelagoGovernancePolicySection({
  expanded,
  onOpenPolicy,
  hostId,
  target,
  policy,
  timeoutMinutes,
  chiefGroupTriage,
  onSaved
}: {
  expanded: boolean
  onOpenPolicy: () => void
  hostId?: string
  target: PelagoOrgRpcTarget
  policy: PelagoGovernancePolicy
  timeoutMinutes: number
  chiefGroupTriage: boolean
  onSaved: () => Promise<void>
}): React.JSX.Element | null {
  const pendingStanding = usePendingPelagoOrgStandingNavigation()
  const [expandNonce, setExpandNonce] = useState(0)

  useEffect(() => {
    if (!pendingStanding) {
      return
    }
    if (!expanded) {
      onOpenPolicy()
      return
    }
    setExpandNonce(pendingStanding.nonce)
    consumePelagoOrgStandingNavigation(pendingStanding.nonce)
  }, [expanded, onOpenPolicy, pendingStanding])

  if (!expanded) {
    return null
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <PelagoGovernancePolicyCard
        hostId={hostId}
        target={target}
        policy={policy}
        timeoutMinutes={timeoutMinutes}
        chiefGroupTriage={chiefGroupTriage}
        onSaved={onSaved}
      />
      <PelagoStandingPermissionsCard
        target={target}
        expandNonce={expandNonce}
        onChanged={onSaved}
      />
    </div>
  )
}
