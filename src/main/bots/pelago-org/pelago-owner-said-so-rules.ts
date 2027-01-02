// Pure, deterministic, zero-LLM rule engine deciding whether an owner's own words explicitly approve a boundary action.
// Positive-grammar-only (Round 3): a clause must be completely consumed with zero leftover content words; when in doubt, return null.
// All regex literals use ASCII \uXXXX escapes so server/orcad bundles remain 100% ASCII-clean.
import type {
  PelagoApprovalBoundary,
  PelagoBoundaryActionKind
} from '../../../shared/ztc-bots/pelago-approval-boundary'
import {
  hasNegationOrHoldOrQuestion,
  hasTargetExclusionOrReservation,
  maskInlineQuotes,
  splitIntoClauses,
  stripQuotedAndCodeBlocks,
  wantsWordBeforeOrder
} from './pelago-owner-said-so-clauses'
import {
  hasUniqueEarlierOutwardDestination,
  parsePositiveOrderClause,
  parseStrictDeleteClause
} from './pelago-owner-said-so-grammar'
import { ownerNamedCommand } from './pelago-owner-said-so-command'
import { holdsBackRename, ownerNamedRenames, type OwnerRename } from './pelago-owner-said-so-rename'
import { matchQuestionPairedRelativeDelete, questionLists } from './pelago-owner-said-so-questions'
import { isAboutThatServer, ownerNamedServerWork, type OwnerServerWork } from './pelago-owner-said-so-server'

export { hasNegationOrHoldOrQuestion, stripQuotedAndCodeBlocks }

export type OwnerVerifiedMessage = {
  messageId: string
  sessionId: string
  text: string
  observedAt?: number
  /** When this message is the owner's verified answer to a question card, to delegation_ask, or typed right below what
   *  the employee wrote. */
  questionContext?: string
  /** The choices of that one question, in the order the owner saw them. */
  questionOptions?: readonly string[]
  /** Answered by choosing what the employee wrote: counts for the files of that question alone. */
  isTicked?: boolean
}

export type OwnerSaidSoGitPushSpec = {
  remote?: string
  branch?: string
  isForce?: boolean
  isDeleteRemoteBranch?: boolean
  isMainBranch?: boolean
  /** True when the pushed branch differs from HEAD (or HEAD is unknown), so owner must name it explicitly. */
  differsFromCurrentBranch?: boolean
}

export type OwnerSaidSoDestinationTarget = {
  /** Primary canonical or display identifier (e.g. email, package name, file path). */
  primary: string
  /** Optional alternative spellings (e.g. repo slug, basename). */
  aliases?: readonly string[]
  /** For `lasting_delete`: true only when target lives inside the employee's own workspace. */
  insideWorkspace?: boolean
  /** For `lasting_delete` outside workspace: basename + parent directory name both mentioned counts. */
  fileName?: string
  parentDirName?: string
}

export type OwnerSaidSoActionRequest = {
  boundary: PelagoApprovalBoundary
  actionKind: PelagoBoundaryActionKind
  /** Distinguishes `gh`/`glab` PR, issue, and release actions from `git push`. */
  ghSubAction?: 'pr' | 'issue' | 'release'
  destination?: string
  destinationAliases?: readonly string[]
  /** When set, EVERY target in this list must be named by the owner in the approving clause. */
  requiredDestinations?: readonly OwnerSaidSoDestinationTarget[]
  /** Allowed ONLY for single-default `git_push` and single-registry `publish` (e.g. npm publish). */
  isSingleDefaultDestination?: boolean
  isPayment?: boolean
  isLastingDelete?: boolean
  gitPush?: OwnerSaidSoGitPushSpec
  serverWork?: OwnerServerWork
  /** Only opens a page of a program on this computer, at this port. */
  localLookPort?: number
  /** A command that has no other name than itself: the owner has to have written it out. */
  commandLine?: string
  /** Files that only get a free name in their folder. Without `requiredDestinations` they are all there is to it. */
  renames?: readonly OwnerRename[]
}

export type OwnerSaidSoApproval = {
  messageId: string
  sessionId: string
  excerpt: string
  boundary: PelagoApprovalBoundary
  destination?: string
}

const SINGLE_ASK_BOUNDARIES = new Set<PelagoApprovalBoundary>(['secret', 'unclear', 'outside_folder', 'skip_step'])
const SINGLE_DEFAULT_ACTIONS = new Set<PelagoBoundaryActionKind>(['git_push', 'publish'])
const REMOTE_NAME_RE = /\b(origin|upstream)\b/gi
const NAMED_BRANCH_PATTERNS: readonly RegExp[] = [
  /(?:\u63a8\u5230|\u63a8\u9001\u5230|\u63a8\u81f3)\s*(?:origin\s*(?:\u7684\s*)?)?([A-Za-z0-9._/:-]{2,128})(?:\s*\u5206\u652f)?/gi,
  /(?:\u628a|\u5c07|\u5c06)\s*([A-Za-z0-9._/:-]{2,128})\s*(?:\u5206\u652f)?\s*(?:\u63a8\u5230|\u63a8\u9001\u5230|\u63a8\u4e0a\u53bb|\u63a8\u9001)/gi,
  /\b([A-Za-z0-9._/:-]{2,128})\s*\u5206\u652f/gi,
  /\bpush\s+([A-Za-z0-9._/:-]{2,128})\s+to\b/gi,
  /\bpush(?:\s+it)?(?:\s+to|\s+origin)?\s+(?:branch\s+)?([A-Za-z0-9._/:-]{2,128})\b/gi,
  /\bbranch\s+([A-Za-z0-9._/:-]{2,128})\b/gi
]
const MAIN_BRANCH_ZH_RE = /\u4e3b\u5206\u652f/
const NON_BRANCH_WORDS = new Set([
  'origin', 'upstream', 'github', 'gitlab', 'remote', 'repo', 'repository', 'it', 'this', 'that',
  'code', 'changes', 'commits', 'commit', 'files', 'file', 'the', 'my', 'our', 'latest', 'new',
  'updated', 'everything', 'all', 'up', 'now', 'directly', 'please', 'when', 'done'
])

function collectTargetTokens(request: OwnerSaidSoActionRequest): string[] {
  const raw = [
    request.destination,
    ...(request.destinationAliases ?? []),
    ...(request.requiredDestinations ?? []).flatMap((d) => [
      d.primary,
      ...(d.aliases ?? []),
      ...(d.fileName ? [d.fileName] : [])
    ]),
    request.gitPush?.branch,
    ...(request.renames ?? []).flatMap(({ from, to }) => [from, to])
  ]
  return [...new Set(raw.filter((v): v is string => Boolean(v && v.trim())).map((v) => v.trim()))]
}

function extractNamedBranches(text: string, ignoredTokens: ReadonlySet<string>): string[] {
  const found = new Set<string>()
  if (MAIN_BRANCH_ZH_RE.test(text)) {
    found.add('main')
  }
  for (const pattern of NAMED_BRANCH_PATTERNS) {
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      const candidate = (match[1] ?? '').trim().replace(/^['"`]|['"`]$/g, '')
      const lower = candidate.toLowerCase()
      if (candidate && !NON_BRANCH_WORDS.has(lower) && !ignoredTokens.has(lower) && !candidate.includes('://')) {
        found.add(lower)
      }
    }
  }
  return [...found]
}

function violatesMessageGitPushRule(
  text: string,
  gitPush: OwnerSaidSoGitPushSpec,
  ignoredAliases: readonly string[]
): boolean {
  if (gitPush.isForce || gitPush.isDeleteRemoteBranch) {
    return true
  }
  const mentionedRemotes = [...text.matchAll(REMOTE_NAME_RE)].map((m) => m[1]!.toLowerCase())
  const remote = gitPush.remote?.toLowerCase()
  if (mentionedRemotes.length > 0 && remote && !mentionedRemotes.includes(remote)) {
    return true
  }
  const ignored = new Set(ignoredAliases.map((a) => a.trim().toLowerCase()).filter(Boolean))
  const namedBranches = extractNamedBranches(text, ignored)
  if (namedBranches.length === 0) {
    return false
  }
  const targetBranch = gitPush.branch?.toLowerCase()
  const namesMain = namedBranches.some((b) => b === 'main' || b === 'master')
  const namesNonMain = namedBranches.some((b) => b !== 'main' && b !== 'master')
  if ((gitPush.isMainBranch || targetBranch === 'main' || targetBranch === 'master') && namesNonMain && !namesMain) {
    return true
  }
  return Boolean(targetBranch && !namedBranches.includes(targetBranch))
}

function clauseSatisfiesRequest(
  clauses: readonly string[],
  idx: number,
  fullMasked: string,
  request: OwnerSaidSoActionRequest
): boolean {
  const clause = clauses[idx]!
  const isDel = request.isLastingDelete === true || request.actionKind === 'lasting_delete'
  const parsed = isDel
    ? parseStrictDeleteClause(clause, request)
    : parsePositiveOrderClause(clause, request)
  if (!parsed) {
    return false
  }
  if (request.gitPush?.differsFromCurrentBranch && !parsed.matchedBranch) {
    return false
  }
  // Required destinations MUST all be named in THIS clause (or unique earlier outward destination when 1 dest).
  if (request.requiredDestinations && request.requiredDestinations.length > 0) {
    const allNamedInClause = request.requiredDestinations.every((_, id) => parsed.matchedTargetIds.has(id))
    if (allNamedInClause) {
      return true
    }
    if (!isDel && !parsed.hasExplicitDestination) {
      return hasUniqueEarlierOutwardDestination(clauses, idx, fullMasked, request)
    }
    return false
  }
  if (parsed.hasExplicitDestination) {
    return true
  }
  if (!isDel && hasUniqueEarlierOutwardDestination(clauses, idx, fullMasked, request)) {
    return true
  }
  // Default-destination pass is allowed ONLY for single-default git push and single-registry publish (never gh/delete/pay).
  if (
    request.isPayment ||
    isDel ||
    request.ghSubAction ||
    !SINGLE_DEFAULT_ACTIONS.has(request.actionKind)
  ) {
    return false
  }
  return request.isSingleDefaultDestination === true
}

/** A look changes nothing and stays on this computer, so it is enough that the owner wrote this very address, also in a
 *  question ("what does http://127.0.0.1:8080 say?"), and did not say to leave it alone. */
function namesLocalAddress(text: string, port: number): boolean {
  return text
    .split(/[\n\u3002\uff01!\uff1b;\uff0c]/)
    .some(
      (part) =>
        new RegExp(`(?:^|[^\\w.-])(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${port}(?!\\d)`, 'i').test(part) &&
        !/\u4e0d|\u522b|\u5225|\u52ff|\u7981|\b(?:not|n't|never|without|except)\b/i.test(part)
    )
}

/**
 * Evaluates verified owner messages (ordered oldest -> newest) against an action request.
 * If a newer message negates, asks, defers, conditions, reserves, or holds, earlier messages are NOT consulted.
 */
export function matchOwnerSaidSo(
  messages: readonly OwnerVerifiedMessage[],
  request: OwnerSaidSoActionRequest
): OwnerSaidSoApproval | null {
  if (SINGLE_ASK_BOUNDARIES.has(request.boundary)) {
    return null
  }
  if (request.gitPush && (request.gitPush.isForce || request.gitPush.isDeleteRemoteBranch)) {
    return null
  }
  const targetTokens = collectTargetTokens(request)
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!
    const clean = stripQuotedAndCodeBlocks(msg.text)
    if (!clean) {
      continue
    }
    if (request.localLookPort !== undefined && namesLocalAddress(clean, request.localLookPort)) {
      return {
        messageId: msg.messageId,
        sessionId: msg.sessionId,
        excerpt: clean.replace(/\s+/g, ' ').trim().slice(0, 120),
        boundary: request.boundary,
        ...(request.destination ? { destination: request.destination } : {})
      }
    }
    if (hasNegationOrHoldOrQuestion(clean, request.actionKind) || (request.renames && holdsBackRename(clean))) {
      return null
    }
    if (
      msg.questionContext &&
      !request.renames &&
      isAboutThatServer(msg.questionContext, request) &&
      matchQuestionPairedRelativeDelete(clean, msg.questionContext, request, msg.questionOptions)
    ) {
      return {
        messageId: msg.messageId,
        sessionId: msg.sessionId,
        excerpt: clean.replace(/\s+/g, ' ').trim().slice(0, 120),
        boundary: request.boundary,
        ...(request.destination ? { destination: request.destination } : {})
      }
    }
    if (msg.isTicked) {
      if (request.isLastingDelete && questionLists(msg.questionContext ?? '', request)) {
        return null
      }
      continue
    }
    const byCommand = request.commandLine ? ownerNamedCommand(clean, request.commandLine) : false
    if (byCommand === null) {
      return null
    }
    const masked = maskInlineQuotes(clean, targetTokens)
    const clauses = splitIntoClauses(masked)
    if (hasTargetExclusionOrReservation(clauses, targetTokens)) {
      return null
    }
    if (
      request.gitPush &&
      violatesMessageGitPushRule(masked, request.gitPush, [
        ...(request.destination ? [request.destination] : []),
        ...(request.destinationAliases ?? [])
      ])
    ) {
      continue
    }
    const isOrdered = (): boolean =>
      clauses.some(
        (_, idx) =>
          clauseSatisfiesRequest(clauses, idx, masked, request) && !wantsWordBeforeOrder(clauses, idx)
      )
    const matched =
      byCommand ||
      (request.serverWork
        ? ownerNamedServerWork(masked, request.serverWork, msg.questionContext)
        : !request.commandLine &&
          (!request.renames || ownerNamedRenames(clauses, request.renames)) &&
          ((request.renames && !request.requiredDestinations) || isOrdered()))
    if (!matched) {
      // What was said before the question is settled by the answer to it.
      if (request.isLastingDelete && msg.questionContext && questionLists(msg.questionContext, request)) {
        return null
      }
      continue
    }
    return {
      messageId: msg.messageId,
      sessionId: msg.sessionId,
      excerpt: clean.replace(/\s+/g, ' ').trim().slice(0, 120),
      boundary: request.boundary,
      ...(request.destination ? { destination: request.destination } : {})
    }
  }
  return null
}
