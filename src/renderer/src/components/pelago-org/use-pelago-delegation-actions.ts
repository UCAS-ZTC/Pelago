// Accept, send back or close a delegated task; the organisation page and Home share this one path.
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import {
  delegationReportReplacement,
  delegationReportVersion
} from '../../../../shared/ztc-bots/pelago-delegation-correction'
import {
  cameUnderTheClick,
  correctedReportOf,
  reportCorrectedWords
} from './pelago-report-correction'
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
  /** The task to show: with the report that stands now, once an acceptance found that one in place of the shown one. */
  newestOf: (item: PelagoDelegationRecord) => PelagoDelegationRecord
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
  const [corrected, setCorrected] = useState<ReadonlyMap<string, PelagoDelegationRecord>>(
    () => new Map()
  )
  const newestOf = (item: PelagoDelegationRecord): PelagoDelegationRecord => {
    const found = corrected.get(item.delegationId)
    return found && delegationReportVersion(found) > delegationReportVersion(item) ? found : item
  }

  const act = async (
    item: PelagoDelegationRecord,
    action: PelagoDelegationAction,
    feedback?: string
  ): Promise<boolean> => {
    if (busyIdsRef.current.has(item.delegationId)) {
      return false
    }
    const shown = delegationReportReplacement(item)
    if (action === 'accept' && shown && cameUnderTheClick(item.delegationId, shown)) {
      toast.info(reportCorrectedWords(t))
      return false
    }
    busyIdsRef.current.add(item.delegationId)
    setBusyIds(new Set(busyIdsRef.current))
    let done = false
    await runWithFinally(
      async () => {
        try {
          await actOnPelagoDelegationRpc(
            {
              delegationId: item.delegationId,
              action,
              ...(feedback ? { feedback } : {}),
              ...(action === 'accept' && shown ? { reportVersion: shown.version } : {})
            },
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
          const newest = correctedReportOf(err)
          if (newest) {
            if (mountedRef.current) {
              setCorrected((before) => new Map(before).set(newest.delegationId, newest))
            }
            toast.info(reportCorrectedWords(t))
            await onChanged()
            return
          }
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

  return { busyIds, newestOf, act }
}
