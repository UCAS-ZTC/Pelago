// The company an employee belongs to, as their own host tells it: colleagues, departments, rules and words.
import { useCallback, useMemo } from 'react'
import { usePelagoOrgState, type PelagoOrgRpcTarget } from '@/components/pelago-org/pelago-org-client'
import { roleDisplayLabel, usePelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import { refreshBotHost, useHostBots } from '@/lib/bot-catalog'
import { botHostTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernancePolicy } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'

export type EmployeeSettingsOrg = {
  target: PelagoOrgRpcTarget
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  policy: PelagoGovernancePolicy
  terms: ResolvedPelagoOrgTerminology
  /** False until the host answered: departments and reporting lines can't be changed before. */
  ready: boolean
  error: string | null
  refresh: () => Promise<void>
}

/** "Executive Coordinator Zhou Ning": the position before the name of a head or the chief. */
export function managerLabel(
  manager: Pick<Bot, 'name' | 'org'>,
  terms: ResolvedPelagoOrgTerminology
): string {
  const { role } = normalizeBotOrg(manager)
  const position = role === 'member' ? null : roleDisplayLabel(role, terms)
  return position && position !== manager.name ? `${position} ${manager.name}` : manager.name
}

const NO_DEPARTMENTS: readonly PelagoDepartmentRecord[] = []

export function useEmployeeSettingsOrg(bot: Bot): EmployeeSettingsOrg {
  const { hostId } = bot
  const target = useMemo(() => botHostTarget(hostId), [hostId])
  const bots = useHostBots(hostId)
  const { state, error, refresh: refreshOrg } = usePelagoOrgState({ hostId, target })
  const terms = usePelagoOrgTerminology(state?.orgTerminology, hostId)
  const refresh = useCallback(async () => {
    await Promise.all([refreshBotHost(hostId).catch(() => undefined), refreshOrg()])
  }, [hostId, refreshOrg])
  return {
    target,
    bots,
    departments: state?.departments ?? NO_DEPARTMENTS,
    policy: state?.governancePolicy ?? 'balanced',
    terms,
    ready: state !== null,
    error,
    refresh
  }
}
