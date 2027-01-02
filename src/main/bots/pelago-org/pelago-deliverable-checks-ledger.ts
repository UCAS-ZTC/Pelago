// Server-owned deliverable check ledger builders: report assembly, acceptance stamping, and subtree rollup.
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { mergeDelegationResultJson } from './pelago-delegation-deliverables'
import {
  buildVerificationSnapshotFromDeliverables,
  fileHashesFromFacts,
  MAX_ACCEPTANCE_NOTE_CHARS,
  MAX_CHECK_ITEM_CHARS,
  MAX_CHECKS_PROMPT_CHARS,
  MAX_LEDGER_ACCEPTANCES,
  MAX_LEDGER_CHECK_ENTRIES,
  MAX_REPORT_CHECKS,
  normalizeReportChecks,
  parseDeliverableChecksLedger,
  parseDeliverableFileFacts,
  sanitizeAcceptanceNote,
  type PelagoDeliverableAcceptanceEntry,
  type PelagoDeliverableCheckEntry,
  type PelagoDeliverableChecksLedger,
  type PelagoDeliverableVerificationSnapshot
} from './pelago-deliverable-checks-types'
import {
  normalizeDeliverablePathKey,
  type PelagoDeliverableFileFact
} from './pelago-deliverable-file-facts'

export {
  fileHashesFromFacts,
  MAX_ACCEPTANCE_NOTE_CHARS,
  MAX_CHECK_ITEM_CHARS,
  MAX_CHECKS_PROMPT_CHARS,
  MAX_REPORT_CHECKS,
  normalizeReportChecks,
  parseDeliverableChecksLedger,
  parseDeliverableFileFacts,
  sanitizeAcceptanceNote,
  type PelagoDeliverableAcceptanceEntry,
  type PelagoDeliverableCheckEntry,
  type PelagoDeliverableChecksLedger,
  type PelagoDeliverableVerificationSnapshot
}

const POSITIVE_CHILD_STATUSES = new Set<PelagoDelegationStatus>(['accepted', 'submitted'])

export function buildReportDeliverableChecksLedger(args: {
  delegationId: string
  actorBotId: string | null
  actorName: string
  recordedAt: number
  fileFacts: readonly PelagoDeliverableFileFact[]
  checks: readonly string[]
  artifactVerification?: PelagoDeliverableVerificationSnapshot
}): PelagoDeliverableChecksLedger | null {
  const { fileHashes } = fileHashesFromFacts(args.fileFacts)
  const reportChecks: PelagoDeliverableCheckEntry[] =
    args.checks.length > 0
      ? [
          {
            actorBotId: args.actorBotId,
            actorName: args.actorName,
            delegationId: args.delegationId,
            recordedAt: args.recordedAt,
            fileHashes,
            checks: [...args.checks]
          }
        ]
      : []
  if (args.fileFacts.length === 0 && reportChecks.length === 0 && !args.artifactVerification) {
    return null
  }
  return {
    fileFacts: [...args.fileFacts],
    reportChecks,
    acceptances: [],
    ...(args.artifactVerification ? { artifactVerification: args.artifactVerification } : {})
  }
}

/** Stamps a superior's acceptance (who, when, accepted file hashes, optional note) onto `result_json`. */
export function recordAcceptanceOnResultJson(args: {
  resultJson: string | null | undefined
  delegationId: string
  actorBotId: string | null
  actorName: string
  acceptedAt: number
  note?: string
  vaultSecrets?: readonly string[]
  extraFileFacts?: readonly PelagoDeliverableFileFact[]
  /** Files the one who accepts put right, measured again: these are accepted as they stand now. */
  putRight?: readonly PelagoDeliverableFileFact[]
}): string | undefined {
  const existing = parseDeliverableChecksLedger(args.resultJson)
  const safeNote = sanitizeAcceptanceNote(args.note, args.vaultSecrets)
  const factByKey = new Map<string, PelagoDeliverableFileFact>()
  for (const fact of existing?.fileFacts ?? []) {
    factByKey.set(normalizeDeliverablePathKey(fact.path), fact)
  }
  for (const fact of args.extraFileFacts ?? []) {
    const key = normalizeDeliverablePathKey(fact.path)
    if (!factByKey.has(key)) {
      factByKey.set(key, fact)
    }
  }
  for (const fact of args.putRight ?? []) {
    factByKey.set(normalizeDeliverablePathKey(fact.path), fact)
  }
  const fileFacts = [...factByKey.values()]
  const artifactVerification =
    existing?.artifactVerification ?? buildVerificationSnapshotFromDeliverables(args.resultJson)
  if (
    fileFacts.length === 0 &&
    (existing?.reportChecks.length ?? 0) === 0 &&
    (existing?.acceptances.length ?? 0) === 0 &&
    !artifactVerification &&
    !safeNote
  ) {
    return undefined
  }
  const { fileHashes, unreadablePaths } = fileHashesFromFacts(fileFacts)
  const entry: PelagoDeliverableAcceptanceEntry = {
    actorBotId: args.actorBotId,
    actorName: args.actorName,
    delegationId: args.delegationId,
    acceptedAt: args.acceptedAt,
    fileHashes,
    ...(unreadablePaths.length > 0 ? { unreadablePaths } : {}),
    ...(safeNote ? { note: safeNote } : {}),
    ...(args.putRight?.length ? { putRight: args.putRight.map(({ path }) => path) } : {})
  }
  const nextAcceptances = [...(existing?.acceptances ?? []), entry].slice(-MAX_LEDGER_ACCEPTANCES)
  const nextLedger: PelagoDeliverableChecksLedger = {
    fileFacts,
    reportChecks: existing?.reportChecks ?? [],
    acceptances: nextAcceptances,
    ...(artifactVerification ? { artifactVerification } : {})
  }
  return mergeDelegationResultJson(args.resultJson, { deliverableChecks: nextLedger })
}

function ledgerMatchesAnyTargetFile(
  ledger: PelagoDeliverableChecksLedger,
  targetKeys: ReadonlySet<string>,
  targetHashes: ReadonlySet<string>
): boolean {
  if (targetKeys.size === 0) {
    return false
  }
  for (const fact of ledger.fileFacts) {
    if (targetKeys.has(normalizeDeliverablePathKey(fact.path))) {
      return true
    }
    if (fact.sha256 && targetHashes.has(fact.sha256)) {
      return true
    }
  }
  for (const acc of ledger.acceptances) {
    for (const [key, hash] of Object.entries(acc.fileHashes)) {
      if (targetKeys.has(key) || targetHashes.has(hash)) {
        return true
      }
    }
  }
  return false
}

/**
 * Rolls up objective file facts, subordinate checks, superior acceptances, and artifact verdicts
 * from accepted/submitted descendants (and optional matching accepted delegations issued by the reporter).
 */
export function rollupDeliverableChecksLedger(args: {
  ownLedger: PelagoDeliverableChecksLedger | null
  ownArtifactVerification?: PelagoDeliverableVerificationSnapshot
  descendants: readonly PelagoDelegationRecord[]
  sameIssuerAccepted?: readonly PelagoDelegationRecord[]
  revisionStartedAt?: number | null
}): PelagoDeliverableChecksLedger | null {
  const minEpoch =
    typeof args.revisionStartedAt === 'number' && args.revisionStartedAt > 0
      ? args.revisionStartedAt
      : null
  const positiveDescendants = args.descendants
    .filter(
      (d) =>
        POSITIVE_CHILD_STATUSES.has(d.status) &&
        (minEpoch === null || (d.settledAt ?? d.updatedAt) >= minEpoch)
    )
    .toSorted((a, b) => (a.settledAt ?? a.updatedAt) - (b.settledAt ?? b.updatedAt))

  const targetKeys = new Set<string>()
  const targetHashes = new Set<string>()
  for (const fact of args.ownLedger?.fileFacts ?? []) {
    targetKeys.add(normalizeDeliverablePathKey(fact.path))
    if (fact.sha256) {
      targetHashes.add(fact.sha256)
    }
  }

  const seenDelegations = new Set<string>(positiveDescendants.map((d) => d.delegationId))
  const extraMatches: PelagoDelegationRecord[] = []
  for (const candidate of args.sameIssuerAccepted ?? []) {
    if (
      candidate.status !== 'accepted' ||
      seenDelegations.has(candidate.delegationId) ||
      (minEpoch !== null && (candidate.settledAt ?? candidate.updatedAt) < minEpoch)
    ) {
      continue
    }
    const candLedger = parseDeliverableChecksLedger(candidate.resultJson)
    if (candLedger && ledgerMatchesAnyTargetFile(candLedger, targetKeys, targetHashes)) {
      seenDelegations.add(candidate.delegationId)
      extraMatches.push(candidate)
    }
  }

  const sources = [...extraMatches, ...positiveDescendants].toSorted(
    (a, b) => (a.settledAt ?? a.updatedAt) - (b.settledAt ?? b.updatedAt)
  )

  // Own fileFacts reflect the latest snapshot measured at this delegation's report time.
  const factByKey = new Map<string, PelagoDeliverableFileFact>()
  for (const fact of args.ownLedger?.fileFacts ?? []) {
    factByKey.set(normalizeDeliverablePathKey(fact.path), fact)
  }
  const checkByKey = new Map<string, PelagoDeliverableCheckEntry>()
  const accByKey = new Map<string, PelagoDeliverableAcceptanceEntry>()
  let artifactVerification = args.ownArtifactVerification ?? args.ownLedger?.artifactVerification

  const pushCheck = (entry: PelagoDeliverableCheckEntry) => {
    const key = `${entry.delegationId}:${entry.recordedAt}:${entry.actorBotId ?? 'owner'}`
    if (!checkByKey.has(key)) {
      checkByKey.set(key, entry)
    }
  }
  const pushAcc = (entry: PelagoDeliverableAcceptanceEntry) => {
    const key = `${entry.delegationId}:${entry.acceptedAt}:${entry.actorBotId ?? 'owner'}`
    if (!accByKey.has(key)) {
      accByKey.set(key, entry)
    }
  }

  for (const child of sources) {
    const parsed = parseDeliverableChecksLedger(child.resultJson)
    if (!parsed) {
      const childVer = buildVerificationSnapshotFromDeliverables(child.resultJson)
      if (!artifactVerification && childVer) {
        artifactVerification = childVer
      }
      continue
    }
    for (const fact of parsed.fileFacts) {
      const key = normalizeDeliverablePathKey(fact.path)
      if (!factByKey.has(key)) {
        factByKey.set(key, fact)
      }
    }
    parsed.reportChecks.forEach(pushCheck)
    parsed.acceptances.forEach(pushAcc)
    if (!artifactVerification && parsed.artifactVerification) {
      artifactVerification = parsed.artifactVerification
    }
  }

  args.ownLedger?.reportChecks.forEach(pushCheck)
  args.ownLedger?.acceptances.forEach(pushAcc)

  const fileFacts = [...factByKey.values()]
  const reportChecks = [...checkByKey.values()]
    .toSorted((a, b) => a.recordedAt - b.recordedAt)
    .slice(-MAX_LEDGER_CHECK_ENTRIES)
  const acceptances = [...accByKey.values()]
    .toSorted((a, b) => a.acceptedAt - b.acceptedAt)
    .slice(-MAX_LEDGER_ACCEPTANCES)

  if (fileFacts.length === 0 && reportChecks.length === 0 && acceptances.length === 0 && !artifactVerification) {
    return null
  }
  return {
    fileFacts,
    reportChecks,
    acceptances,
    ...(artifactVerification ? { artifactVerification } : {})
  }
}
