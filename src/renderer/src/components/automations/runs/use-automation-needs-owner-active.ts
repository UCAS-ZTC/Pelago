// Checks whether a run's `needs_owner` pause is STILL actively paused today on its actual host.
import { useEffect, useMemo, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { automationDayKey } from '../../../../../shared/automations/automation-limits'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import type { PelagoAutomationNeedsOwnerRecord } from '../../../../../shared/automations/history/automation-run-outcome'
import type { AutomationAuthorityRef } from '../../../../../shared/automations/ownership/automation-owner-ref'
import { getAutomationAuthorityTarget } from '../hosts/automation-host-client'

export function resolveRunHostTarget(authority: AutomationAuthorityRef | null): RuntimeClientTarget {
  return authority ? getAutomationAuthorityTarget(authority) : { kind: 'local' }
}

/**
 * Returns true ONLY when `run` reported `needs_owner` today (in `timezone`) AND an unresolved
 * `needs_owner` guard is still active on the run's actual host.
 */
export function useAutomationNeedsOwnerActiveToday(
  run: Pick<
    AutomationRun,
    'id' | 'automationId' | 'outcome' | 'createdAt' | 'dispatchedAt' | 'startedAt'
  >,
  timezone: string | undefined,
  authority: AutomationAuthorityRef | null,
  relativeNow: number
): { hostTarget: RuntimeClientTarget; isNeedsOwnerActiveToday: boolean } {
  const rawTarget = resolveRunHostTarget(authority)
  const environmentId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const hostTarget = useMemo<RuntimeClientTarget>(
    () => (environmentId ? { kind: 'environment', environmentId } : { kind: 'local' }),
    [environmentId]
  )
  const runAt = run.dispatchedAt ?? run.startedAt ?? run.createdAt
  const todayKey = automationDayKey(timezone, relativeNow)
  const isRunFromToday =
    run.outcome === 'needs_owner' && automationDayKey(timezone, runAt) === todayKey

  const [active, setActive] = useState(false)

  useEffect(() => {
    if (!isRunFromToday) {
      setActive(false)
      return
    }
    let cancelled = false
    void callRuntimeRpc<{ automationNeedsOwner?: PelagoAutomationNeedsOwnerRecord[] }>(
      hostTarget,
      'pelago.org.state',
      {}
    )
      .then((state) => {
        if (cancelled) {
          return
        }
        const matches = (state.automationNeedsOwner ?? []).some(
          (entry) =>
            entry.automationId === run.automationId &&
            entry.dayKey === todayKey &&
            (!entry.runId || entry.runId === run.id)
        )
        setActive(matches)
      })
      .catch(() => {
        if (!cancelled) {
          setActive(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [hostTarget, isRunFromToday, run.automationId, run.id, todayKey])

  return { hostTarget, isNeedsOwnerActiveToday: isRunFromToday && active }
}
