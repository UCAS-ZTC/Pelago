// Pure, deterministic, zero-LLM rule engine deciding whether an owner's own words explicitly approve a boundary action.
// All regex literals use ASCII \uXXXX escapes so server/orcad bundles remain 100% ASCII-clean.
import type {
  PelagoApprovalBoundary,
  PelagoBoundaryActionKind
} from '../../../shared/ztc-bots/pelago-approval-boundary'
import {
  hasImperativeActionClause,
  hasNegationOrHoldOrQuestion,
  stripInlineQuotes,
  stripQuotedAndCodeBlocks
} from './pelago-owner-said-so-clauses'

export { hasNegationOrHoldOrQuestion, stripQuotedAndCodeBlocks }

export type OwnerVerifiedMessage = {
  messageId: string
  sessionId: string
  text: string
  observedAt?: number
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
  destination?: string
  destinationAliases?: readonly string[]
  /** When set, EVERY target in this list must be named by the owner (multi-recipient mail, multi-pkg, multi-path). */
  requiredDestinations?: readonly OwnerSaidSoDestinationTarget[]
  /** Allowed ONLY for single-default `git_push` and single-registry `publish` (e.g. npm publish). */
  isSingleDefaultDestination?: boolean
  isPayment?: boolean
  isLastingDelete?: boolean
  gitPush?: OwnerSaidSoGitPushSpec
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
const EMAIL_FIND_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const URL_HOST_FIND_RE = /\bhttps?:\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,})/gi
const CHANNEL_MENTIONS: readonly { id: string; re: RegExp }[] = [
  { id: 'feishu', re: /(?:\u98de\u4e66|\u98db\u66f8|\bfeishu\b|\blark\b)/i },
  { id: 'telegram', re: /(?:\u7535\u62a5|\u96fb\u5831|\btelegram\b)/i },
  { id: 'slack', re: /\bslack\b/i },
  { id: 'dingtalk', re: /(?:\u9489\u9489|\u91d8\u91d8|\bdingtalk\b)/i },
  { id: 'weixin', re: /(?:\u5fae\u4fe1|\u4f01\u5fae|\bwechat\b|\bweixin\b)/i }
]
const REMOTE_NAME_RE = /\b(origin|upstream)\b/gi
const NAMED_BRANCH_PATTERNS: readonly RegExp[] = [
  /(?:\u63a8\u5230|\u63a8\u9001\u5230|\u63a8\u81f3)\s*(?:origin\s*(?:\u7684\s*)?)?([A-Za-z0-9._/-]{2,64})(?:\s*\u5206\u652f)?/gi,
  /(?:\u628a|\u5c07)\s*([A-Za-z0-9._/-]{2,64})\s*(?:\u5206\u652f)?\s*(?:\u63a8\u5230|\u63a8\u9001\u5230|\u63a8\u4e0a\u53bb|\u63a8\u9001)/gi,
  /\b([A-Za-z0-9._/-]{2,64})\s*\u5206\u652f/gi,
  /\bpush\s+([A-Za-z0-9._/-]{2,64})\s+to\b/gi,
  /\bpush(?:\s+it)?(?:\s+to|\s+origin)?\s+(?:branch\s+)?([A-Za-z0-9._/-]{2,64})\b/gi,
  /\bbranch\s+([A-Za-z0-9._/-]{2,64})\b/gi
]
const MAIN_BRANCH_ZH_RE = /\u4e3b\u5206\u652f/
const NON_BRANCH_WORDS = new Set([
  'origin', 'upstream', 'github', 'gitlab', 'remote', 'repo', 'repository', 'it', 'this', 'that',
  'code', 'changes', 'commits', 'commit', 'files', 'file', 'the', 'my', 'our', 'latest', 'new',
  'updated', 'everything', 'all', 'up', 'now', 'directly', 'please', 'when', 'done'
])

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function textMentionsToken(text: string, token: string): boolean {
  const trimmed = token.trim()
  if (!trimmed || trimmed.length < 2) {
    return false
  }
  const escaped = escapeRegex(trimmed)
  if (/^[A-Za-z0-9@._/:+-]+$/.test(trimmed)) {
    const startBound = /^[A-Za-z0-9_]/.test(trimmed) ? '(?:^|[^A-Za-z0-9_@.-])' : '(?:^|\\s|["\'`(\\[]|\\u300c|\\u300e)'
    const endBound = /[A-Za-z0-9_]$/.test(trimmed) ? '(?=$|[^A-Za-z0-9_@.-])' : '(?=$|\\s|["\'`),.!?;:\\]]|\\u3002|\\uff0c|\\u300d|\\u300f)'
    return new RegExp(`${startBound}${escaped}${endBound}`, 'i').test(text)
  }
  return text.toLowerCase().includes(trimmed.toLowerCase())
}

/** True when owner's message asks to delete *contents inside* a file (e.g. "把 report.md 里过时的内容删掉") rather than the file itself. */
function deletesContentsInsideFile(text: string, token: string): boolean {
  const escaped = escapeRegex(token.trim())
  if (!escaped) {
    return false
  }
  // `<file> 里/裡/中/内/內/里面/裡面` or `in/inside/from <file>`
  const zhInside = new RegExp(`${escaped}\\s*(?:\\u91cc\\u9762|\\u88e1\\u9762|\\u91cc|\\u88e1|\\u4e2d|\\u5185|\\u5167)`, 'i')
  const enInside = new RegExp(`\\b(?:in|inside|from|within)\\s+${escaped}(?=$|[^A-Za-z0-9_.-])`, 'i')
  return zhInside.test(text) || enInside.test(text)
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

function hasConflictingDestination(text: string, request: OwnerSaidSoActionRequest): boolean {
  const allowed = new Set(
    [
      request.destination,
      ...(request.destinationAliases ?? []),
      ...(request.requiredDestinations ?? []).flatMap((d) => [d.primary, ...(d.aliases ?? [])])
    ]
      .filter((v): v is string => Boolean(v && v.trim()))
      .map((v) => v.trim().toLowerCase())
  )
  if (request.actionKind === 'send_mail') {
    const mentioned = [...text.matchAll(EMAIL_FIND_RE)].map((m) => m[0].toLowerCase())
    return mentioned.length > 0 && !mentioned.some((email) => allowed.has(email))
  }
  if (request.actionKind === 'send_im') {
    const mentioned = CHANNEL_MENTIONS.filter((c) => c.re.test(text)).map((c) => c.id)
    if (mentioned.length > 0 && request.destination && request.destination !== 'auto') {
      return !mentioned.includes(request.destination.toLowerCase())
    }
    return false
  }
  if (request.actionKind === 'git_push') {
    const mentionedRemotes = [...text.matchAll(REMOTE_NAME_RE)].map((m) => m[1]!.toLowerCase())
    const remote = request.gitPush?.remote?.toLowerCase()
    if (mentionedRemotes.length > 0 && remote && !mentionedRemotes.includes(remote)) {
      return true
    }
  }
  if (request.actionKind === 'web_send') {
    const hosts = [...text.matchAll(URL_HOST_FIND_RE)].map((m) => m[1]!.toLowerCase())
    return hosts.length > 0 && !hosts.some((h) => allowed.has(h))
  }
  return false
}

function violatesGitPushRule(
  text: string,
  gitPush: OwnerSaidSoGitPushSpec,
  destinationAliases: readonly string[] = []
): boolean {
  if (gitPush.isForce || gitPush.isDeleteRemoteBranch) {
    return true
  }
  const ignored = new Set(destinationAliases.map((a) => a.trim().toLowerCase()).filter(Boolean))
  const namedBranches = extractNamedBranches(text, ignored)
  const targetBranch = gitPush.branch?.toLowerCase()
  if (gitPush.differsFromCurrentBranch) {
    if (!targetBranch || (!namedBranches.includes(targetBranch) && !textMentionsToken(text, targetBranch))) {
      return true
    }
  }
  if (namedBranches.length === 0) {
    return false
  }
  const namesMain = namedBranches.some((b) => b === 'main' || b === 'master')
  const namesNonMain = namedBranches.some((b) => b !== 'main' && b !== 'master')
  if ((gitPush.isMainBranch || targetBranch === 'main' || targetBranch === 'master') && namesNonMain && !namesMain) {
    return true
  }
  if (targetBranch && !namedBranches.includes(targetBranch)) {
    return true
  }
  return false
}

function matchesSingleTarget(
  text: string,
  target: OwnerSaidSoDestinationTarget,
  isLastingDelete: boolean
): boolean {
  const fullCandidates = [target.primary, ...(target.aliases ?? [])].filter((v) => v.trim().length > 0)
  if (isLastingDelete) {
    const allNames = [...fullCandidates, ...(target.fileName ? [target.fileName] : [])]
    if (allNames.some((name) => deletesContentsInsideFile(text, name))) {
      return false
    }
    if (target.insideWorkspace === false) {
      // Outside workspace: require full path OR both filename and immediate parent folder name.
      if (fullCandidates.some((tok) => textMentionsToken(text, tok))) {
        return true
      }
      return Boolean(
        target.fileName &&
          target.parentDirName &&
          textMentionsToken(text, target.fileName) &&
          textMentionsToken(text, target.parentDirName)
      )
    }
    return allNames.some((tok) => textMentionsToken(text, tok))
  }
  return fullCandidates.some((tok) => textMentionsToken(text, tok))
}

function matchesDestination(text: string, request: OwnerSaidSoActionRequest): boolean {
  if (hasConflictingDestination(text, request)) {
    return false
  }
  const isDel = request.isLastingDelete === true || request.actionKind === 'lasting_delete'
  if (request.requiredDestinations && request.requiredDestinations.length > 0) {
    return request.requiredDestinations.every((target) => matchesSingleTarget(text, target, isDel))
  }
  const candidates = [request.destination, ...(request.destinationAliases ?? [])].filter(
    (v): v is string => Boolean(v && v.trim())
  )
  if (isDel && candidates.some((tok) => deletesContentsInsideFile(text, tok))) {
    return false
  }
  const explicitlyNamed = candidates.some((token) => textMentionsToken(text, token))
  if (explicitlyNamed) {
    return true
  }
  // Default-destination pass is allowed ONLY for single-default git push and single-registry publish (e.g. npm publish).
  if (request.isPayment || isDel || !SINGLE_DEFAULT_ACTIONS.has(request.actionKind)) {
    return false
  }
  return request.isSingleDefaultDestination === true
}

/**
 * Evaluates verified owner messages (ordered oldest -> newest) against an action request.
 * If a newer message negates, asks, or holds, earlier messages are NOT consulted.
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
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i]!
    const clean = stripQuotedAndCodeBlocks(msg.text)
    if (!clean) {
      continue
    }
    if (hasNegationOrHoldOrQuestion(clean, request.actionKind)) {
      return null
    }
    if (!hasImperativeActionClause(clean, request.actionKind)) {
      continue
    }
    const unquoted = stripInlineQuotes(clean)
    if (
      request.gitPush &&
      violatesGitPushRule(unquoted, request.gitPush, [
        ...(request.destination ? [request.destination] : []),
        ...(request.destinationAliases ?? [])
      ])
    ) {
      continue
    }
    if (!matchesDestination(clean, request)) {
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
