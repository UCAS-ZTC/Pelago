// Pure rules for shared-folder same-name overwrite protection: owner explicit overwrite parsing
// and plain-language collision wording. All regex literals use ASCII \uXXXX escapes.
import { basename, extname } from 'node:path'
import { formatUndoClockTime } from './pelago-employee-file-undo-types'
import {
  hasNegationOrHoldOrQuestion,
  hasTargetExclusionOrReservation,
  maskInlineQuotes,
  splitIntoClauses,
  stripQuotedAndCodeBlocks,
  textMentionsToken
} from './pelago-owner-said-so-clauses'
import type { OwnerVerifiedMessage } from './pelago-owner-said-so-rules'

export { evaluateDelegationOverwriteAllowance } from './pelago-shared-file-delegation-rules'

export type SharedFileAuthorInfo = {
  botId: string | null
  actorName: string | null
  actorKind: 'bot' | 'owner' | 'unknown'
  writtenAt: number | null
  delegationId: string | null
  source: 'audit' | 'artifact' | 'delegation' | 'in_flight' | 'unknown'
}

export type SharedFileAllowReason =
  | 'not_existing'
  | 'self_authored'
  | 'owner_explicit'
  | 'no_record'
  | 'standing_order'
  | 'delegation_handed'
  | 'delegation_rework'
  | 'delegation_takeover'

export type SharedFileOverwriteDecision =
  | { kind: 'allow'; reason: SharedFileAllowReason }
  | { kind: 'allow_records_unavailable'; note: string }
  | { kind: 'block'; message: string; suggestedFileName: string; author: SharedFileAuthorInfo }

// Explicit owner overwrite / replace verbs (Simplified/Traditional Chinese + English, ASCII escapes only).
const OVERWRITE_VERB_RE =
  /(?:\u8986\u76d6|\u8986\u84cb|\u66ff\u6362|\u66ff\u63db|\u9876\u6389|\u9802\u6389|\u91cd\u5199|\u91cd\u5beb|\u8986\u5199|\u8986\u5beb|\b(?:overwrite|overwriting|replace|replacing|clobber|supersede|rewrite\s+in\s+place)\b)/i

// Explicit negation directed at overwriting/replacing so "don't overwrite foo.xlsx" never passes.
const NEGATED_OVERWRITE_RE =
  /(?:(?:\u4e0d|\u522b|\u5225|\u52ff|\u5207\u52ff|\u4e0d\u8981|\u4e0d\u80fd|\u4e0d\u5f97|\u4e0d\u51c6|\u5148\u522b|\u5148\u5225|\u5148\u4e0d)[\u53bb\u76f4\u63a5\u81ea\u884c]{0,3}\s*(?:\u8986\u76d6|\u8986\u84cb|\u66ff\u6362|\u66ff\u63db|\u9876\u6389|\u9802\u6389|\u91cd\u5199|\u91cd\u5beb|\u8986\u5199|\u8986\u5beb)|\b(?:don'?t|do\s+not|never|not|no|without)\s+(?:\w+\s+){0,2}(?:overwrite|overwriting|replace|replacing|clobber|rewrite)\b)/i

function targetNameTokens(absPath: string): string[] {
  const base = basename(absPath).trim()
  const ext = extname(base)
  const stem = ext && base.length > ext.length ? base.slice(0, -ext.length).trim() : ''
  const norm = absPath.replaceAll('\\', '/').trim()
  return [...new Set([base, ...(stem.length >= 2 ? [stem] : []), norm].filter(Boolean))]
}

/**
 * True when the owner's verified host-typed words explicitly instruct overwriting/replacing this file.
 * Scans newest -> oldest; a newer negation, hold, question, or exclusion stops immediately.
 */
export function matchesOwnerExplicitOverwrite(
  messages: readonly OwnerVerifiedMessage[],
  absPath: string
): OwnerVerifiedMessage | null {
  const tokens = targetNameTokens(absPath)
  if (tokens.length === 0) {
    return null
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!
    const clean = stripQuotedAndCodeBlocks(msg.text)
    if (!clean) {
      continue
    }
    if (hasNegationOrHoldOrQuestion(clean) || NEGATED_OVERWRITE_RE.test(clean)) {
      return null
    }
    const masked = maskInlineQuotes(clean, tokens)
    const clauses = splitIntoClauses(masked)
    if (hasTargetExclusionOrReservation(clauses, tokens)) {
      return null
    }
    const mentionsFile = tokens.some((tok) => textMentionsToken(masked, tok))
    if (mentionsFile && OVERWRITE_VERB_RE.test(masked)) {
      return msg
    }
  }
  return null
}

/** Returns the corresponding in-place editing tool name for a whole-file creation tool, or null for binary deliverables. */
export function editToolHintForCreationTool(
  toolName: string,
  invokedViaEmployeeCli?: boolean
): string | null {
  switch (toolName) {
    case 'create_spreadsheet':
      return invokedViaEmployeeCli ? 'pelago bot doc edit' : 'edit_spreadsheet'
    case 'create_document':
      return invokedViaEmployeeCli ? 'pelago bot doc edit' : 'edit_document'
    case 'generate_presentation':
      return invokedViaEmployeeCli ? 'pelago bot doc edit' : 'edit_presentation'
    case 'write_file':
      return invokedViaEmployeeCli ? 'pelago bot doc edit' : 'edit_file'
    default:
      return null
  }
}

function describeAuthorWhoWhen(author: SharedFileAuthorInfo): string {
  const timeText = author.writtenAt !== null ? ` at ${formatUndoClockTime(author.writtenAt)}` : ''
  if (author.actorName) {
    return `written by ${author.actorName}${timeText}`
  }
  if (author.actorKind === 'owner') {
    return `placed by the owner${timeText}`
  }
  return 'placed by someone else or from an unknown source'
}

/** Short 1-2 sentence collision message naming who wrote the file (when known), how to edit it, and a free filename. */
export function formatSharedFileCollisionMessage(input: {
  fileName: string
  author: SharedFileAuthorInfo
  suggestedFileName: string
  toolName: string
  invokedViaEmployeeCli?: boolean
  isNativeOtherEngineWrite?: boolean
  /** The caller's own file, which somebody else changed after this time. */
  changedSince?: number | null
}): string {
  const whoWhen =
    input.changedSince === undefined
      ? describeAuthorWhoWhen(input.author)
      : `your own, but your owner or somebody else changed it after you wrote it${input.changedSince === null ? '' : ` at ${formatUndoClockTime(input.changedSince)}`}`
  const editHint = input.isNativeOtherEngineWrite
    ? 'your file editing tool (partial edit)'
    : editToolHintForCreationTool(input.toolName, input.invokedViaEmployeeCli)
  if (editHint) {
    return `"${input.fileName}" already exists in this shared folder (${whoWhen}); refusing to overwrite it. If you mean to edit that file, use ${editHint}; otherwise choose another name such as "${input.suggestedFileName}".`
  }
  return `"${input.fileName}" already exists in this shared folder (${whoWhen}); refusing to overwrite it. Choose another name such as "${input.suggestedFileName}".`
}
