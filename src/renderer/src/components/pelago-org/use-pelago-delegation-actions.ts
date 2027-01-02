// Accept, send back or close a delegated task; the organisation page and Home share this one path.
import { useContext, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { countedRevisions } from '../../../../shared/ztc-bots/pelago-delegation-send-back'
import {
  delegationReportReplacement,
  delegationReportVersion
} from '../../../../shared/ztc-bots/pelago-delegation-correction'
import {
  cameUnderTheClick,
  correctedReportOf,
  reportCorrectedWords
} from './pelago-report-correction'
import { previewPelagoMatterStopRpc } from './pelago-matter-stop-client'
import { actOnPelagoDelegationRpc, type PelagoOrgRpcTarget } from './pelago-org-client'
import { askAboutOpenParts, askToStopMatter } from './PelagoMatterStopQuestions'
import { openPartsOfRefusal, stillRunningWords, stoppedWords } from './pelago-matter-stop-words'

const STILL_RUNNING_SHOWN_MS = 30_000

export type PelagoDelegationAction = 'accept' | 'reject' | 'cancel'

export function canAcceptDelegation(item: PelagoDelegationRecord): boolean {
  return item.status === 'submitted' || item.status === 'escalated'
}

export function canSendBackDelegation(item: PelagoDelegationRecord): boolean {
  return (
    item.status === 'submitted' ||
    item.status === 'stalled' ||
    ((item.status === 'escalated' || item.status === 'failed') &&
      countedRevisions(item) < item.maxRevisions)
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
  const confirm = useContext(ConfirmationDialogContext)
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

  /** Nothing below it: no question, as for any single task. An older host has no answer, and stops the one task. */
  const mayStop = async (delegationId: string): Promise<boolean> => {
    const preview = confirm
      ? await previewPelagoMatterStopRpc(delegationId, target)
          .then((answer) => answer.preview)
          .catch(() => null)
      : null
    return !confirm || !preview || preview.below.length === 0 || askToStopMatter(confirm, t, preview)
  }

  const acceptAskingForOpenParts = async (
    params: Parameters<typeof actOnPelagoDelegationRpc>[0]
  ): Promise<Awaited<ReturnType<typeof actOnPelagoDelegationRpc>> | null> => {
    try {
      return await actOnPelagoDelegationRpc(params, target)
    } catch (error) {
      const parts = openPartsOfRefusal(error)
      if (!parts || !confirm) {
        throw error
      }
      const openParts = await askAboutOpenParts(confirm, t, parts)
      return openParts ? actOnPelagoDelegationRpc({ ...params, openParts }, target) : null
    }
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
          if (action === 'cancel' && !(await mayStop(item.delegationId))) {
            return
          }
          const params = {
            delegationId: item.delegationId,
            action,
            ...(feedback ? { feedback } : {}),
            ...(action === 'accept' && shown ? { reportVersion: shown.version } : {})
          }
          const answer = await acceptAskingForOpenParts(params)
          if (!answer) {
            return
          }
          done = true
          const left = answer.stop ? stillRunningWords(answer.stop, t) : null
          if (left) {
            toast.warning(left, { duration: STILL_RUNNING_SHOWN_MS })
          }
          toast.success(
            action === 'accept'
              ? t('ztc.org.delegation.acceptedToast', 'Delegation accepted.')
              : action === 'reject'
                ? t('ztc.org.delegation.reworkSent', 'Your feedback was sent to the employee.')
                : item.status === 'failed' || item.status === 'escalated'
                  ? t('ztc.org.delegation.dismissedToast', 'Delegation closed.')
                  : stoppedWords(answer.stop, t)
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
