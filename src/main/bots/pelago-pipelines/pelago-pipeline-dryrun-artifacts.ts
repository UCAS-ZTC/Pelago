// Ephemeral in-memory VerifiedArtifact cache for `dryRunSinks` eval runs (zero SQLite side effects).
import type {
  PelagoVerifiedArtifact,
  PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'

const MAX_DRY_RUN_SESSIONS = 32
const dryRunArtifactsByRun = new Map<string, Map<string, PelagoVerifiedArtifact>>()
const pureOwnerEvalReplayRuns = new Set<string>()

/** Records that an `eval_replay` run replays a verified pure-owner baseline run. */
export function markPureOwnerEvalReplayRun(runId: string): void {
  if (pureOwnerEvalReplayRuns.size >= MAX_DRY_RUN_SESSIONS * 2) {
    const oldest = pureOwnerEvalReplayRuns.values().next().value
    if (oldest) {
      pureOwnerEvalReplayRuns.delete(oldest)
    }
  }
  pureOwnerEvalReplayRuns.add(runId)
}

export function isPureOwnerEvalReplayRun(runId: string): boolean {
  return pureOwnerEvalReplayRuns.has(runId)
}

function toArtifactSummary(art: PelagoVerifiedArtifact): PelagoVerifiedArtifactSummary {
  return {
    artifactId: art.artifactId,
    schemaVersion: art.schemaVersion,
    title: art.title,
    description: art.description,
    producerKind: art.producerKind,
    producerBotId: art.producerBotId,
    sessionId: art.sessionId,
    taskId: art.taskId,
    contextId: art.contextId,
    worktreeId: art.worktreeId,
    sourceLabels: art.sources.map((s) => s.label),
    spanCount: art.spans.length,
    verification: art.verification,
    modelUsed: art.modelUsed,
    ...(art.metadata ? { metadata: art.metadata } : {}),
    createdAt: art.createdAt,
    updatedAt: art.updatedAt,
    expiresAt: art.expiresAt
  }
}

export function storeDryRunArtifact(runId: string, artifact: PelagoVerifiedArtifact): void {
  let bucket = dryRunArtifactsByRun.get(runId)
  if (!bucket) {
    if (dryRunArtifactsByRun.size >= MAX_DRY_RUN_SESSIONS) {
      const oldest = dryRunArtifactsByRun.keys().next().value
      if (oldest) {
        dryRunArtifactsByRun.delete(oldest)
      }
    }
    bucket = new Map()
    dryRunArtifactsByRun.set(runId, bucket)
  }
  bucket.set(artifact.artifactId, artifact)
}

export function getDryRunArtifact(runId: string, artifactId: string): PelagoVerifiedArtifact | null {
  return dryRunArtifactsByRun.get(runId)?.get(artifactId) ?? null
}

export function getDryRunArtifactSummaries(
  runId: string,
  ids: readonly string[]
): PelagoVerifiedArtifactSummary[] {
  const bucket = dryRunArtifactsByRun.get(runId)
  if (!bucket) {
    return []
  }
  const out: PelagoVerifiedArtifactSummary[] = []
  for (const id of ids) {
    const art = bucket.get(id)
    if (art) {
      out.push(toArtifactSummary(art))
    }
  }
  return out
}

export function clearDryRunArtifacts(runId: string): void {
  dryRunArtifactsByRun.delete(runId)
  pureOwnerEvalReplayRuns.delete(runId)
}
