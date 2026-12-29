// One proposed workflow, read again whenever its host's workflows change.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  isLegacyPipelinesRpcError,
  type PelagoPipelinesRpcTarget
} from '@/components/pelago-pipelines/pelago-pipelines-client'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { getSavedWorkflow, getWorkflowDraft } from './pelago-workflow-drafts-client'

export type WorkflowDraftReading =
  | { status: 'loading' | 'unsupported' | 'error' }
  /** `draft: null`: it was answered meanwhile. */
  | { status: 'ready'; draft: PelagoWorkflowDraft | null }

function useStableTarget(target: PelagoPipelinesRpcTarget): PelagoPipelinesRpcTarget {
  const envId = target.kind === 'environment' ? target.environmentId : null
  return useMemo<PelagoPipelinesRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
}

export function useWorkflowDraft(options: {
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  pipelineId: string
}): { reading: WorkflowDraftReading; refresh: () => void } {
  const { hostId, pipelineId } = options
  const target = useStableTarget(options.target)
  const [reading, setReading] = useState<WorkflowDraftReading>({ status: 'loading' })
  const seq = useRef(0)
  const read = useCallback(() => {
    const mine = (seq.current += 1)
    getWorkflowDraft(target, pipelineId).then(
      ({ draft }) => {
        if (seq.current === mine) {
          setReading({ status: 'ready', draft: draft ?? null })
        }
      },
      (error: unknown) => {
        if (seq.current === mine) {
          setReading({ status: isLegacyPipelinesRpcError(error) ? 'unsupported' : 'error' })
        }
      }
    )
  }, [pipelineId, target])
  useEffect(() => {
    read()
    const stop = onBotsChanged(read, hostId, { kinds: ['pipelines'] })
    return () => {
      seq.current += 1
      stop()
    }
  }, [hostId, read])
  const refresh = (): void => {
    setReading({ status: 'loading' })
    read()
  }
  return { reading, refresh }
}

/** The version in use now; null while it is read, for a new workflow, and when it cannot be read. */
export function useReplacedWorkflow(
  draft: Pick<PelagoWorkflowDraft, 'pipelineId' | 'replacesVersion'>,
  givenTarget: PelagoPipelinesRpcTarget
): PelagoPipelineDefinition | null {
  const target = useStableTarget(givenTarget)
  const [saved, setSaved] = useState<PelagoPipelineDefinition | null>(null)
  const { pipelineId, replacesVersion } = draft
  useEffect(() => {
    if (replacesVersion === null) {
      return undefined
    }
    let live = true
    getSavedWorkflow(target, pipelineId).then(
      ({ pipeline }) => {
        if (live) {
          setSaved(pipeline)
        }
      },
      // Without it the card still says that the present version goes on; only the marks are missing.
      () => undefined
    )
    return () => {
      live = false
    }
  }, [pipelineId, replacesVersion, target])
  return replacesVersion === null ? null : saved
}
