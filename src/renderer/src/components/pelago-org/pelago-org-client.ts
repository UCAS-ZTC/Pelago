// Typed renderer RPC client and live subscription hook for Pelago Org Tree, Governance, and Delegations.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoDelegationNotifyPolicy,
  PelagoDelegationRecord
} from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoModelPolicy } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoDepartmentAccent,
  PelagoDepartmentKind,
  PelagoDepartmentRecord,
  PelagoGroupKind,
  PelagoGroupMetaRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { DepartmentTreeNode } from '../../../../shared/ztc-bots/pelago-department-tree'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord,
  PelagoRollbackDetail
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoBotAuthority,
  PelagoGovernancePolicy,
  PelagoOrgRole
} from '../../../../shared/ztc-bots/pelago-org-schema'
import type {
  PelagoOrgTerminology,
  PelagoOrgTerminologyInput
} from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import type {
  PelagoOperatingDigestMode,
  PelagoOperatingDigestSchedule,
  PelagoOperatingDigestScheduleInput
} from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { PelagoDesktopBriefingStatusResponse } from '../../../../shared/ztc-bots/pelago-operating-digest-schedule'
import { publishPelagoOrgTerminology } from './pelago-org-display'

export type PelagoOrgRpcTarget = Parameters<typeof callRuntimeRpc>[0]
const defaultTarget = (): PelagoOrgRpcTarget => ownBotHost().target

export type PelagoOrgStateSnapshot = {
  tree: OrgTreeNode[]
  departments?: PelagoDepartmentRecord[]
  departmentTree?: { roots: DepartmentTreeNode[]; unassignedBotIds: string[] }
  groupMeta?: PelagoGroupMetaRecord[]
  orgTerminology?: PelagoOrgTerminology
  governancePolicy: PelagoGovernancePolicy
  defaultDelegationTimeoutMinutes: number
  chiefGroupTriage: boolean
  operatingDigestMode?: PelagoOperatingDigestMode
  operatingDigestSchedule?: PelagoOperatingDigestSchedule
  combatMemoryAutoEnabled?: boolean
  combatMemoryDaytimeCatchup?: boolean
  pendingProposals: PelagoGovernanceProposalRecord[]
  recentAudits: PelagoGovernanceAuditRecord[]
  delegations: PelagoDelegationRecord[]
}

const orgSnapshotByHost = new Map<string, PelagoOrgStateSnapshot>()
const orgSnapshotListeners = new Set<() => void>()

function publishOrgSnapshot(hostId: string, snapshot: PelagoOrgStateSnapshot): void {
  orgSnapshotByHost.set(hostId, snapshot)
  for (const listener of orgSnapshotListeners) {
    listener()
  }
}

export function fetchPelagoOrgState(
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<PelagoOrgStateSnapshot> {
  return callRuntimeRpc(target, 'bots.org.state', {
    auditLimit: 40,
    delegationLimit: 60,
    includeSettledDelegations: true
  })
}

export function assignPelagoBotOrg(
  params: {
    botId: string
    role?: PelagoOrgRole
    title?: string | null
    level?: string | null
    department?: string | null
    departmentId?: string | null
    managerBotId?: string | null
    authority?: PelagoBotAuthority | null
    demoteExistingChief?: boolean
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ bot?: unknown }> {
  return callRuntimeRpc(target, 'bots.org.assign', params)
}

export function upsertPelagoDepartment(
  params: {
    deptId?: string
    name: string
    kind?: PelagoDepartmentKind
    kindLabel?: string | null
    parentDeptId?: string | null
    headBotId?: string | null
    linkedGroupId?: string | null
    autoSyncChannel?: boolean
    charter?: string | null
    ifCharterEquals?: string | null
    accentToken?: PelagoDepartmentAccent
    sortOrder?: number
    memberBotIds?: string[]
    promoteHeadToLead?: boolean
    modelPolicy?: PelagoModelPolicy | null
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{
  department?: PelagoDepartmentRecord
  channelSync?: { status: string; groupId: string | null; memberCount: number; reason?: string }
}> {
  return callRuntimeRpc(target, 'bots.org.departments.upsert', params)
}

export function deletePelagoDepartment(
  params: { deptId: string; deleteLinkedChannel?: boolean },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ deleted?: boolean; promotedChildIds?: string[] }> {
  return callRuntimeRpc(target, 'bots.org.departments.delete', params)
}

export function assignPelagoDepartmentMembers(
  params: { deptId: string | null; botIds: string[]; followDepartmentLine?: boolean },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ updatedCount?: number }> {
  return callRuntimeRpc(target, 'bots.org.departments.assign', params)
}

export function syncPelagoDepartmentChannelRpc(
  deptId: string,
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{
  channelSync: { status: string; groupId: string | null; memberCount: number; reason?: string }
}> {
  return callRuntimeRpc(target, 'bots.org.departments.syncChannel', { deptId })
}

export function setPelagoGroupMeta(
  params: {
    groupId: string
    kind?: PelagoGroupKind
    customKindLabel?: string | null
    leaderBotId?: string | null
    purpose?: string | null
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ groupMeta?: PelagoGroupMetaRecord }> {
  return callRuntimeRpc(target, 'bots.org.groupMeta.set', params)
}

export function fetchPelagoDepartmentMemory(
  deptId: string,
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ deptId: string; text: string }> {
  return callRuntimeRpc(target, 'bots.org.departments.memory.get', { deptId })
}

export function savePelagoDepartmentMemory(
  params: { deptId: string; text: string },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ deptId: string; text: string }> {
  return callRuntimeRpc(target, 'bots.org.departments.memory.save', params)
}

export function savePelagoGovernanceSettings(
  defaults: {
    governancePolicy?: PelagoGovernancePolicy
    defaultDelegationTimeoutMinutes?: number
    chiefGroupTriage?: boolean
    operatingDigestMode?: PelagoOperatingDigestMode
    operatingDigestSchedule?: PelagoOperatingDigestScheduleInput
    combatMemoryAutoEnabled?: boolean
    combatMemoryDaytimeCatchup?: boolean
    orgTerminology?: PelagoOrgTerminologyInput
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<unknown> {
  return callRuntimeRpc(target, 'bots.shared.saveDefaults', { defaults })
}

export function fetchPelagoDesktopBriefingStatus(
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<PelagoDesktopBriefingStatusResponse> {
  return callRuntimeRpc(target, 'pelago.digest.status', {})
}

export function decidePelagoProposal(
  params: { proposalId: string; decision: 'approved' | 'rejected'; note?: string },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ proposal: PelagoGovernanceProposalRecord }> {
  return callRuntimeRpc(target, 'bots.org.proposals.decide', params)
}

export function rollbackPelagoAudit(
  auditId: string,
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ audit: PelagoGovernanceAuditRecord; rollbackDetail?: PelagoRollbackDetail }> {
  return callRuntimeRpc(target, 'bots.org.audit.rollback', { auditId })
}

export function dispatchPelagoDelegation(
  params: {
    toBot: string
    title: string
    body: string
    acceptanceCriteria?: string
    timeoutMinutes?: number
    batchId?: string
    notifyPolicy?: PelagoDelegationNotifyPolicy
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ delegation: PelagoDelegationRecord }> {
  return callRuntimeRpc(target, 'bots.delegation.dispatch', params)
}

export function actOnPelagoDelegationRpc(
  params: { delegationId: string; action: 'accept' | 'reject' | 'cancel'; feedback?: string },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ delegation: PelagoDelegationRecord }> {
  return callRuntimeRpc(target, 'bots.delegation.action', params)
}

export function usePelagoOrgState(options?: {
  hostId?: ExecutionHostId
  target?: PelagoOrgRpcTarget
  enabled?: boolean
}): {
  state: PelagoOrgStateSnapshot | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
} {
  const t = useTranslate()
  const hostId = options?.hostId ?? ownBotHost().hostId
  const enabled = options?.enabled !== false
  const rawTarget = options?.target ?? defaultTarget()
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const target = useMemo<PelagoOrgRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const [state, setState] = useState<PelagoOrgStateSnapshot | null>(
    () => orgSnapshotByHost.get(hostId) ?? null
  )
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const activeHostIdRef = useRef(hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = hostId
  }, [hostId])

  const refresh = useCallback(async () => {
    if (!enabled || activeHostIdRef.current !== hostId) {
      if (!enabled) {
        setLoading(false)
      }
      return
    }
    const seq = ++seqRef.current
    await runWithFinally(
      async () => {
        try {
          const next = await fetchPelagoOrgState(target)
          if (seq !== seqRef.current || activeHostIdRef.current !== hostId) {
            return
          }
          publishOrgSnapshot(hostId, next)
          setState(next)
          if (next.orgTerminology) {
            publishPelagoOrgTerminology(hostId, next.orgTerminology)
          }
          setError(null)
        } catch (err) {
          if (seq !== seqRef.current || activeHostIdRef.current !== hostId) {
            return
          }
          const rawMsg = err instanceof Error ? err.message : ''
          const friendly = /method_not_found|unknown method/i.test(rawMsg)
            ? t(
                'ztc.org.remoteUnsupported',
                'This remote host runs an older version that does not support Pelago Org & Governance yet. Update the remote host to enable it.'
              )
            : rawMsg || t('ztc.org.loadFailed', 'Failed to load organization state.')
          setError(friendly)
        }
      },
      () => {
        if (seq === seqRef.current && activeHostIdRef.current === hostId) {
          setLoading(false)
        }
      }
    )
  }, [enabled, hostId, t, target])

  useEffect(() => {
    const syncCached = () => setState(orgSnapshotByHost.get(hostId) ?? null)
    orgSnapshotListeners.add(syncCached)
    if (!enabled) {
      seqRef.current += 1
      syncCached()
      setLoading(false)
      return () => {
        orgSnapshotListeners.delete(syncCached)
      }
    }
    const cached = orgSnapshotByHost.get(hostId) ?? null
    setState(cached)
    setError(null)
    setLoading(cached === null)
    void refresh()
    const stopBots = onBotsChanged(() => void refresh(), hostId, {
      kinds: ['bot', 'org', 'events', 'settings']
    })
    return () => {
      orgSnapshotListeners.delete(syncCached)
      stopBots()
    }
  }, [enabled, hostId, refresh])

  return { state, loading, error, refresh }
}
