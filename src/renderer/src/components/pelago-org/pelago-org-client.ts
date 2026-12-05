// Typed renderer RPC client and live subscription hook for Pelago Org Tree, Governance, and Delegations.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoBotAuthority,
  PelagoGovernancePolicy,
  PelagoOrgRole
} from '../../../../shared/ztc-bots/pelago-org-schema'
import type { OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'

export type PelagoOrgRpcTarget = Parameters<typeof callRuntimeRpc>[0]
const defaultTarget = (): PelagoOrgRpcTarget => ownBotHost().target

export type PelagoOrgStateSnapshot = {
  tree: OrgTreeNode[]
  governancePolicy: PelagoGovernancePolicy
  defaultDelegationTimeoutMinutes: number
  chiefGroupTriage: boolean
  pendingProposals: PelagoGovernanceProposalRecord[]
  recentAudits: PelagoGovernanceAuditRecord[]
  delegations: PelagoDelegationRecord[]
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
    department?: string | null
    managerBotId?: string | null
    authority?: PelagoBotAuthority | null
    demoteExistingChief?: boolean
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<{ bot?: unknown }> {
  return callRuntimeRpc(target, 'bots.org.assign', params)
}

export function savePelagoGovernanceSettings(
  defaults: {
    governancePolicy?: PelagoGovernancePolicy
    defaultDelegationTimeoutMinutes?: number
    chiefGroupTriage?: boolean
  },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<unknown> {
  return callRuntimeRpc(target, 'bots.shared.saveDefaults', { defaults })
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
): Promise<{ audit: PelagoGovernanceAuditRecord }> {
  return callRuntimeRpc(target, 'bots.org.audit.rollback', { auditId })
}

export function dispatchPelagoDelegation(
  params: {
    toBot: string
    title: string
    body: string
    acceptanceCriteria?: string
    timeoutMinutes?: number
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
  const [state, setState] = useState<PelagoOrgStateSnapshot | null>(null)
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
          setState(next)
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
    if (!enabled) {
      seqRef.current += 1
      setLoading(false)
      return undefined
    }
    // Clear previous host's snapshot immediately when switching execution hosts.
    setState(null)
    setError(null)
    setLoading(true)
    void refresh()
    return onBotsChanged(() => void refresh(), hostId, { kinds: ['bot', 'org', 'events'] })
  }, [enabled, hostId, refresh])

  return { state, loading, error, refresh }
}
