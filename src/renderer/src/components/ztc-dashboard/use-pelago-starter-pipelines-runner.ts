// Host-isolated React hook managing 1-click starter workflow launches and settlement card refreshes across Home states.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  startPelagoPipelineRun,
  type PelagoPipelinesRpcTarget
} from '../pelago-pipelines/pelago-pipelines-client'
import { requestFocusPipelineRun } from '../pelago-pipelines/pelago-pipeline-run-focus'
import { isBlueprintStarterPipelineId } from './pelago-blueprint-starter-pipelines'

export const ACTIVE_STARTER_RUN_STATUSES = new Set(['submitted', 'working', 'input-required'])
const MAX_VISIBLE_STARTER_PIPELINES = 2

export function usePelagoStarterPipelinesRunner({
  hostId,
  target,
  offline,
  pipelines,
  runs,
  onOpenPipelines,
  onRefreshCards,
  onRefreshPipelines
}: {
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  offline: boolean
  pipelines: readonly PelagoPipelineDefinition[]
  runs: readonly PelagoPipelineRun[]
  onOpenPipelines: () => void
  onRefreshCards: () => Promise<void>
  onRefreshPipelines: () => Promise<void>
}): {
  featuredPipelines: readonly PelagoPipelineDefinition[]
  startingIds: ReadonlySet<string>
  hasActiveRun: boolean
  allFeaturedCompleted: boolean
  handleRunOneClick: (pipeline: PelagoPipelineDefinition) => void
  handleFocusRun: (runId: string) => void
} {
  const t = useTranslate()
  const mountedRef = useRef(true)
  const hostIdRef = useRef(hostId)
  const startingByHostRef = useRef(new Map<string, Set<string>>())
  const prevActiveRunIdsRef = useRef<{ hostId: string; ids: Set<string> }>({
    hostId,
    ids: new Set()
  })
  const [startingKeys, setStartingKeys] = useState<readonly string[]>([])

  useLayoutEffect(() => {
    hostIdRef.current = hostId
  }, [hostId])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Restrict 1-click Home execution strictly to known built-in blueprint starter pipelines (zero arbitrary side effects).
  const featuredPipelines = useMemo(
    () =>
      pipelines
        .filter((p) => p.enabled && isBlueprintStarterPipelineId(p.pipelineId))
        .slice(0, MAX_VISIBLE_STARTER_PIPELINES),
    [pipelines]
  )

  const featuredIds = useMemo(
    () => new Set(featuredPipelines.map((p) => p.pipelineId)),
    [featuredPipelines]
  )

  // Observe active -> settled transitions strictly scoped to the same hostId.
  useEffect(() => {
    const nowActive = new Set(
      runs
        .filter((run) => ACTIVE_STARTER_RUN_STATUSES.has(run.status))
        .map((run) => run.runId)
    )
    const prev = prevActiveRunIdsRef.current
    if (prev.hostId !== hostId) {
      prevActiveRunIdsRef.current = { hostId, ids: nowActive }
      return
    }
    let settledAny = false
    for (const id of prev.ids) {
      if (!nowActive.has(id)) {
        settledAny = true
        break
      }
    }
    prevActiveRunIdsRef.current = { hostId, ids: nowActive }
    if (settledAny) {
      void onRefreshCards().catch(() => undefined)
    }
  }, [hostId, onRefreshCards, runs])

  const startingIds = useMemo(() => {
    const prefix = `${hostId}:`
    const out = new Set<string>()
    for (const entry of startingKeys) {
      if (entry.startsWith(prefix)) {
        out.add(entry.slice(prefix.length))
      }
    }
    return out
  }, [hostId, startingKeys])

  const hasActiveRun = useMemo(
    () =>
      startingIds.size > 0 ||
      runs.some(
        (run) => featuredIds.has(run.pipelineId) && ACTIVE_STARTER_RUN_STATUSES.has(run.status)
      ),
    [featuredIds, runs, startingIds.size]
  )

  const allFeaturedCompleted = useMemo(() => {
    if (featuredPipelines.length === 0) {
      return false
    }
    const completedIds = new Set(
      runs.filter((run) => run.status === 'completed').map((run) => run.pipelineId)
    )
    return featuredPipelines.every((p) => completedIds.has(p.pipelineId))
  }, [featuredPipelines, runs])

  const handleFocusRun = (runId: string) => {
    requestFocusPipelineRun(runId)
    onOpenPipelines()
  }

  const handleRunOneClick = (pipeline: PelagoPipelineDefinition) => {
    const startedHost = hostId
    const runTarget = target
    if (offline || !isBlueprintStarterPipelineId(pipeline.pipelineId)) {
      return
    }
    let hostSet = startingByHostRef.current.get(startedHost)
    if (!hostSet) {
      hostSet = new Set()
      startingByHostRef.current.set(startedHost, hostSet)
    }
    if (hostSet.has(pipeline.pipelineId)) {
      return
    }
    hostSet.add(pipeline.pipelineId)
    const stateKey = `${startedHost}:${pipeline.pipelineId}`
    setStartingKeys((prev) => (prev.includes(stateKey) ? prev : [...prev, stateKey]))
    void runWithFinally(
      async () => {
        try {
          const input =
            pipeline.defaultState && Object.keys(pipeline.defaultState).length > 0
              ? pipeline.defaultState
              : undefined
          const res = await startPelagoPipelineRun(
            {
              pipelineId: pipeline.pipelineId,
              ...(input ? { input } : {}),
              ...(pipeline.defaultWorktreeId ? { worktreeId: pipeline.defaultWorktreeId } : {})
            },
            runTarget
          )
          if (!mountedRef.current || hostIdRef.current !== startedHost) {
            return
          }
          await onRefreshPipelines().catch(() => undefined)
          if (!mountedRef.current || hostIdRef.current !== startedHost) {
            return
          }
          toast.success(
            t(
              'pelago.home.starterPipelines.startedToast',
              'Started “{{name}}” — results will appear on Briefing automatically.',
              { name: pipeline.name }
            ),
            {
              action: {
                label: t('pelago.home.starterPipelines.viewTrace', 'See steps'),
                onClick: () => {
                  if (hostIdRef.current === startedHost) {
                    handleFocusRun(res.run.runId)
                  }
                }
              }
            }
          )
        } catch (err) {
          if (mountedRef.current && hostIdRef.current === startedHost) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.home.starterPipelines.startFailed', 'Could not start the workflow.')
            )
          }
        }
      },
      () => {
        startingByHostRef.current.get(startedHost)?.delete(pipeline.pipelineId)
        if (mountedRef.current) {
          setStartingKeys((prev) => prev.filter((k) => k !== stateKey))
        }
      }
    )
  }

  return {
    featuredPipelines,
    startingIds,
    hasActiveRun,
    allFeaturedCompleted,
    handleRunOneClick,
    handleFocusRun
  }
}
