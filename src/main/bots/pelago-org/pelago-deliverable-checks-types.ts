// Types, sanitization, and defensive JSON parsers for server-owned deliverable check ledgers.
import { basename } from 'node:path'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import type { PelagoVerificationVerdict } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  parseDelegationDeliverables,
  parseDelegationResultObject
} from './pelago-delegation-deliverables'
import {
  normalizeDeliverablePathKey,
  type PelagoDeliverableDocxFact,
  type PelagoDeliverableFileFact,
  type PelagoDeliverableFileKind,
  type PelagoDeliverableXlsxFact
} from './pelago-deliverable-file-facts'
import { parseTextFact } from './pelago-deliverable-text-facts'

export const MAX_REPORT_CHECKS = 12
export const MAX_CHECK_ITEM_CHARS = 240
export const MAX_ACCEPTANCE_NOTE_CHARS = 300
export const MAX_CHECKS_PROMPT_CHARS = 2_500
export const MAX_LEDGER_CHECK_ENTRIES = 16
export const MAX_LEDGER_ACCEPTANCES = 16

const MAX_PARSED_FACTS = 20
// Why String.raw: keeps server/orcad bundles ASCII-clean.
const CONTROL_OR_BIDI_RE = new RegExp(
  String.raw`[\p{Cc}\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff]`,
  'gu'
)

export type PelagoDeliverableCheckEntry = {
  actorBotId: string | null
  actorName: string
  delegationId: string
  recordedAt: number
  fileHashes: Record<string, string>
  checks: string[]
}

export type PelagoDeliverableAcceptanceEntry = {
  actorBotId: string | null
  actorName: string
  delegationId: string
  acceptedAt: number
  fileHashes: Record<string, string>
  unreadablePaths?: string[]
  note?: string
  /** Files in which whoever accepted put something right first. */
  putRight?: string[]
}

export type PelagoDeliverableVerificationSnapshot = {
  artifactIds: string[]
  verdict: PelagoVerificationVerdict
  groundedCount: number
  totalClaims: number
}

export type PelagoDeliverableChecksLedger = {
  fileFacts: PelagoDeliverableFileFact[]
  reportChecks: PelagoDeliverableCheckEntry[]
  acceptances: PelagoDeliverableAcceptanceEntry[]
  artifactVerification?: PelagoDeliverableVerificationSnapshot
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function sanitizeSingleLine(
  raw: string,
  maxChars: number,
  vaultSecrets?: readonly string[]
): string {
  const collapsed = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(CONTROL_OR_BIDI_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!collapsed) {
    return ''
  }
  const scrubbed = scrubDirectToolText(redactSecretLike(collapsed), vaultSecrets)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return scrubbed.length <= maxChars
    ? scrubbed
    : `${scrubbed.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`
}

/** Sanitizes, scrubs secrets, deduplicates, and caps subordinate self-reported checks (max 12). */
export function normalizeReportChecks(
  raw: readonly unknown[] | undefined,
  vaultSecrets?: readonly string[]
): string[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') {
      continue
    }
    const clean = sanitizeSingleLine(item, MAX_CHECK_ITEM_CHARS, vaultSecrets)
    if (!clean || seen.has(clean)) {
      continue
    }
    seen.add(clean)
    out.push(clean)
    if (out.length >= MAX_REPORT_CHECKS) {
      break
    }
  }
  return out
}

/** Sanitizes and scrubs an optional short acceptance note recorded when a superior accepts work. */
export function sanitizeAcceptanceNote(
  raw: string | undefined | null,
  vaultSecrets?: readonly string[]
): string | undefined {
  if (typeof raw !== 'string') {
    return undefined
  }
  const clean = sanitizeSingleLine(raw, MAX_ACCEPTANCE_NOTE_CHARS, vaultSecrets)
  return clean || undefined
}

/** Defensively parses persisted `PelagoDeliverableFileFact[]` from `result_json`. */
export function parseDeliverableFileFacts(raw: unknown): PelagoDeliverableFileFact[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: PelagoDeliverableFileFact[] = []
  for (const item of raw.slice(0, MAX_PARSED_FACTS)) {
    if (!isPlainObject(item) || typeof item.path !== 'string' || typeof item.readable !== 'boolean') {
      continue
    }
    const kind: PelagoDeliverableFileKind =
      item.kind === 'docx' || item.kind === 'xlsx' || item.kind === 'pptx' ? item.kind : 'other'
    const fact: PelagoDeliverableFileFact = {
      path: item.path,
      name: typeof item.name === 'string' && item.name ? item.name : basename(item.path) || item.path,
      kind,
      readable: item.readable,
      ...(typeof item.readError === 'string' && item.readError ? { readError: item.readError } : {}),
      ...(typeof item.parseError === 'string' && item.parseError ? { parseError: item.parseError } : {}),
      ...(typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes) ? { sizeBytes: item.sizeBytes } : {}),
      ...(typeof item.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(item.sha256) ? { sha256: item.sha256.toLowerCase() } : {}),
      ...(typeof item.mtimeMs === 'number' && Number.isFinite(item.mtimeMs) ? { mtimeMs: item.mtimeMs } : {})
    }
    if (isPlainObject(item.docx) && typeof item.docx.pagesSummary === 'string' && typeof item.docx.layoutSummary === 'string') {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by inspectDocxObjectiveFacts.
      fact.docx = item.docx as unknown as PelagoDeliverableDocxFact
    }
    if (isPlainObject(item.xlsx) && Array.isArray(item.xlsx.sheets) && typeof item.xlsx.formulaCount === 'number') {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by analyzeXlsxObjectiveFacts.
      fact.xlsx = item.xlsx as unknown as PelagoDeliverableXlsxFact
    }
    if (isPlainObject(item.pptx) && typeof item.pptx.slideCount === 'number') {
      fact.pptx = { slideCount: item.pptx.slideCount }
    }
    const text = parseTextFact(item.text)
    if (text) {
      fact.text = text
    }
    if (typeof item.pdfPages === 'number' && item.pdfPages > 0) {
      fact.pdfPages = item.pdfPages
    }
    out.push(fact)
  }
  return out
}

function parseHashMap(raw: unknown): Record<string, string> {
  if (!isPlainObject(raw)) {
    return {}
  }
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v)) {
      out[k] = v.toLowerCase()
    }
  }
  return out
}

function parseCheckEntries(raw: unknown): PelagoDeliverableCheckEntry[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: PelagoDeliverableCheckEntry[] = []
  for (const item of raw.slice(0, MAX_LEDGER_CHECK_ENTRIES)) {
    if (!isPlainObject(item) || typeof item.delegationId !== 'string' || typeof item.actorName !== 'string') {
      continue
    }
    const checks = Array.isArray(item.checks)
      ? item.checks.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, MAX_REPORT_CHECKS)
      : []
    if (checks.length === 0) {
      continue
    }
    out.push({
      actorBotId: typeof item.actorBotId === 'string' ? item.actorBotId : null,
      actorName: item.actorName,
      delegationId: item.delegationId,
      recordedAt: typeof item.recordedAt === 'number' && Number.isFinite(item.recordedAt) ? item.recordedAt : 0,
      fileHashes: parseHashMap(item.fileHashes),
      checks
    })
  }
  return out
}

function parseAcceptanceEntries(raw: unknown): PelagoDeliverableAcceptanceEntry[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: PelagoDeliverableAcceptanceEntry[] = []
  for (const item of raw.slice(0, MAX_LEDGER_ACCEPTANCES)) {
    if (!isPlainObject(item) || typeof item.delegationId !== 'string' || typeof item.actorName !== 'string') {
      continue
    }
    const pathsIn = (raw: unknown): string[] =>
      Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string' && p.trim().length > 0) : []
    const unreadablePaths = pathsIn(item.unreadablePaths)
    const putRight = pathsIn(item.putRight)
    out.push({
      actorBotId: typeof item.actorBotId === 'string' ? item.actorBotId : null,
      actorName: item.actorName,
      delegationId: item.delegationId,
      acceptedAt: typeof item.acceptedAt === 'number' && Number.isFinite(item.acceptedAt) ? item.acceptedAt : 0,
      fileHashes: parseHashMap(item.fileHashes),
      ...(unreadablePaths.length > 0 ? { unreadablePaths } : {}),
      ...(putRight.length > 0 ? { putRight } : {}),
      ...(typeof item.note === 'string' && item.note.trim() ? { note: item.note.trim() } : {})
    })
  }
  return out
}

export function buildVerificationSnapshotFromDeliverables(
  resultJson: string | null | undefined
): PelagoDeliverableVerificationSnapshot | undefined {
  const deliv = parseDelegationDeliverables(resultJson)
  if (!deliv.verification || deliv.artifactIds.length === 0) {
    return undefined
  }
  return {
    artifactIds: deliv.artifactIds,
    verdict: deliv.verification.verdict,
    groundedCount: deliv.verification.groundedCount,
    totalClaims: deliv.verification.totalClaims
  }
}

export function fileHashesFromFacts(fileFacts: readonly PelagoDeliverableFileFact[]): {
  fileHashes: Record<string, string>
  unreadablePaths: string[]
} {
  const fileHashes: Record<string, string> = {}
  const unreadablePaths: string[] = []
  for (const fact of fileFacts) {
    const key = normalizeDeliverablePathKey(fact.path)
    if (fact.readable && fact.sha256) {
      fileHashes[key] = fact.sha256
    } else {
      unreadablePaths.push(key)
    }
  }
  return { fileHashes, unreadablePaths }
}

/** Parses `deliverableChecks` from a delegation's `result_json`, returning null when absent. */
export function parseDeliverableChecksLedger(
  resultJson: string | null | undefined
): PelagoDeliverableChecksLedger | null {
  const obj = parseDelegationResultObject(resultJson)
  const raw = obj.deliverableChecks
  if (!isPlainObject(raw)) {
    return null
  }
  const fileFacts = parseDeliverableFileFacts(raw.fileFacts)
  const reportChecks = parseCheckEntries(raw.reportChecks)
  const acceptances = parseAcceptanceEntries(raw.acceptances)
  let artifactVerification: PelagoDeliverableVerificationSnapshot | undefined
  if (isPlainObject(raw.artifactVerification)) {
    const v = raw.artifactVerification
    if (
      Array.isArray(v.artifactIds) &&
      (v.verdict === 'verified' || v.verdict === 'partial' || v.verdict === 'ungrounded' || v.verdict === 'unverified') &&
      typeof v.groundedCount === 'number' &&
      typeof v.totalClaims === 'number'
    ) {
      artifactVerification = {
        artifactIds: v.artifactIds.filter((id): id is string => typeof id === 'string'),
        verdict: v.verdict,
        groundedCount: v.groundedCount,
        totalClaims: v.totalClaims
      }
    }
  }
  artifactVerification ??= buildVerificationSnapshotFromDeliverables(resultJson)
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
