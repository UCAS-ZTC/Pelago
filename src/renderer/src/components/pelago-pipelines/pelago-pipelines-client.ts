// Typed renderer RPC client and live subscription hooks for Pelago SOP Pipelines (`pelago.pipelines.*`).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineModelOverride,
  PelagoPipelineRun,
  PelagoPipelineSequenceNode,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export type PelagoPipelinesRpcTarget = Parameters<typeof callRuntimeRpc>[0]
const defaultTarget = (): PelagoPipelinesRpcTarget => ownBotHost().target

export function isLegacyPipelinesRpcError(err: unknown): boolean {
  if (err instanceof RuntimeRpcCallError && err.code === 'method_not_found') {
    return true
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

export function listPelagoPipelines(
  target: PelagoPipelinesRpcTarget = defaultTarget(),
  enabledOnly = false
): Promise<{ pipelines: PelagoPipelineDefinition[] }> {
  return callRuntimeRpc(target, 'pelago.pipelines.list', { enabledOnly })
}

export function upsertPelagoPipeline(
  params: {
    pipelineId?: string
    name: string
    description?: string | null
    enabled?: boolean
    rootNode: PelagoPipelineSequenceNode
    defaultState?: Record<string, unknown>
    maxTotalCostUsd?: number | null
    maxDurationMs?: number | null
    maxConcurrentRuns?: number
    cooldownMs?: number
    ownerBotId?: string | null
  },
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ pipeline: PelagoPipelineDefinition | null; proposed: boolean }> {
  return callRuntimeRpc(target, 'pelago.pipelines.upsert', params)
}

export function togglePelagoPipeline(
  pipelineId: string,
  enabled: boolean,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ pipeline: PelagoPipelineDefinition | null; proposed: boolean }> {
  return callRuntimeRpc(target, 'pelago.pipelines.toggle', { pipelineId, enabled })
}

export function deletePelagoPipeline(
  pipelineId: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ removed: boolean; proposed: boolean }> {
  return callRuntimeRpc(target, 'pelago.pipelines.delete', { pipelineId })
}

export function startPelagoPipelineRun(
  params: {
    pipelineId: string
    input?: Record<string, unknown>
    worktreeId?: string
    dryRunSinks?: boolean
    modelOverrides?: PelagoPipelineModelOverride[]
  },
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun }> {
  return callRuntimeRpc(target, 'pelago.pipelines.run', params)
}

export function listPelagoPipelineRuns(
  filter: { pipelineId?: string; limit?: number } = {},
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ runs: PelagoPipelineRun[] }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.list', filter)
}

export function getPelagoPipelineRun(
  runId: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{
  run: PelagoPipelineRun | null
  steps: PelagoPipelineStepExecution[]
  trajectory: PelagoPipelineTrajectoryEvent[]
  artifacts: PelagoVerifiedArtifactSummary[]
}> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.get', { runId, includeTrajectory: true })
}

export function pausePelagoPipelineRun(
  runId: string,
  interrupt = false,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.pause', { runId, interrupt })
}

export function resumePelagoPipelineRun(
  runId: string,
  note?: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.resume', {
    runId,
    ...(note?.trim() ? { note: note.trim() } : {})
  })
}

export function cancelPelagoPipelineRun(
  runId: string,
  reason?: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.cancel', {
    runId,
    ...(reason?.trim() ? { reason: reason.trim() } : {})
  })
}

export function decidePelagoPipelineGate(
  runId: string,
  decision: 'approved' | 'rejected',
  note?: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ run: PelagoPipelineRun | null }> {
  return callRuntimeRpc(target, 'pelago.pipelines.runs.decideGate', {
    runId,
    decision,
    ...(note?.trim() ? { note: note.trim() } : {})
  })
}

export function startPelagoPipelineEval(
  params: {
    pipelineId: string
    baselineRunIds: string[]
    overrides: PelagoPipelineModelOverride[]
    skipShellGates?: boolean
  },
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ report: PelagoPipelineEvalReport }> {
  return callRuntimeRpc(target, 'pelago.pipelines.eval.compare', params)
}

export function listPelagoPipelineEvals(
  pipelineId?: string,
  target: PelagoPipelinesRpcTarget = defaultTarget()
): Promise<{ reports: PelagoPipelineEvalReport[] }> {
  return callRuntimeRpc(target, 'pelago.pipelines.eval.list', {
    ...(pipelineId ? { pipelineId } : {}),
    limit: 20
  })
}

export function usePelagoPipelinesData(options?: {
  hostId?: ExecutionHostId
  target?: PelagoPipelinesRpcTarget
  enabled?: boolean
}) {
  const t = useTranslate()
  const hostId = options?.hostId ?? ownBotHost().hostId
  const enabled = options?.enabled !== false
  const rawTarget = options?.target ?? defaultTarget()
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const target = useMemo<PelagoPipelinesRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const [pipelines, setPipelines] = useState<PelagoPipelineDefinition[]>([])
  const [runs, setRuns] = useState<PelagoPipelineRun[]>([])
  const [loading, setLoading] = useState(enabled)
  const [unsupported, setUnsupported] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const activeHostIdRef = useRef(hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = hostId
  }, [hostId])

  const loadFailedLabel = t('pelago.pipelines.loadFailed', 'Failed to load SOP pipelines.')

  const refresh = useCallback(async () => {
    if (!enabled) {
      setLoading(false)
      return
    }
    const seq = (seqRef.current += 1)
    const callHostId = hostId
    setLoading(true)
    await runWithFinally(
      async () => {
        try {
          const [pipesRes, runsRes] = await Promise.all([
            listPelagoPipelines(target, false),
            listPelagoPipelineRuns({ limit: 40 }, target)
          ])
          if (seq !== seqRef.current || activeHostIdRef.current !== callHostId) {
            return
          }
          setPipelines(pipesRes.pipelines)
          setRuns(runsRes.runs)
          setUnsupported(false)
          setError(null)
        } catch (err) {
          if (seq !== seqRef.current || activeHostIdRef.current !== callHostId) {
            return
          }
          if (isLegacyPipelinesRpcError(err)) {
            setUnsupported(true)
            setError(null)
          } else {
            setError(err instanceof Error ? err.message : loadFailedLabel)
          }
        }
      },
      () => {
        if (seq === seqRef.current && activeHostIdRef.current === callHostId) {
          setLoading(false)
        }
      }
    )
  }, [enabled, hostId, loadFailedLabel, target])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!enabled) {
      return
    }
    return onBotsChanged(() => void refresh(), hostId, {
      kinds: ['pipelines', 'artifacts', 'events']
    })
  }, [enabled, hostId, refresh])

  return { pipelines, runs, loading, unsupported, error, refresh }
}

export function usePelagoPipelineRunDetail(options: {
  runId: string | null
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  enabled?: boolean
}) {
  const { runId, hostId, enabled = true } = options
  const envId = options.target.kind === 'environment' ? options.target.environmentId : null
  const target = useMemo<PelagoPipelinesRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const [detail, setDetail] = useState<{
    run: PelagoPipelineRun | null
    steps: PelagoPipelineStepExecution[]
    trajectory: PelagoPipelineTrajectoryEvent[]
    artifacts: PelagoVerifiedArtifactSummary[]
  } | null>(null)
  const [loading, setLoading] = useState(false)
  const seqRef = useRef(0)
  const activeHostIdRef = useRef(hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = hostId
  }, [hostId])

  const refresh = useCallback(async () => {
    if (!runId) {
      setDetail(null)
      setLoading(false)
      return
    }
    if (!enabled) {
      setLoading(false)
      return
    }
    const seq = (seqRef.current += 1)
    const callHostId = hostId
    setLoading(true)
    await runWithFinally(
      async () => {
        try {
          const res = await getPelagoPipelineRun(runId, target)
          if (seq === seqRef.current && activeHostIdRef.current === callHostId) {
            setDetail(res)
          }
        } catch {
          // Preserve prior snapshot on transient error.
        }
      },
      () => {
        if (seq === seqRef.current && activeHostIdRef.current === callHostId) {
          setLoading(false)
        }
      }
    )
  }, [enabled, hostId, runId, target])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!enabled || !runId) {
      return
    }
    return onBotsChanged(() => void refresh(), hostId, { kinds: ['pipelines', 'artifacts'] })
  }, [enabled, hostId, refresh, runId])

  return { detail, loading, refresh }
}
