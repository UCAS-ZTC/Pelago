// Typed renderer RPC client, reactive artifact loader, and mode-aware Monaco jump helper for Verified Artifacts.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type {
  PelagoArtifactProducerKind,
  PelagoClaimInput,
  PelagoGroundingPolicy,
  PelagoVerifiedArtifact,
  PelagoVerifiedArtifactSummary
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
export { openEvidenceSourceInEditor } from './pelago-artifact-editor-jump'

export type PelagoArtifactsRuntimeTarget = Parameters<typeof callRuntimeRpc>[0]

export type PelagoArtifactFreshnessItem = {
  sourceIndex: number
  status: 'fresh' | 'stale' | 'missing' | 'unchecked'
}

export type PelagoArtifactGetResponse = {
  artifact: PelagoVerifiedArtifact | null
  freshness: PelagoArtifactFreshnessItem[]
}

export type VerifyPelagoArtifactParams = {
  title: string
  description?: string
  filePath?: string
  text?: string
  sourceLabel?: string
  worktreeId?: string
  claims: PelagoClaimInput[]
  summaryText?: string
  groundingPolicy?: PelagoGroundingPolicy
  producerKind?: PelagoArtifactProducerKind
}

export type ExtractPelagoArtifactParams = {
  title?: string
  description?: string
  filePath?: string
  text?: string
  sourceLabel?: string
  worktreeId?: string
  instructions: string
  classes?: string[]
  groundingPolicy?: PelagoGroundingPolicy
  passes?: 1 | 2
  modelSpec?: string
  producerKind?: PelagoArtifactProducerKind
}

const defaultTarget = (): PelagoArtifactsRuntimeTarget => ownBotHost().target

export function getPelagoVerifiedArtifact(
  artifactId: string,
  options: { includeSnapshot?: boolean; checkSourceFreshness?: boolean } = {},
  target: PelagoArtifactsRuntimeTarget = defaultTarget()
): Promise<PelagoArtifactGetResponse> {
  return callRuntimeRpc<PelagoArtifactGetResponse>(target, 'pelago.artifacts.get', {
    artifactId,
    includeSnapshot: options.includeSnapshot ?? true,
    checkSourceFreshness: options.checkSourceFreshness ?? true
  })
}

export function listPelagoVerifiedArtifacts(
  filter: { botId?: string; taskId?: string; worktreeId?: string; limit?: number } = {},
  target: PelagoArtifactsRuntimeTarget = defaultTarget()
): Promise<{ artifacts: PelagoVerifiedArtifactSummary[] }> {
  return callRuntimeRpc<{ artifacts: PelagoVerifiedArtifactSummary[] }>(
    target,
    'pelago.artifacts.list',
    filter
  )
}

export function verifyPelagoArtifact(
  params: VerifyPelagoArtifactParams,
  target: PelagoArtifactsRuntimeTarget = defaultTarget()
): Promise<{ artifact: PelagoVerifiedArtifact }> {
  return callRuntimeRpc<{ artifact: PelagoVerifiedArtifact }>(
    target,
    'pelago.artifacts.verify',
    params
  )
}

export function extractPelagoArtifact(
  params: ExtractPelagoArtifactParams,
  target: PelagoArtifactsRuntimeTarget = defaultTarget()
): Promise<{ artifact: PelagoVerifiedArtifact }> {
  return callRuntimeRpc<{ artifact: PelagoVerifiedArtifact }>(
    target,
    'pelago.artifacts.extract',
    params
  )
}

export function toPelagoArtifactSummary(
  artifact: PelagoVerifiedArtifact
): PelagoVerifiedArtifactSummary {
  const { sources, parts: _parts, spans, ...rest } = artifact
  return {
    ...rest,
    sourceLabels: sources.map((source) => source.label),
    spanCount: spans.length
  }
}

export function resolveArtifactsTargetHostId(
  target: PelagoArtifactsRuntimeTarget | undefined
): ExecutionHostId {
  return target && target.kind === 'environment'
    ? toRuntimeExecutionHostId(target.environmentId)
    : LOCAL_EXECUTION_HOST_ID
}

export function usePelagoArtifact(
  artifactId: string | null | undefined,
  target: PelagoArtifactsRuntimeTarget | undefined,
  enabled = true
): {
  artifact: PelagoVerifiedArtifact | null
  freshness: PelagoArtifactFreshnessItem[]
  loading: boolean
  error: string | null
  reload: () => void
} {
  const [loaded, setLoaded] = useState<{
    key: string
    artifact: PelagoVerifiedArtifact | null
    freshness: PelagoArtifactFreshnessItem[]
    error: string | null
  } | null>(null)
  const [tick, setTick] = useState(0)
  const seqRef = useRef(0)

  const hostId = resolveArtifactsTargetHostId(target)
  const rawTarget = target ?? defaultTarget()
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const effectiveTarget = useMemo<PelagoArtifactsRuntimeTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const requestKey = enabled && artifactId ? `${hostId}:${artifactId}:${tick}` : null

  useEffect(() => {
    if (!enabled || !artifactId) {
      return
    }
    return onBotsChanged(() => setTick((n) => n + 1), hostId, { kinds: ['artifacts'] })
  }, [artifactId, enabled, hostId])

  useEffect(() => {
    if (!requestKey || !artifactId) {
      return
    }
    const seq = ++seqRef.current
    void getPelagoVerifiedArtifact(
      artifactId,
      { includeSnapshot: true, checkSourceFreshness: true },
      effectiveTarget
    )
      .then((res) => {
        if (seqRef.current !== seq) {
          return
        }
        setLoaded({
          key: requestKey,
          artifact: res.artifact,
          freshness: res.freshness ?? [],
          error: null
        })
      })
      .catch((err: unknown) => {
        if (seqRef.current !== seq) {
          return
        }
        setLoaded({
          key: requestKey,
          artifact: null,
          freshness: [],
          error: err instanceof Error ? err.message : 'Failed to load verified artifact.'
        })
      })
  }, [artifactId, effectiveTarget, requestKey])

  const current = requestKey && loaded?.key === requestKey ? loaded : null
  return {
    artifact: current?.artifact ?? null,
    freshness: current?.freshness ?? [],
    loading: Boolean(requestKey) && current === null,
    error: current?.error ?? null,
    reload: () => setTick((n) => n + 1)
  }
}
