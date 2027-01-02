// Thin orchestration glue connecting deliverable file facts & check ledgers into report, accept, and wake flows.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { withUnfitFiles } from '../pelago-claims/claims-files-fit'
import { filesPutRightBy } from './pelago-delegation-put-right'
import { parseDelegationDeliverables, parseDelegationResultObject } from './pelago-delegation-deliverables'
import { collectDescendantDelegations } from './pelago-delegation-rollup'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import {
  buildReportDeliverableChecksLedger,
  normalizeReportChecks,
  parseDeliverableChecksLedger,
  parseDeliverableFileFacts,
  recordAcceptanceOnResultJson,
  rollupDeliverableChecksLedger,
  type PelagoDeliverableVerificationSnapshot
} from './pelago-deliverable-checks-ledger'
import {
  inspectDeliverableFiles,
  normalizeDeliverablePathKey,
  readCurrentFileSha256,
  type CurrentFileHashResult,
  type PelagoDeliverableFileFact
} from './pelago-deliverable-file-facts'

function verificationSnapshotFromResult(
  resultPayload: Record<string, unknown> | undefined
): PelagoDeliverableVerificationSnapshot | undefined {
  if (!resultPayload) {
    return undefined
  }
  const parsed = parseDelegationDeliverables(JSON.stringify(resultPayload))
  if (!parsed.verification || parsed.artifactIds.length === 0) {
    return undefined
  }
  return {
    artifactIds: parsed.artifactIds,
    verdict: parsed.verification.verdict,
    groundedCount: parsed.verification.groundedCount,
    totalClaims: parsed.verification.totalClaims
  }
}

/**
 * Inspects deliverable files, normalizes checks, and rolls up subordinate check/acceptance records
 * onto `resultPayload` when a delegation is reported upward.
 */
export async function prepareReportDeliverableChecks(args: {
  deps: PelagoSupervisorDeps
  record: PelagoDelegationRecord
  callerBot: Bot | null
  now: number
  vaultSecrets: readonly string[]
  resultPayload: Record<string, unknown> | undefined
  explicitDeliverablePaths?: readonly string[]
  explicitChecks?: readonly string[]
  revisionEpoch: number | null
}): Promise<Record<string, unknown> | undefined> {
  const { deps, record, callerBot, now, vaultSecrets, revisionEpoch } = args
  const rawPayload = args.resultPayload ? { ...args.resultPayload } : {}
  const precomputedFacts = parseDeliverableFileFacts(rawPayload.fileFacts)
  const rawStagedChecks = Array.isArray(rawPayload.reportChecks) ? rawPayload.reportChecks : undefined
  delete rawPayload.fileFacts
  delete rawPayload.reportChecks
  delete rawPayload.deliverableChecks

  const existingPaths = Array.isArray(rawPayload.deliverablePaths)
    ? rawPayload.deliverablePaths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : []
  const explicitPaths = (args.explicitDeliverablePaths ?? [])
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .map((p) => p.trim())
  const allPaths = [...new Set([...existingPaths, ...explicitPaths])].slice(0, 20)
  if (allPaths.length > 0) {
    rawPayload.deliverablePaths = allPaths
  }

  const factByKey = new Map<string, PelagoDeliverableFileFact>()
  for (const fact of precomputedFacts) {
    factByKey.set(normalizeDeliverablePathKey(fact.path), fact)
  }
  const missingPaths = allPaths.filter((p) => !factByKey.has(normalizeDeliverablePathKey(p)))
  if (missingPaths.length > 0) {
    const inspected = await inspectDeliverableFiles(missingPaths)
    for (const fact of inspected) {
      factByKey.set(normalizeDeliverablePathKey(fact.path), fact)
    }
  }
  const ownFileFacts = allPaths
    .map((p) => factByKey.get(normalizeDeliverablePathKey(p)))
    .filter((f): f is PelagoDeliverableFileFact => Boolean(f))

  const normalizedChecks = normalizeReportChecks(
    args.explicitChecks ?? rawStagedChecks,
    vaultSecrets
  )
  const actorBot =
    callerBot ?? deps.listBots().find((bot) => bot.id === record.assigneeBotId) ?? null
  const actorName = actorBot?.name ?? record.assigneeBotId
  const artifactVerification = verificationSnapshotFromResult(rawPayload)
  const ownLedger = buildReportDeliverableChecksLedger({
    delegationId: record.delegationId,
    actorBotId: actorBot?.id ?? record.assigneeBotId,
    actorName,
    recordedAt: now,
    fileFacts: ownFileFacts,
    checks: normalizedChecks,
    artifactVerification
  })

  const store = deps.store()
  const descendants = await collectDescendantDelegations(store, record.delegationId).catch(() => [])
  let sameIssuerAccepted: PelagoDelegationRecord[] = []
  if (ownFileFacts.length > 0) {
    const recent = await store
      .listDelegations({ botId: record.assigneeBotId, limit: 80 })
      .catch(() => [])
    sameIssuerAccepted = recent.filter(
      (d) =>
        d.delegationId !== record.delegationId &&
        d.issuerBotId === record.assigneeBotId &&
        d.status === 'accepted'
    )
  }

  const rolledLedger = rollupDeliverableChecksLedger({
    ownLedger,
    ownArtifactVerification: artifactVerification,
    descendants,
    sameIssuerAccepted,
    revisionStartedAt: revisionEpoch
  })

  if (rolledLedger) {
    rawPayload.deliverableChecks = rolledLedger
  }
  return Object.keys(rawPayload).length > 0 ? rawPayload : undefined
}

/** The same record for an answer the host takes at the end of a turn: who forgets to report is measured like the others. */
export async function withDeliverableChecksJson(
  args: Omit<Parameters<typeof prepareReportDeliverableChecks>[0], 'resultPayload' | 'callerBot' | 'revisionEpoch'>,
  resultJson: string | null
): Promise<string | null> {
  const { record } = args
  if (parseDelegationDeliverables(resultJson).deliverablePaths.length === 0) {
    return resultJson
  }
  const payload = await prepareReportDeliverableChecks({
    ...args,
    callerBot: null,
    resultPayload: parseDelegationResultObject(resultJson),
    revisionEpoch: record.revisionCount > 0 ? (record.revisionStartedAt ?? record.updatedAt) : null
  })
  return payload ? JSON.stringify(payload) : resultJson
}

export type ReportPelagoDelegationInput = {
  callerBot: Bot | null
  callerSessionId?: string
  summary: string
  result?: Record<string, unknown>
  deliverablePaths?: readonly string[]
  checks?: readonly string[]
  /** One short line on what a corrected report changed. */
  correctionNote?: string
}

/** Stamps who accepted, when, which file hashes were accepted, and optional note onto `result_json`. */
export async function applyAcceptanceToResultJson(args: {
  deps: PelagoSupervisorDeps
  record: PelagoDelegationRecord
  callerBot: Bot | null
  acceptedAt: number
  note?: string
}): Promise<string | undefined> {
  const { deps, record, callerBot, acceptedAt, note } = args
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const existing = parseDeliverableChecksLedger(record.resultJson)
  const deliv = parseDelegationDeliverables(record.resultJson)
  const existingKeys = new Set(
    (existing?.fileFacts ?? []).map((f) => normalizeDeliverablePathKey(f.path))
  )
  const missingPaths = deliv.deliverablePaths.filter(
    (p) => !existingKeys.has(normalizeDeliverablePathKey(p))
  )
  const extraFileFacts = missingPaths.length > 0 ? await inspectDeliverableFiles(missingPaths) : []
  const actorName = callerBot?.name ?? 'Owner'
  const putRight = callerBot ? await filesPutRightBy(deps.store(), record, callerBot.id).catch(() => []) : []
  return recordAcceptanceOnResultJson({
    resultJson: putRight.length > 0 ? withUnfitFiles(record, putRight) : record.resultJson,
    delegationId: record.delegationId,
    actorBotId: callerBot?.id ?? null,
    actorName,
    acceptedAt,
    note,
    vaultSecrets,
    extraFileFacts,
    putRight
  })
}

/** Re-hashes tracked deliverable files on disk before waking a superior so post-acceptance edits are caught. */
export async function resolveLiveHashesForDelegationWake(
  delegation: Pick<PelagoDelegationRecord, 'resultJson'>
): Promise<Map<string, CurrentFileHashResult> | undefined> {
  const ledger = parseDeliverableChecksLedger(delegation.resultJson)
  if (!ledger || ledger.fileFacts.length === 0) {
    return undefined
  }
  const readableFacts = ledger.fileFacts.filter((f) => f.readable && f.sha256)
  if (readableFacts.length === 0) {
    return undefined
  }
  const entries = await Promise.all(
    readableFacts.map(async (fact) => {
      const key = normalizeDeliverablePathKey(fact.path)
      const current = await readCurrentFileSha256(fact.path)
      return [key, current] as const
    })
  )
  return new Map(entries)
}

/** Re-hashes tracked deliverable files for every sibling in a batch-complete wake prompt. */
export async function resolveLiveHashesForBatchWake(
  siblings: readonly Pick<PelagoDelegationRecord, 'delegationId' | 'resultJson'>[]
): Promise<Map<string, Map<string, CurrentFileHashResult>>> {
  const entries = await Promise.all(
    siblings.map(async (item) => {
      const hashes = await resolveLiveHashesForDelegationWake(item)
      return hashes ? ([item.delegationId, hashes] as const) : null
    })
  )
  const out = new Map<string, Map<string, CurrentFileHashResult>>()
  for (const entry of entries) {
    if (entry) {
      out.set(entry[0], entry[1])
    }
  }
  return out
}
