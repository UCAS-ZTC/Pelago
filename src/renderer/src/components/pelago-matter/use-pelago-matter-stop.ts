// "Stop this matter" for what has no single task on top: an order in a chat, a run. Each part is stopped the way the
// task list stops one, after one question for all of them.
import { useContext, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoMatterDetails } from '../../../../shared/ztc-bots/pelago-matter-contract'
import type {
  MatterStopItem,
  MatterStopPreview,
  MatterStopResult
} from '../../../../shared/ztc-bots/pelago-matter-stop-contract'
import { askToStopMatter } from '../pelago-org/PelagoMatterStopQuestions'
import { previewPelagoMatterStopRpc } from '../pelago-org/pelago-matter-stop-client'
import { stillRunningWords, stoppedWords } from '../pelago-org/pelago-matter-stop-words'
import { actOnPelagoDelegationRpc, type PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import type { PelagoDelegationAction } from '../pelago-org/use-pelago-delegation-actions'
import { cancelPelagoPipelineRun } from '../pelago-pipelines/pelago-pipelines-client'

const STILL_RUNNING_SHOWN_MS = 30_000

type Act = (
  task: NonNullable<PelagoMatterDetails['task']>,
  action: PelagoDelegationAction
) => Promise<boolean>

export function usePelagoMatterStop(
  target: PelagoOrgRpcTarget,
  /** Of the task list: asks by itself when something lies below the task. */
  act: Act,
  onChanged: () => Promise<void>
): { isStopping: boolean; stop: (matter: PelagoMatterDetails) => Promise<void> } {
  const t = useTranslate()
  const confirm = useContext(ConfirmationDialogContext)
  const isMounted = useMountedRef()
  const [isStopping, setIsStopping] = useState(false)

  const stopAll = async (matter: PelagoMatterDetails): Promise<void> => {
    const { tasks, workflows } = matter.stops
    const previews = await Promise.all(
      tasks.map((id) => previewPelagoMatterStopRpc(id, target).then(({ preview }) => preview))
    )
    const own = [
      ...tasks.map((id): MatterStopItem => {
        const part = matter.parts.find((entry) => entry.id === id)
        return { kind: 'task', id, title: part?.title ?? '', ...(part?.who ? { who: part.who } : {}) }
      }),
      ...workflows.map(({ runId, title }): MatterStopItem => ({ kind: 'workflow', id: runId, title }))
    ]
    const all: MatterStopPreview = {
      delegationId: matter.ref.id,
      title: matter.title,
      below: [...new Map([...own, ...previews.flatMap(({ below }) => below)].map((item) => [`${item.kind}:${item.id}`, item])).values()],
      cannotTakeBack: previews.flatMap(({ cannotTakeBack }) => cannotTakeBack)
    }
    if (confirm && !(await askToStopMatter(confirm, t, all))) {
      return
    }
    const result: MatterStopResult = {
      delegationId: matter.ref.id, title: matter.title, stopped: [], kept: [], stillRunning: [], cannotTakeBack: []
    }
    for (const item of own) {
      try {
        if (item.kind === 'workflow') {
          await cancelPelagoPipelineRun(item.id, 'Canceled by owner', target)
        } else {
          const { stop } = await actOnPelagoDelegationRpc({ delegationId: item.id, action: 'cancel' }, target)
          result.stopped.push(...(stop?.stopped ?? []))
          result.stillRunning.push(...(stop?.stillRunning ?? []))
        }
        result.stopped.push(item)
      } catch (error) {
        // One that could not be stopped is named, and the others are stopped all the same.
        console.warn('[pelago-matter] a part could not be stopped:', error)
        result.stillRunning.push(item)
      }
    }
    const left = stillRunningWords(result, t)
    if (left) {
      toast.warning(left, { duration: STILL_RUNNING_SHOWN_MS })
    }
    if (result.stopped.length > 0) {
      toast.success(stoppedWords(result, t))
    }
    await onChanged()
  }

  const stop = async (matter: PelagoMatterDetails): Promise<void> => {
    if (isStopping) {
      return
    }
    setIsStopping(true)
    try {
      const { task, stops } = matter
      await (task && stops.tasks.length === 1 && stops.tasks[0] === task.delegationId
        ? act(task, 'cancel')
        : stopAll(matter))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('ztc.org.actionFailed', 'Action failed.'))
    }
    if (isMounted.current) {
      setIsStopping(false)
    }
  }

  return { isStopping, stop }
}
