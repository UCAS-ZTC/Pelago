// RPC fetch + structured method_not_found fallback logic for Briefing Home "Yesterday to Today".
import { listPelagoVerifiedArtifacts } from '@/components/pelago-evidence/pelago-artifacts-client'
import type { Translate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  BriefingRecentRunsResponse,
  BriefingRecentStandaloneArtifact,
  UnifiedRunFailingSchedule,
  UnifiedRunItem,
  UnifiedRunRangeSummary,
  UnifiedRunsPageResponse
} from '../../../../shared/automations/unified-run-history'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { isUnsupportedBriefingRpcMethodError } from './pelago-briefing-rpc-errors'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

const RECENT_RUNS_FETCH_LIMIT = 25
const RECENT_ARTIFACTS_FETCH_LIMIT = 20

export type BriefingRecentFetchOutcome =
  | {
      kind: 'ok'
      runs: UnifiedRunItem[]
      standaloneArtifacts: BriefingRecentStandaloneArtifact[] | null
      serverCounts: { doneCount: number; failedCount: number; countsExact: boolean } | null
      rangeSummary: UnifiedRunRangeSummary | null
      artifacts: PelagoVerifiedArtifactSummary[]
      artifactsHitLimit: boolean
      failingSchedules: UnifiedRunFailingSchedule[]
      runsUnsupported: boolean
      error: string | null
      partialError: string | null
    }
  | {
      kind: 'failed'
      error: string
      partialError: string
    }

export async function fetchBriefingRecentResultsData({
  hostId,
  target,
  yesterdayStartMs,
  nowMs,
  t
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  yesterdayStartMs: number
  nowMs: number
  t: Translate
}): Promise<BriefingRecentFetchOutcome> {
  const partialMsg = t(
    'pelago.briefing.results.partialLoadFailed',
    'Some task results could not be loaded.'
  )

  const briefingRes = await callRuntimeRpc<BriefingRecentRunsResponse>(
    target,
    'automation.unifiedRuns.briefingRecent',
    {
      sinceMs: yesterdayStartMs,
      untilMs: nowMs,
      limit: RECENT_RUNS_FETCH_LIMIT
    }
  ).then(
    (res) => ({ ok: true as const, res }),
    (err: unknown) => ({ ok: false as const, error: err })
  )

  if (briefingRes.ok) {
    const tagged = briefingRes.res.items.map((item) => ({ ...item, hostId }))
    const hasAnyErrors = briefingRes.res.sourceErrors.length > 0
    const emptyWithError =
      hasAnyErrors && tagged.length === 0 && briefingRes.res.standaloneArtifacts.length === 0
    return {
      kind: 'ok',
      runs: tagged,
      standaloneArtifacts: briefingRes.res.standaloneArtifacts,
      serverCounts: {
        doneCount: briefingRes.res.doneCount,
        failedCount: briefingRes.res.failedCount,
        countsExact: briefingRes.res.countsExact
      },
      rangeSummary: null,
      artifacts: [],
      artifactsHitLimit: false,
      failingSchedules: briefingRes.res.failingSchedules,
      runsUnsupported: false,
      error: emptyWithError ? partialMsg : null,
      partialError: hasAnyErrors && !emptyWithError ? partialMsg : null
    }
  }

  if (!isUnsupportedBriefingRpcMethodError(briefingRes.error)) {
    return {
      kind: 'failed',
      error:
        briefingRes.error instanceof Error
          ? briefingRes.error.message
          : t('pelago.briefing.results.loadFailed', 'Could not load task results'),
      partialError: partialMsg
    }
  }

  // Older host without `automation.unifiedRuns.briefingRecent`: fall back to `list` + `artifacts.list`.
  const [runsRes, artifactsRes] = await Promise.all([
    callRuntimeRpc<UnifiedRunsPageResponse>(target, 'automation.unifiedRuns.list', {
      outcomes: ['done', 'failed'],
      sinceMs: yesterdayStartMs,
      untilMs: nowMs,
      limit: RECENT_RUNS_FETCH_LIMIT
    }).then(
      (page) => ({ ok: true as const, page }),
      (err: unknown) => ({ ok: false as const, error: err })
    ),
    listPelagoVerifiedArtifacts({ limit: RECENT_ARTIFACTS_FETCH_LIMIT + 1 }, target).then(
      (res) => ({ ok: true as const, artifacts: res.artifacts ?? [] }),
      (err: unknown) => ({ ok: false as const, error: err })
    )
  ])

  let artifactLoadFailed = false
  let artifacts: PelagoVerifiedArtifactSummary[] = []
  let artifactsHitLimit = false
  if (artifactsRes.ok) {
    artifacts = artifactsRes.artifacts.slice(0, RECENT_ARTIFACTS_FETCH_LIMIT)
    artifactsHitLimit = artifactsRes.artifacts.length > RECENT_ARTIFACTS_FETCH_LIMIT
  } else if (!isUnsupportedBriefingRpcMethodError(artifactsRes.error)) {
    artifactLoadFailed = true
  }

  if (runsRes.ok) {
    const tagged = runsRes.page.items.map((item) => ({ ...item, hostId }))
    const anyPartialFailure = runsRes.page.sourceErrors.length > 0 || artifactLoadFailed
    const emptyWithError = anyPartialFailure && tagged.length === 0 && artifacts.length === 0
    return {
      kind: 'ok',
      runs: tagged,
      standaloneArtifacts: null,
      serverCounts: null,
      rangeSummary: runsRes.page.rangeSummary ?? null,
      artifacts,
      artifactsHitLimit,
      failingSchedules: runsRes.page.failingSchedules ?? [],
      runsUnsupported: false,
      error: emptyWithError ? partialMsg : null,
      partialError: anyPartialFailure && !emptyWithError ? partialMsg : null
    }
  }

  if (isUnsupportedBriefingRpcMethodError(runsRes.error)) {
    if (artifactLoadFailed) {
      return { kind: 'failed', error: partialMsg, partialError: partialMsg }
    }
    return {
      kind: 'ok',
      runs: [],
      standaloneArtifacts: null,
      serverCounts: null,
      rangeSummary: null,
      artifacts,
      artifactsHitLimit,
      failingSchedules: [],
      runsUnsupported: true,
      error: null,
      partialError: null
    }
  }

  return {
    kind: 'failed',
    error:
      runsRes.error instanceof Error
        ? runsRes.error.message
        : t('pelago.briefing.results.loadFailed', 'Could not load task results'),
    partialError: partialMsg
  }
}
