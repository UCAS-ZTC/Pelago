// Objective file-fact formatting & conservative acceptance-criteria gap matching for check prompts.
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { onlyLengthLimit, type LengthLimit, type OrderAsksFor } from '../pelago-claims/claims-order-limits'
import { lengthOf } from '../pelago-claims/claims-files-fit'
import { textFactWords } from './pelago-deliverable-text-facts'
import { xlsxGapWords } from './pelago-deliverable-xlsx-gaps'
import type {
  PelagoDeliverableAcceptanceEntry,
  PelagoDeliverableChecksLedger,
  PelagoDeliverableVerificationSnapshot
} from './pelago-deliverable-checks-ledger'
import {
  normalizeDeliverablePathKey,
  type CurrentFileHashResult,
  type PelagoDeliverableFileFact
} from './pelago-deliverable-file-facts'

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'must', 'should', 'that', 'this', 'are', 'has', 'have',
  'not', 'all', 'any', 'from', 'into', 'file', 'files', 'check', 'checked', 'verify',
  'verified', 'ensure', 'make', 'sure', 'need', 'needs', 'only', 'also', 'each'
])

// Why String.raw: the orcad bundle must stay ASCII, and formatters unescape \uXXXX in regex literals.
const CRITERIA_SPLIT_RE = new RegExp(String.raw`[\r\n;\uff1b\u3002]+`)
const LEADING_BULLET_RE = new RegExp(
  String.raw`^(?:[-*\u2022]|\(?\d+\)?[.)\u3001]|\uff08\d+\uff09)\s*`
)
export const NEGATIVE_CHECK_RE = new RegExp(
  String.raw`\b(?:not checked|unchecked|skipped|did not check|didn't check|failed|unable to check)\b|\u672a\u67e5|\u6ca1\u67e5|\u672a\u68c0\u67e5|\u6ca1\u68c0\u67e5|\u8df3\u8fc7|\u5931\u8d25`,
  'i'
)
// A measured number answers a criterion only when the criterion asks for nothing but that number: "page numbers in the
// footer" or "the total agrees with the orders" is not answered by a page count or by a total being there.
const PAGES_RE = new RegExp(
  String.raw`(?:\d+|\b(?:one|two|three)|[\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u534a])\s*(?:(?:pages?|slides?)\b|\u9875)`,
  'i'
)
/** Words that may stand around the number of pages without asking for anything else. */
const PAGE_LIMIT_WORDS_RE = new RegExp(
  String.raw`\b(?:the|document|file|word|ppt|length|page count|is|must be|should be|exactly|at most|no more than|within|max|long|only|or less|layout)\b|\u5168\u6587|\u6587\u6863|\u6587\u4ef6|\u603b\u5171|\u5171|\u9875\u6570|\u7bc7\u5e45|\u53ea\u6709|\u53ea\u8981|\u4e0d\u8d85\u8fc7|\u6700\u591a|\u63a7\u5236\u5728|\u6b63\u597d|\u662f|\u4ee5\u5185|\u4e4b\u5185|\u5185|\u7eb8|\u7684|[\s.,:!<=\uff0c\uff1a]`,
  'gi'
)

function asksOnlyForPages(clause: string): boolean {
  return PAGES_RE.test(clause) && clause.replace(PAGES_RE, '').replace(PAGE_LIMIT_WORDS_RE, '') === ''
}

const WORD_COUNT_ONLY_RE = new RegExp(String.raw`^.{0,8}(?:word count|\u5b57\u6570).{0,14}$`, 'i')
const IMAGE_COUNT_ONLY_RE = new RegExp(String.raw`^.{0,8}(?:image count|\u56fe\u7247\u6570).{0,14}$`, 'i')
const FORMULA_ERR_CUE_RE = new RegExp(
  String.raw`\b(?:formula\s*errors?|error\s*cells?|#div/0|#ref|#value|#name)\b|\u516c\u5f0f\u9519\u8bef|\u62a5\u9519`,
  'i'
)
const FACT_CHECK_CUE_RE = new RegExp(
  String.raw`\b(?:fact[- ]?check|grounded|citations?)\b|\u4e8b\u5b9e\u6838\u67e5|\u6838\u5bf9\u6570\u636e`,
  'i'
)
const CJK_CHAR_RE = new RegExp(String.raw`[\u4e00-\u9fff]`)
const CJK_RUN_RE = new RegExp(String.raw`[\u4e00-\u9fff]+`, 'g')
const CJK_FILLER = new Set([
  '\u7684', '\u4e86', '\u548c', '\u4e0e', '\u6216', '\u8981', '\u9700', '\u8bf7', '\u5e94',
  '\u662f', '\u5728', '\u6709', '\u5bf9', '\u4e3a', '\u628a', '\u6309', '\u4e0d', '\u65e0',
  '\u6ca1', '\u6bcf', '\u5404', '\u53ca', '\u7b49', '\u4e00', '\u4e2a'
])

export function scrubPromptLine(text: string, vaultSecrets?: readonly string[]): string {
  return scrubDirectToolText(redactSecretLike(text), vaultSecrets)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
}

export function formatUtcTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return 'unknown time'
  }
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

export function shortSha256(sha256: string | undefined): string {
  return sha256 ? sha256.slice(0, 12) : 'unknown'
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatDeliverableFileFactLine(
  fact: PelagoDeliverableFileFact,
  vaultSecrets?: readonly string[],
  displayName?: string,
  asksFor: OrderAsksFor = { length: false, formulas: false }
): string {
  const name = scrubPromptLine(displayName ?? fact.name, vaultSecrets)
  if (!fact.readable) {
    return `- File ${name}: could not read file (${scrubPromptLine(fact.readError ?? 'unreadable', vaultSecrets)})`
  }
  const meta = `${formatByteSize(fact.sizeBytes ?? 0)}, sha256 ${shortSha256(fact.sha256)}, modified ${formatUtcTimestamp(fact.mtimeMs ?? 0)}`
  if (fact.parseError) {
    return `- File ${name}: ${meta}; could not read .${fact.kind} details (${scrubPromptLine(fact.parseError, vaultSecrets)})`
  }
  const textWords = fact.text ? textFactWords(fact.text, asksFor.length || !fact.docx) : ''
  const textPart = textWords ? `; text: ${scrubPromptLine(textWords, vaultSecrets)}` : ''
  if (fact.docx) {
    const d = fact.docx
    return `- File ${name}: ${meta}; .docx: ${d.pagesSummary}; layout: ${d.layoutSummary}; ${d.images} image(s); ${d.wordCountSummary}${textPart}`
  }
  if (fact.xlsx) {
    const x = fact.xlsx
    const sheetDesc = x.sheets
      .map((s) => `${scrubPromptLine(s.name, vaultSecrets)} ${s.rows}x${s.cols}`)
      .join(', ')
    const extra = x.totalSheetCount > x.sheets.length ? ` (+${x.totalSheetCount - x.sheets.length} more)` : ''
    const errPart =
      x.errorCellCount > 0 && x.errorSamples?.length
        ? `${x.errorCellCount} error cell(s) (${x.errorSamples.join(', ')})`
        : `${x.errorCellCount} error cell(s)`
    const totalsPart =
      x.totals.length > 0
        ? `; totals: ${x.totals.map((t) => scrubPromptLine(t, vaultSecrets)).join(', ')}`
        : ''
    return `- File ${name}: ${meta}; .xlsx: sheets [${sheetDesc}${extra}]; ${x.formulaCount} formula(s); ${errPart}${totalsPart}${x.slips?.length ? `; formulas that seem off: ${scrubPromptLine(x.slips.map(({ words }) => words).join('; '), vaultSecrets)}` : ''}${xlsxGapWords(x, asksFor.formulas, (words) => scrubPromptLine(words, vaultSecrets))}`
  }
  if (fact.pptx) {
    return `- File ${name}: ${meta}; .pptx: ${fact.pptx.slideCount} slide(s)`
  }
  return `- File ${name}: ${meta}${fact.pdfPages ? `; ${fact.pdfPages} page(s)` : ''}${textPart}`
}

function tokenizeClause(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens: string[] = []
  for (const match of lower.matchAll(/[a-z0-9][a-z0-9_-]{2,}/g)) {
    if (!STOPWORDS.has(match[0])) {
      tokens.push(match[0])
    }
  }
  for (const run of text.match(CJK_RUN_RE) ?? []) {
    const filtered = [...run].filter((ch) => !CJK_FILLER.has(ch))
    for (let i = 0; i + 1 < filtered.length; i += 1) {
      tokens.push(`${filtered[i]}${filtered[i + 1]}`)
    }
    if (filtered.length === 1 && CJK_CHAR_RE.test(filtered[0]!)) {
      tokens.push(filtered[0]!)
    }
  }
  return [...new Set(tokens)]
}

/** All texts that were handed in are short enough, by the count that is told beside them. */
function textsKeep(limit: LengthLimit, facts: readonly PelagoDeliverableFileFact[]): boolean {
  const texts = facts.flatMap(({ text }) => (text ? [text] : []))
  return texts.length > 0 && texts.every((text) => lengthOf(text, limit) <= limit.atMost)
}

function objectiveFactsCoverClause(
  clause: string,
  facts: readonly PelagoDeliverableFileFact[],
  verification?: PelagoDeliverableVerificationSnapshot
): boolean {
  const cleanDocx = facts.some((f) => f.readable && !f.parseError && Boolean(f.docx))
  const cleanXlsx = facts.filter((f) => f.readable && !f.parseError && Boolean(f.xlsx))
  const cleanPptx = facts.some((f) => f.readable && !f.parseError && Boolean(f.pptx))
  if (asksOnlyForPages(clause) && (cleanDocx || cleanPptx || facts.some(({ pdfPages }) => pdfPages))) { return true }
  if (WORD_COUNT_ONLY_RE.test(clause) && cleanDocx) { return true }
  const limit = onlyLengthLimit(clause)
  if (limit && textsKeep(limit, facts)) { return true }
  if (IMAGE_COUNT_ONLY_RE.test(clause) && cleanDocx) { return true }
  if (FORMULA_ERR_CUE_RE.test(clause) && cleanXlsx.some((f) => f.xlsx!.errorCellCount === 0)) { return true }
  return Boolean(FACT_CHECK_CUE_RE.test(clause) && verification?.verdict === 'verified')
}

function checkTextCoversClause(clause: string, positiveCheckTexts: readonly string[]): boolean {
  const tokens = tokenizeClause(clause)
  if (tokens.length === 0) {
    return false
  }
  // Two shared words of a long criterion are not enough to call all of it checked.
  const minHits = tokens.length <= 2 ? 1 : Math.max(2, Math.ceil(tokens.length * 0.4))
  for (const check of positiveCheckTexts) {
    const lowerCheck = check.toLowerCase()
    let hits = 0
    for (const tok of tokens) {
      if (lowerCheck.includes(tok)) {
        hits += 1
        if (hits >= minHits) {
          return true
        }
      }
    }
  }
  return false
}

/** Splits acceptance criteria into clauses and returns those not covered by any verified check or fact. */
export function findUncheckedCriteriaClauses(args: {
  acceptanceCriteria: string | null | undefined
  positiveCheckTexts: readonly string[]
  currentFacts: readonly PelagoDeliverableFileFact[]
  verification?: PelagoDeliverableVerificationSnapshot
}): { totalClauses: number; unmatched: string[] } {
  const raw = args.acceptanceCriteria?.trim()
  if (!raw) {
    return { totalClauses: 0, unmatched: [] }
  }
  const clauses = raw
    .split(CRITERIA_SPLIT_RE)
    .map((part) => part.trim().replace(LEADING_BULLET_RE, '').trim())
    .filter((part) => part.length > 0)
    .slice(0, 12)
  const unmatched = clauses.filter(
    (clause) =>
      !objectiveFactsCoverClause(clause, args.currentFacts, args.verification) &&
      !checkTextCoversClause(clause, args.positiveCheckTexts)
  )
  return { totalClauses: clauses.length, unmatched }
}

export type DeliverableFileDriftState = {
  fact: PelagoDeliverableFileFact
  key: string
  currentSha256?: string
  liveReadError?: string
  changedAfterCheckOrAccept: boolean
  oldHashForWarning?: string
  latestAcceptance?: PelagoDeliverableAcceptanceEntry
}

/** Evaluates whether each tracked file's hash still matches its latest check and acceptance records. */
export function evaluateDeliverableFileDrift(
  ledger: PelagoDeliverableChecksLedger,
  liveHashes?: ReadonlyMap<string, CurrentFileHashResult>
): DeliverableFileDriftState[] {
  return ledger.fileFacts.map((fact) => {
    const key = normalizeDeliverablePathKey(fact.path)
    const live = liveHashes?.get(key)
    const currentSha256 = live ? (live.ok ? live.sha256 : undefined) : fact.sha256
    const liveReadError = live && !live.ok ? live.error : undefined
    const latestAcceptance = ledger.acceptances.findLast((acc) => Object.hasOwn(acc.fileHashes, key))
    const acceptedHash = latestAcceptance?.fileHashes[key]
    const latestCheck = ledger.reportChecks.findLast((chk) => Boolean(chk.fileHashes[key]))
    const latestCheckHash = latestCheck?.fileHashes[key]
    const acceptedCurrentAfterCheck = Boolean(
      latestAcceptance &&
        acceptedHash &&
        currentSha256 &&
        acceptedHash === currentSha256 &&
        (!latestCheck || latestAcceptance.acceptedAt >= latestCheck.recordedAt)
    )

    let changedAfterCheckOrAccept = false
    let oldHashForWarning: string | undefined
    if (acceptedHash && currentSha256 && acceptedHash !== currentSha256) {
      changedAfterCheckOrAccept = true
      oldHashForWarning = acceptedHash
    } else if (fact.sha256 && currentSha256 && fact.sha256 !== currentSha256) {
      changedAfterCheckOrAccept = true
      oldHashForWarning = fact.sha256
    } else if (
      latestCheckHash &&
      currentSha256 &&
      latestCheckHash !== currentSha256 &&
      !acceptedCurrentAfterCheck
    ) {
      changedAfterCheckOrAccept = true
      oldHashForWarning = latestCheckHash
    }
    return {
      fact,
      key,
      currentSha256,
      liveReadError,
      changedAfterCheckOrAccept,
      oldHashForWarning,
      latestAcceptance
    }
  })
}

export function entryMatchesCurrentFiles(
  fileHashes: Record<string, string>,
  currentByKey: ReadonlyMap<string, string | undefined>
): 'current' | 'stale' | 'unscoped' {
  const keys = Object.keys(fileHashes)
  if (keys.length === 0) {
    return 'unscoped'
  }
  let sawKnownFile = false
  for (const key of keys) {
    if (!currentByKey.has(key)) {
      continue
    }
    sawKnownFile = true
    const current = currentByKey.get(key)
    if (!current || fileHashes[key] !== current) {
      return 'stale'
    }
  }
  return sawKnownFile ? 'current' : 'unscoped'
}
