// Stateful action handlers (run, toggle, duplicate, delete, export blueprint) for PelagoPipelinesPanel.
import { useState } from 'react'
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

function triggerTextDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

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
  const [busyPipeId, setBusyPipeId] = useState<string | null>(null)

  const runPipeAction = async (pipeId: string, fn: () => Promise<void>) => {
    if (busyPipeId) {
      return
    }
    setBusyPipeId(pipeId)
    await runWithFinally(fn, () => setBusyPipeId(null))
  }

  const handleRunPipeline = (pipe: PelagoPipelineDefinition) =>
    runPipeAction(pipe.pipelineId, async () => {
      try {
        const res = await startPelagoPipelineRun({ pipelineId: pipe.pipelineId, input: {} }, target)
        toast.success(t('pelago.pipelines.startedRun', 'Started "{{name}}".', { name: pipe.name }))
        onInspectRun(res.run.runId)
        onRefresh()
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t('pelago.pipelines.runFailed', 'Failed to start run.')
        )
      }
    })

  const handleToggle = (pipe: PelagoPipelineDefinition, enabled: boolean) =>
    runPipeAction(pipe.pipelineId, async () => {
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
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t('pelago.pipelines.actionFailed', 'Action failed.')
        )
      }
    })

  const handleDuplicate = (pipe: PelagoPipelineDefinition) =>
    runPipeAction(pipe.pipelineId, async () => {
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
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : t('pelago.pipelines.saveFailed', 'Failed to save pipeline.')
        )
      }
    })

  const handleDelete = (pipe: PelagoPipelineDefinition) =>
    runPipeAction(pipe.pipelineId, async () => {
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
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : t('pelago.pipelines.actionFailed', 'Action failed.')
        )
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
    busyPipeId,
    handleRunPipeline,
    handleToggle,
    handleDuplicate,
    handleDelete,
    handleExportBlueprint
  }
}
