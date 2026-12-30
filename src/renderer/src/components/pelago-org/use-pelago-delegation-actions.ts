// Accept, send back or close a delegated task; the organisation page and Home share this one path.
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { actOnPelagoDelegationRpc, type PelagoOrgRpcTarget } from './pelago-org-client'

export type PelagoDelegationAction = 'accept' | 'reject' | 'cancel'

export function canAcceptDelegation(item: PelagoDelegationRecord): boolean {
  return item.status === 'submitted' || item.status === 'escalated'
}

export function canSendBackDelegation(item: PelagoDelegationRecord): boolean {
  return (
    item.status === 'submitted' ||
    item.status === 'stalled' ||
    ((item.status === 'escalated' || item.status === 'failed') &&
      item.revisionCount < item.maxRevisions)
  )
}

export function usePelagoDelegationActions(
  target: PelagoOrgRpcTarget,
  onChanged: () => Promise<void>
): {
  busyIds: ReadonlySet<string>
  /** Resolves to true once the host took the action. */
  act: (
    item: PelagoDelegationRecord,
    action: PelagoDelegationAction,
    feedback?: string
  ) => Promise<boolean>
} {
  const t = useTranslate()
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set())
  const busyIdsRef = useRef<Set<string>>(new Set())
  const mountedRef = useMountedRef()

  const act = async (
    item: PelagoDelegationRecord,
    action: PelagoDelegationAction,
    feedback?: string
  ): Promise<boolean> => {
    if (busyIdsRef.current.has(item.delegationId)) {
      return false
    }
    busyIdsRef.current.add(item.delegationId)
    setBusyIds(new Set(busyIdsRef.current))
    let done = false
    await runWithFinally(
      async () => {
        try {
          await actOnPelagoDelegationRpc(
            { delegationId: item.delegationId, action, ...(feedback ? { feedback } : {}) },
            target
          )
          done = true
          toast.success(
            action === 'accept'
              ? t('ztc.org.delegation.acceptedToast', 'Delegation accepted.')
              : action === 'reject'
                ? t('ztc.org.delegation.reworkSent', 'Your feedback was sent to the employee.')
                : item.status === 'failed' || item.status === 'escalated'
                  ? t('ztc.org.delegation.dismissedToast', 'Delegation closed.')
                  : t('ztc.org.delegation.canceledToast', 'Delegation canceled.')
          )
          await onChanged()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.actionFailed', 'Action failed.')
          )
        }
      },
      () => {
        busyIdsRef.current.delete(item.delegationId)
        if (mountedRef.current) {
          setBusyIds(new Set(busyIdsRef.current))
        }
      }
    )
    return done
  }

  return { busyIds, act }
}
