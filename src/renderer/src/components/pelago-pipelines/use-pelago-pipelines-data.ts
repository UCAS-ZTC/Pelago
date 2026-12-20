// Live data hooks for Pelago SOP Pipelines (`usePelagoPipelinesData`, `usePelagoPipelineRunDetail`).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  getPelagoPipelineRun,
  isLegacyPipelinesRpcError,
  listPelagoPipelineRuns,
  listPelagoPipelines,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'

const defaultTarget = (): PelagoPipelinesRpcTarget => ownBotHost().target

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
  const [dataState, setDataState] = useState<{
    hostId: ExecutionHostId
    pipelines: PelagoPipelineDefinition[]
    runs: PelagoPipelineRun[]
    totalRuns?: number
    unsupported: boolean
    error: string | null
  }>({ hostId, pipelines: [], runs: [], unsupported: false, error: null })
  const [loading, setLoading] = useState(enabled)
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
            listPelagoPipelineRuns({ limit: 100 }, target)
          ])
          if (seq !== seqRef.current || activeHostIdRef.current !== callHostId) {
            return
          }
          setDataState({
            hostId: callHostId,
            pipelines: pipesRes.pipelines,
            runs: runsRes.runs,
            totalRuns: runsRes.total,
            unsupported: false,
            error: null
          })
        } catch (err) {
          if (seq !== seqRef.current || activeHostIdRef.current !== callHostId) {
            return
          }
          if (isLegacyPipelinesRpcError(err)) {
            setDataState({
              hostId: callHostId,
              pipelines: [],
              runs: [],
              unsupported: true,
              error: null
            })
          } else {
            setDataState({
              hostId: callHostId,
              pipelines: [],
              runs: [],
              unsupported: false,
              error: err instanceof Error ? err.message : loadFailedLabel
            })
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

  const sameHost = dataState.hostId === hostId
  return {
    pipelines: sameHost ? dataState.pipelines : [],
    runs: sameHost ? dataState.runs : [],
    totalRuns: sameHost ? dataState.totalRuns : undefined,
    loading,
    unsupported: sameHost ? dataState.unsupported : false,
    error: sameHost ? dataState.error : null,
    refresh
  }
}

export function usePelagoPipelineRunDetail(options: {
  runId: string | null
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  enabled?: boolean
}) {
  const t = useTranslate()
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
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const activeHostIdRef = useRef(hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = hostId
  }, [hostId])

  const loadRunFailedLabel = t('pelago.pipelines.loadRunFailed', 'Failed to load run details.')

  const refresh = useCallback(async () => {
    if (!runId) {
      setDetail(null)
      setError(null)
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
    setError(null)
    await runWithFinally(
      async () => {
        try {
          const res = await getPelagoPipelineRun(runId, target)
          if (seq === seqRef.current && activeHostIdRef.current === callHostId) {
            setDetail(res)
            setError(null)
          }
        } catch (err) {
          if (seq === seqRef.current && activeHostIdRef.current === callHostId) {
            setError(err instanceof Error ? err.message : loadRunFailedLabel)
          }
        }
      },
      () => {
        if (seq === seqRef.current && activeHostIdRef.current === callHostId) {
          setLoading(false)
        }
      }
    )
  }, [enabled, hostId, loadRunFailedLabel, runId, target])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!enabled || !runId) {
      return
    }
    return onBotsChanged(() => void refresh(), hostId, { kinds: ['pipelines', 'artifacts'] })
  }, [enabled, hostId, refresh, runId])

  return { detail, loading, error, refresh, retry: refresh }
}
