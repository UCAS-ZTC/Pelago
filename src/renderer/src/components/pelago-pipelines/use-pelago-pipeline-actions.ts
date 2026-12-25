// Stateful action handlers (run, toggle, duplicate, delete, export blueprint) for PelagoPipelinesPanel.
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import { exportPelagoPipelineBlueprint } from '../../../../shared/ztc-bots/pelago-pipeline-blueprint-export'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  deletePelagoPipeline,
  startPelagoPipelineRun,
  togglePelagoPipeline,
  upsertPelagoPipeline,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'

export {
  readPelagoPipelineWorkspaceOptions,
  resolvePipelineTargetHostId,
  SHARED_EXPORTS_WORKTREE_VALUE,
  usePelagoPipelineWorkspaceOptions,
  type PelagoPipelineWorkspaceOption
} from './pelago-pipeline-workspace-options'

const EXPORT_BLOB_REVOKE_DELAY_MS = 60_000

function triggerTextDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), EXPORT_BLOB_REVOKE_DELAY_MS)
}

export type PelagoPipelineBusyAction = 'run' | 'toggle' | 'duplicate' | 'delete'

export function usePelagoPipelineActions({
  target,
  onInspectRun,
  onRefresh
}: {
  target: PelagoPipelinesRpcTarget
  onInspectRun: (runId: string) => void
  onRefresh: () => void
}) {
  const t = useTranslate()
  const [busyActionByPipeId, setBusyActionByPipeId] = useState<
    ReadonlyMap<string, PelagoPipelineBusyAction>
  >(() => new Map())
  const busyIdsRef = useRef<Set<string>>(new Set())

  const busyPipeIds = useMemo(() => new Set(busyActionByPipeId.keys()), [busyActionByPipeId])

  const runPipeAction = async (
    pipeId: string,
    action: PelagoPipelineBusyAction,
    fn: () => Promise<boolean>
  ): Promise<boolean> => {
    if (busyIdsRef.current.has(pipeId)) {
      return false
    }
    busyIdsRef.current.add(pipeId)
    setBusyActionByPipeId((prev) => {
      const next = new Map(prev)
      next.set(pipeId, action)
      return next
    })
    let ok = false
    await runWithFinally(
      async () => {
        ok = await fn()
      },
      () => {
        busyIdsRef.current.delete(pipeId)
        setBusyActionByPipeId((prev) => {
          if (!prev.has(pipeId)) {
            return prev
          }
          const next = new Map(prev)
          next.delete(pipeId)
          return next
        })
      }
    )
    return ok
  }

  const handleRunPipeline = (
    pipe: PelagoPipelineDefinition,
    input: Record<string, unknown> = {},
    worktreeId?: string | null
  ): Promise<boolean> =>
    runPipeAction(pipe.pipelineId, 'run', async () => {
      try {
        const res = await startPelagoPipelineRun(
          {
            pipelineId: pipe.pipelineId,
            input,
            ...(worktreeId ? { worktreeId } : {})
          },
          target
        )
        toast.success(t('pelago.pipelines.startedRun', 'Started "{{name}}".', { name: pipe.name }))
        onInspectRun(res.run.runId)
        onRefresh()
        return true
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t('pelago.pipelines.runFailed', 'Failed to start run.')
        )
        return false
      }
    })

  const handleToggle = (pipe: PelagoPipelineDefinition, enabled: boolean) =>
    runPipeAction(pipe.pipelineId, 'toggle', async () => {
      try {
        const res = await togglePelagoPipeline(pipe.pipelineId, enabled, target)
        if (res.proposed) {
          toast.info(
            t(
              'pelago.pipelines.proposedNotice',
              'Pipeline queued for Owner approval under governance policy.'
            )
          )
        }
        onRefresh()
        return true
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t('pelago.pipelines.actionFailed', 'Action failed.')
        )
        return false
      }
    })

  const handleDuplicate = (pipe: PelagoPipelineDefinition) =>
    runPipeAction(pipe.pipelineId, 'duplicate', async () => {
      try {
        const suffix = t('pelago.pipelines.copySuffix', '(Copy)')
        const maxBaseLen = Math.max(1, 120 - suffix.length - 1)
        const baseName =
          sliceAtCodeUnitLimit(pipe.name.trim(), maxBaseLen).trim() || pipe.name.slice(0, 1)
        const res = await upsertPelagoPipeline(
          {
            name: `${baseName} ${suffix}`,
            description: pipe.description,
            enabled: pipe.enabled,
            rootNode: pipe.rootNode,
            defaultState: pipe.defaultState,
            defaultWorktreeId: pipe.defaultWorktreeId ?? null,
            requiresWorkspace: pipe.requiresWorkspace === true,
            schedule: pipe.schedule ? { ...pipe.schedule, enabled: false } : null,
            maxTotalCostUsd: pipe.maxTotalCostUsd,
            maxDurationMs: pipe.maxDurationMs,
            maxConcurrentRuns: pipe.maxConcurrentRuns,
            cooldownMs: pipe.cooldownMs,
            ownerBotId: pipe.ownerBotId
          },
          target
        )
        if (res.proposed) {
          toast.info(
            t(
              'pelago.pipelines.proposedNotice',
              'Pipeline queued for Owner approval under governance policy.'
            )
          )
        } else {
          toast.success(t('pelago.pipelines.duplicated', 'Duplicated pipeline.'))
        }
        onRefresh()
        return true
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t('pelago.pipelines.saveFailed', 'Failed to save pipeline.')
        )
        return false
      }
    })

  const handleDelete = (pipe: PelagoPipelineDefinition) =>
    runPipeAction(pipe.pipelineId, 'delete', async () => {
      try {
        const res = await deletePelagoPipeline(pipe.pipelineId, target)
        if (res.proposed) {
          toast.info(
            t(
              'pelago.pipelines.proposedNotice',
              'Pipeline queued for Owner approval under governance policy.'
            )
          )
        } else {
          toast.success(t('pelago.pipelines.deleted', 'Deleted "{{name}}".', { name: pipe.name }))
        }
        onRefresh()
        return true
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t('pelago.pipelines.actionFailed', 'Action failed.')
        )
        return false
      }
    })

  const handleExportBlueprint = (pipe: PelagoPipelineDefinition) => {
    try {
      const exported = exportPelagoPipelineBlueprint(pipe)
      triggerTextDownload(exported.filename, exported.json)
      if (exported.redactedFindings.length > 0) {
        toast.success(
          t(
            'pelago.pipelines.exportedWithRedaction',
            'Exported {{file}} ({{n}} secret/path item(s) redacted).',
            { file: exported.filename, n: exported.redactedFindings.length }
          )
        )
      } else {
        toast.success(
          t('pelago.pipelines.exportedBlueprint', 'Exported blueprint {{file}}.', {
            file: exported.filename
          })
        )
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('pelago.pipelines.exportFailed', 'Failed to export pipeline blueprint.')
      )
    }
  }

  return {
    busyPipeIds,
    busyActionByPipeId,
    handleRunPipeline,
    handleToggle,
    handleDuplicate,
    handleDelete,
    handleExportBlueprint
  }
}
