// 0-Token Grounding Verification aggregation and gate evaluator for Pelago SOP Pipelines.
import type {
  PelagoPipelineGateResult,
  PelagoPipelineGateSpec
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoNumberMismatch,
  PelagoVerificationSummary,
  PelagoVerifiedArtifact,
  PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoArtifactSourceFreshness } from '../pelago-artifacts/pelago-artifacts-host'

export type GroundingGateDeps = {
  getArtifact: (artifactId: string) => Promise<PelagoVerifiedArtifact | null>
  getManyArtifactSummaries: (
    artifactIds: readonly string[]
  ) => Promise<PelagoVerifiedArtifactSummary[]>
  checkSourceFreshness: (
    artifact: PelagoVerifiedArtifact
  ) => Promise<PelagoArtifactSourceFreshness[]>
}

/** Aggregates verification metrics across multiple VerifiedArtifacts into one 0-token summary. */
export function aggregateVerificationSummaries(
  summaries: readonly PelagoVerificationSummary[]
): PelagoVerificationSummary | null {
  if (summaries.length === 0) {
    return null
  }
  let totalClaims = 0
  let groundedCount = 0
  let exactCount = 0
  let fuzzyCount = 0
  let ungroundedCount = 0
  let schemaValid = true
  const ungroundedTexts: string[] = []
  const numberMismatches: PelagoNumberMismatch[] = []

  for (const s of summaries) {
    totalClaims += s.totalClaims
    groundedCount += s.groundedCount
    exactCount += s.exactCount
    fuzzyCount += s.fuzzyCount
    ungroundedCount += s.ungroundedCount
    if (!s.schemaValid) {
      schemaValid = false
    }
    for (const txt of s.ungroundedTexts) {
      if (ungroundedTexts.length < 25) {
        ungroundedTexts.push(txt)
      }
    }
    numberMismatches.push(...(s.numberMismatches ?? []).slice(0, 25 - numberMismatches.length))
  }
  const groundingRate = totalClaims > 0 ? Number((groundedCount / totalClaims).toFixed(4)) : 0
  const verdict =
    totalClaims === 0
      ? 'unverified'
      : ungroundedCount === 0 && schemaValid
        ? 'verified'
        : groundedCount > 0
          ? 'partial'
          : 'ungrounded'

  return {
    totalClaims,
    groundedCount,
    exactCount,
    fuzzyCount,
    ungroundedCount,
    groundingRate,
    schemaValid,
    verdict,
    ungroundedTexts,
    ...(numberMismatches.length > 0 ? { numberMismatches } : {})
  }
}

export async function evaluateGroundingGate(
  deps: GroundingGateDeps,
  gate: Extract<PelagoPipelineGateSpec, { kind: 'grounding' }>,
  artifactIds: readonly string[],
  now: number
): Promise<PelagoPipelineGateResult> {
  const uniqueIds = [...new Set(artifactIds.filter((id) => id.trim().length > 0))]
  if (uniqueIds.length === 0) {
    return {
      gateKind: 'grounding',
      passed: false,
      reason: 'No VerifiedArtifact produced for grounding check.',
      reasonCode: 'grounding_no_artifact',
      evaluatedAt: now
    }
  }
  const summaries = await deps.getManyArtifactSummaries(uniqueIds)
  if (summaries.length < uniqueIds.length) {
    return {
      gateKind: 'grounding',
      passed: false,
      reason: `Referenced VerifiedArtifacts missing or expired (${summaries.length}/${uniqueIds.length} found).`,
      reasonCode: 'grounding_missing_artifacts',
      reasonParams: { found: summaries.length, total: uniqueIds.length },
      evaluatedAt: now
    }
  }
  const agg = aggregateVerificationSummaries(summaries.map((s) => s.verification))
  if (!agg) {
    return {
      gateKind: 'grounding',
      passed: false,
      reason: 'Could not compute grounding verification summary.',
      reasonCode: 'grounding_summary_failed',
      evaluatedAt: now
    }
  }
  const failures: string[] = []
  const minClaims = gate.minTotalClaims ?? 1
  if (agg.totalClaims < minClaims) {
    failures.push(`totalClaims ${agg.totalClaims} < ${minClaims}`)
  }
  if (gate.minGroundingRate !== undefined && agg.groundingRate < gate.minGroundingRate) {
    failures.push(
      `groundingRate ${agg.groundingRate.toFixed(2)} < ${gate.minGroundingRate.toFixed(2)}`
    )
  }
  if (gate.maxUngroundedCount !== undefined && agg.ungroundedCount > gate.maxUngroundedCount) {
    failures.push(`ungroundedCount ${agg.ungroundedCount} > ${gate.maxUngroundedCount}`)
  }
  if (gate.requireSchemaValid !== false && !agg.schemaValid) {
    failures.push('schemaValid is false')
  }
  if (gate.requiredVerdict && agg.verdict !== gate.requiredVerdict) {
    failures.push(`verdict "${agg.verdict}" !== "${gate.requiredVerdict}"`)
  }
  const staleSources: string[] = []
  if (gate.requireFreshSources) {
    for (const id of uniqueIds.slice(0, 50)) {
      const full = await deps.getArtifact(id)
      if (!full) {
        staleSources.push(`${id} (missing)`)
        continue
      }
      const freshness = await deps.checkSourceFreshness(full)
      for (const item of freshness) {
        if (item.status === 'stale' || item.status === 'missing') {
          const label = full.sources[item.sourceIndex]?.label ?? `source#${item.sourceIndex}`
          staleSources.push(`${label} (${item.status})`)
        }
      }
    }
    if (staleSources.length > 0) {
      failures.push(`stale sources: ${staleSources.join(', ')}`)
    }
  }
  const passed = failures.length === 0
  const pct = (agg.groundingRate * 100).toFixed(0)
  const detail = failures.join('; ')
  return {
    gateKind: 'grounding',
    passed,
    reason: passed
      ? `Passed · groundingRate ${pct}% (${agg.groundedCount}/${agg.totalClaims} claims)`
      : `Grounding gate missed: ${detail}`,
    reasonCode: passed ? 'grounding_passed' : 'grounding_failed',
    reasonParams: passed
      ? { pct, grounded: agg.groundedCount, total: agg.totalClaims }
      : {
          detail,
          total: agg.totalClaims,
          ungrounded: agg.ungroundedCount,
          ...(gate.minGroundingRate === undefined ? {} : { minRate: gate.minGroundingRate })
        },
    ...(agg.ungroundedTexts.length > 0 ? { ungroundedTexts: agg.ungroundedTexts } : {}),
    ...(agg.numberMismatches ? { numberMismatches: agg.numberMismatches } : {}),
    ...(staleSources.length > 0 ? { staleSources } : {}),
    evaluatedAt: now
  }
}
