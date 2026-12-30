// Authoritative server-side subtree deliverable, code-branch & verified-evidence rollup for multi-level delegations.
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { PELAGO_MAX_DELEGATION_DEPTH } from '../../../shared/ztc-bots/pelago-org-schema'
import type {
  PelagoVerificationVerdict,
  PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  parseDelegationDeliverables,
  type ParsedDelegationDeliverables
} from './pelago-delegation-deliverables'
import {
  parseDeliverableChecksLedger,
  rollupDeliverableChecksLedger
} from './pelago-deliverable-checks-ledger'
import type { PelagoOrgRemote } from './pelago-org-ops'

const POSITIVE_CHILD_STATUSES = new Set<PelagoDelegationStatus>(['accepted', 'submitted'])
const MAX_ROLLED_CODE_DELIVERIES = 6
const MAX_ROLLED_DELIVERABLES = 20
const MAX_DESCENDANT_DELEGATIONS = 200

/** Collects all descendant delegations under `rootId` (bounded by org depth and 200 rows). */
export async function collectDescendantDelegations(
  store: PelagoOrgRemote,
  rootId: string
): Promise<PelagoDelegationRecord[]> {
  const seen = new Set<string>([rootId])
  const out: PelagoDelegationRecord[] = []
  let frontier = [rootId]
  for (
    let depth = 0;
    depth < PELAGO_MAX_DELEGATION_DEPTH && frontier.length > 0 && out.length < MAX_DESCENDANT_DELEGATIONS;
    depth += 1
  ) {
    const batches = await Promise.all(
      frontier.map((parentId) => store.listDelegations({ parentDelegationId: parentId, limit: 100 }))
    )
    const nextFrontier: string[] = []
    for (const rows of batches) {
      for (const row of rows) {
        if (!seen.has(row.delegationId) && out.length < MAX_DESCENDANT_DELEGATIONS) {
          seen.add(row.delegationId)
          out.push(row)
          nextFrontier.push(row.delegationId)
        }
      }
    }
    frontier = nextFrontier
  }
  return out.toSorted((a, b) => a.createdAt - b.createdAt || a.delegationId.localeCompare(b.delegationId))
}

export function summarizeArtifactVerifications(
  summaries: readonly PelagoVerifiedArtifactSummary[]
): {
  artifactCount: number
  totalClaims: number
  groundedCount: number
  ungroundedCount: number
  groundingRate: number
  schemaValid: boolean
  verdict: PelagoVerificationVerdict
} {
  const totalClaims = summaries.reduce((acc, a) => acc + a.verification.totalClaims, 0)
  const groundedCount = summaries.reduce((acc, a) => acc + a.verification.groundedCount, 0)
  const ungroundedCount = summaries.reduce((acc, a) => acc + a.verification.ungroundedCount, 0)
  const schemaValid = summaries.every((a) => a.verification.schemaValid)
  const groundingRate = totalClaims > 0 ? Number((groundedCount / totalClaims).toFixed(4)) : 0
  const verdict: PelagoVerificationVerdict =
    totalClaims === 0
      ? 'unverified'
      : ungroundedCount === 0 && schemaValid
        ? 'verified'
        : groundedCount > 0
          ? 'partial'
          : 'ungrounded'
  return {
    artifactCount: summaries.length,
    totalClaims,
    groundedCount,
    ungroundedCount,
    groundingRate,
    schemaValid,
    verdict
  }
}

/**
 * Pure rollup combining a parent delegation's own deliverables with all accepted/submitted descendants.
 * Excludes failed, canceled, and rejected children so stale rework attempts never pollute the summary.
 */
export function rollupSubtreeDeliverables(
  own: ParsedDelegationDeliverables,
  descendants: readonly PelagoDelegationRecord[],
  options?: { revisionStartedAt?: number | null }
): ParsedDelegationDeliverables {
  const minEpoch =
    typeof options?.revisionStartedAt === 'number' && options.revisionStartedAt > 0
      ? options.revisionStartedAt
      : null
  const statusRank = (s: PelagoDelegationStatus) => (s === 'accepted' ? 0 : 1)
  const positiveDescendants = descendants
    .filter(
      (d) =>
        POSITIVE_CHILD_STATUSES.has(d.status) &&
        (minEpoch === null || (d.settledAt ?? d.updatedAt) >= minEpoch)
    )
    .toSorted(
      (a, b) =>
        statusRank(a.status) - statusRank(b.status) ||
        (b.settledAt ?? b.updatedAt) - (a.settledAt ?? a.updatedAt) ||
        b.delegationId.localeCompare(a.delegationId)
    )

  const codeDeliveries: PelagoCodeDeliverySummary[] = []
  const seenWorktrees = new Set<string>()
  const pushCode = (cd: PelagoCodeDeliverySummary | null | undefined) => {
    if (!cd || seenWorktrees.has(cd.worktreeId) || codeDeliveries.length >= MAX_ROLLED_CODE_DELIVERIES) {
      return
    }
    seenWorktrees.add(cd.worktreeId)
    codeDeliveries.push(cd)
  }

  const deliverablePaths: string[] = []
  const seenPaths = new Set<string>()
  const pushPath = (p: string) => {
    const trimmed = p.trim()
    if (!trimmed || seenPaths.has(trimmed) || deliverablePaths.length >= MAX_ROLLED_DELIVERABLES) {
      return
    }
    seenPaths.add(trimmed)
    deliverablePaths.push(trimmed)
  }

  const artifactIds: string[] = []
  const seenArtifacts = new Set<string>()
  const pushArtifact = (id: string) => {
    const trimmed = id.trim()
    if (!trimmed || seenArtifacts.has(trimmed) || artifactIds.length >= MAX_ROLLED_DELIVERABLES) {
      return
    }
    seenArtifacts.add(trimmed)
    artifactIds.push(trimmed)
  }

  // Exclude worktrees owned by any descendant from `own.codeDeliveries` so re-rollups evict
  // canceled descendant branches and reflect fresher descendant updates instead of stale cached copies.
  const allDescendantWorktreeIds = new Set<string>()
  for (const desc of descendants) {
    for (const cd of parseDelegationDeliverables(desc.resultJson).codeDeliveries) {
      allDescendantWorktreeIds.add(cd.worktreeId)
    }
  }

  for (const cd of own.codeDeliveries) {
    if (!allDescendantWorktreeIds.has(cd.worktreeId)) {
      pushCode(cd)
    }
  }
  for (const p of own.deliverablePaths) {
    pushPath(p)
  }
  for (const id of own.artifactIds) {
    pushArtifact(id)
  }

  let totalClaims = own.verification?.totalClaims ?? 0
  let groundedCount = own.verification?.groundedCount ?? 0
  let hasAnyVerification = Boolean(own.verification)
  let anyUngrounded = own.verification?.verdict === 'ungrounded'
  let anyPartial = own.verification?.verdict === 'partial'

  for (const child of positiveDescendants) {
    const parsed = parseDelegationDeliverables(child.resultJson)
    for (const cd of parsed.codeDeliveries) {
      pushCode(cd)
    }
    for (const p of parsed.deliverablePaths) {
      pushPath(p)
    }
    const hadNewArtifacts = parsed.artifactIds.some((id) => !seenArtifacts.has(id.trim()))
    for (const id of parsed.artifactIds) {
      pushArtifact(id)
    }
    if (hadNewArtifacts && parsed.verification) {
      hasAnyVerification = true
      totalClaims += parsed.verification.totalClaims
      groundedCount += parsed.verification.groundedCount
      if (parsed.verification.verdict === 'ungrounded') {
        anyUngrounded = true
      } else if (parsed.verification.verdict === 'partial') {
        anyPartial = true
      }
    }
  }

  let verification: ParsedDelegationDeliverables['verification']
  if (hasAnyVerification && artifactIds.length > 0) {
    const ungrounded = Math.max(0, totalClaims - groundedCount)
    const verdict: PelagoVerificationVerdict =
      totalClaims === 0
        ? 'unverified'
        : ungrounded === 0 && !anyPartial && !anyUngrounded
          ? 'verified'
          : groundedCount > 0
            ? 'partial'
            : 'ungrounded'
    verification = { verdict, groundedCount, totalClaims }
  }

  return {
    artifactIds,
    deliverablePaths,
    fullReportPath: own.fullReportPath,
    codeDelivery: codeDeliveries[0] ?? null,
    codeDeliveries,
    ...(verification ? { verification } : {})
  }
}

/**
 * Bubbles accepted/submitted descendant code branches, deliverables, and verified artifacts
 * into a parent delegation's `resultPayload` when that parent settles.
 */
export async function applySubtreeDeliverableRollupToResult(input: {
  store: PelagoOrgRemote
  delegationId: string
  ownResult: Record<string, unknown> | undefined
  revisionStartedAt?: number | null
  getArtifactSummaries?: (
    artifactIds: readonly string[]
  ) => Promise<readonly PelagoVerifiedArtifactSummary[]>
}): Promise<Record<string, unknown> | undefined> {
  const descendants = await collectDescendantDelegations(input.store, input.delegationId).catch(
    () => [] as PelagoDelegationRecord[]
  )
  if (descendants.length === 0) {
    return input.ownResult
  }
  const ownJson = input.ownResult ? JSON.stringify(input.ownResult) : null
  const ownParsed = parseDelegationDeliverables(ownJson)
  const rolled = rollupSubtreeDeliverables(ownParsed, descendants, {
    revisionStartedAt: input.revisionStartedAt
  })
  const rolledChecks = rollupDeliverableChecksLedger({
    ownLedger: parseDeliverableChecksLedger(ownJson),
    descendants,
    revisionStartedAt: input.revisionStartedAt
  })
  const hasRollupData =
    rolled.codeDeliveries.length > 0 ||
    rolled.deliverablePaths.length > 0 ||
    rolled.artifactIds.length > 0 ||
    Boolean(rolledChecks)
  if (!hasRollupData) {
    return input.ownResult
  }

  const next: Record<string, unknown> = { ...input.ownResult }
  if (rolledChecks) {
    next.deliverableChecks = rolledChecks
  }
  if (rolled.codeDelivery) {
    next.codeDelivery = rolled.codeDelivery
  }
  if (rolled.codeDeliveries.length > 0) {
    next.codeDeliveries = rolled.codeDeliveries
  }
  if (rolled.deliverablePaths.length > 0) {
    next.deliverablePaths = rolled.deliverablePaths
  }
  if (rolled.artifactIds.length > 0) {
    next.artifactIds = rolled.artifactIds
    if (input.getArtifactSummaries) {
      const summaries = await input.getArtifactSummaries(rolled.artifactIds).catch(() => [])
      if (summaries.length > 0) {
        next.verification = summarizeArtifactVerifications(summaries)
      }
    } else if (rolled.verification) {
      const total = rolled.verification.totalClaims
      const grounded = rolled.verification.groundedCount
      next.verification = {
        artifactCount: rolled.artifactIds.length,
        totalClaims: total,
        groundedCount: grounded,
        ungroundedCount: Math.max(0, total - grounded),
        groundingRate: total > 0 ? Number((grounded / total).toFixed(4)) : 0,
        schemaValid: rolled.verification.verdict === 'verified',
        verdict: rolled.verification.verdict
      }
    }
  }
  return next
}
