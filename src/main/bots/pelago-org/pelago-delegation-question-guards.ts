// Semantic deduplication, cycle detection, and approval-bypass redirection for delegation questions.
import type {
  PelagoDelegationQuestionHop,
  PelagoDelegationQuestionRecord
} from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { BOT_ORCA_CLI } from '../bot-cli-command'

const POLITE_PREFIX_RE =
  /^(?:\u8bf7\u95ee\u4e00\u4e0b|\u8bf7\u95ee|\u60f3\u95ee\u4e00\u4e0b|\u60f3\u786e\u8ba4\u4e00\u4e0b|\u9ebb\u70e6\u786e\u8ba4\u4e00\u4e0b|\u9ebb\u70e6\u786e\u8ba4|\u80fd\u5426\u786e\u8ba4|\u8bf7\u786e\u8ba4|\u95ee\u4e00\u4e0b|please\s+confirm|could\s+you\s+confirm|can\s+you\s+confirm|please\s+tell\s+me|quick\s+question|question)\s*[:\uff1a,\uff0c]?\s*/iu
const STRIP_PUNCT_RE = /[\s?!.,;:()[\]{}"'`~@#$%^&*+=|\\/<>\u2014\u2013\-\uff1f\u3002\uff01\uff0c\u3001\uff1b\uff1a\uff08\uff09\u3010\u3011\u300a\u300b\u300c\u300d\u300e\u300f\u201c\u201d\u2018\u2019]/gu

/** Canonical normalized form used for duplicate question detection across English and CJK text. */
export function normalizeQuestionForDedup(raw: string): string {
  const trimmed = raw.trim().replace(POLITE_PREFIX_RE, '')
  return trimmed.replace(STRIP_PUNCT_RE, '').toLowerCase()
}

function bigrams(str: string): Set<string> {
  const out = new Set<string>()
  if (str.length < 2) {
    if (str.length === 1) {
      out.add(str)
    }
    return out
  }
  for (let i = 0; i < str.length - 1; i += 1) {
    out.add(str.slice(i, i + 2))
  }
  return out
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = bigrams(a)
  const setB = bigrams(b)
  if (setA.size === 0 || setB.size === 0) {
    return 0
  }
  let shared = 0
  for (const gram of setA) {
    if (setB.has(gram)) {
      shared += 1
    }
  }
  const union = setA.size + setB.size - shared
  return union === 0 ? 0 : shared / union
}

function normalizedOptionsKey(options?: readonly string[]): string {
  if (!options || options.length === 0) {
    return ''
  }
  return options
    .map((entry) => normalizeQuestionForDedup(entry))
    .filter(Boolean)
    .sort()
    .join('|')
}

/** True when two questions on the same task ask essentially the same thing. */
export function areQuestionsSemanticallySame(
  a: { text: string; norm?: string; options?: readonly string[] },
  b: { text: string; norm?: string; options?: readonly string[] }
): boolean {
  const normA = a.norm || normalizeQuestionForDedup(a.text)
  const normB = b.norm || normalizeQuestionForDedup(b.text)
  if (!normA || !normB) {
    return false
  }
  if (normA === normB) {
    return true
  }
  const minLen = Math.min(normA.length, normB.length)
  const maxLen = Math.max(normA.length, normB.length)
  if (minLen >= 6 && (normA.includes(normB) || normB.includes(normA)) && minLen / maxLen >= 0.78) {
    return true
  }
  const sim = jaccardSimilarity(normA, normB)
  if (minLen >= 6 && sim >= 0.78) {
    return true
  }
  const optA = normalizedOptionsKey(a.options)
  const optB = normalizedOptionsKey(b.options)
  if (optA && optA === optB && sim >= 0.52) {
    return true
  }
  return false
}

const SKIP_STEP_PATTERNS: readonly RegExp[] = [
  /\b(?:skip|bypass|omit|waive)\s+(?:a\s+|the\s+|this\s+|that\s+)?(?:step|steps|check|checks|gate|verification|verify|test|tests|review|validation|lint|approval)\b/i,
  /(?:\u8df3\u8fc7|\u7ed5\u8fc7|\u7565\u8fc7|\u514d\u53bb|\u7701\u7565|\u4e0d\u7528\u8dd1|\u4e0d\u505a).{0,10}(?:\u6b65\u9aa4|\u68c0\u67e5|\u6821\u9a8c|\u6d4b\u8bd5|\u6838\u9a8c|\u5173\u53e3|\u5ba1\u6279|\u6d41\u7a0b|\u9a8c\u8bc1)/u
]

const OUTSIDE_TOOL_PATTERNS: readonly RegExp[] = [
  /\b(?:use|run|call|enable|grant|unlock|allow|approve)\b.{0,32}\b(?:outside\s+tool|tool\s+outside|restricted\s+tool|unapproved\s+tool|permission|privileged|bypass\s+approval|skip\s+approval)\b/i,
  /(?:\u4f7f\u7528|\u7528|\u542f\u7528|\u5f00\u653e|\u6388\u4e88|\u7533\u8bf7|\u5141\u8bb8).{0,12}(?:\u6743\u9650\u5916|\u6743\u9650\u4e4b\u5916|\u6743\u9650\u4ee5\u5916|\u5916\u90e8\u5de5\u5177|\u53d7\u9650\u5de5\u5177|\u672a\u6388\u6743\u5de5\u5177|\u5de5\u5177\u6743\u9650|\u4e34\u65f6\u6743\u9650|\u514d\u5ba1\u6279|\u8d8a\u8fc7\u5ba1\u6279)/u,
  /(?:\u8d8a\u8fc7|\u7ed5\u8fc7|\u514d\u53bb|\u8df3\u8fc7).{0,6}\u5ba1\u6279/u
]

export type ApprovalRedirectMatch = {
  kind: 'skip-step' | 'use-tool'
  message: string
}

/** Detects approval-shaped requests smuggled into a question and tells the employee the right approval command. */
export function detectApprovalRequestInQuestion(
  question: string,
  agent: string
): ApprovalRedirectMatch | null {
  const skipHit = SKIP_STEP_PATTERNS.some((re) => re.test(question))
  const toolHit = !skipHit && OUTSIDE_TOOL_PATTERNS.some((re) => re.test(question))
  if (!skipHit && !toolHit) {
    return null
  }
  const kind: 'skip-step' | 'use-tool' = skipHit ? 'skip-step' : 'use-tool'
  const directCmd = `call native tool \`approval_request\` with \`kind: "${kind}"\`, \`what\`, and \`why\``
  const cliCmd = `run \`${BOT_ORCA_CLI} bot approval request --kind ${kind} --what "<step or tool>" --why "<why>"\``
  const how = agent === 'pelago-direct' ? directCmd : cliCmd
  return {
    kind,
    message:
      kind === 'skip-step'
        ? `Skipping a required step or check needs formal approval, not a delegation question. Please ${how}.`
        : `Using a tool or permission outside your current scope needs formal approval, not a delegation question. Please ${how}.`
  }
}

/**
 * Computes all bot IDs that must not receive this question because routing to them would form a loop
 * (either revisiting a hop or creating an A -> B -> ... -> A waiting cycle across open questions).
 */
export function collectQuestionCycleBlockedBotIds(args: {
  askerBotId: string | null
  openQuestions: readonly PelagoDelegationQuestionRecord[]
  existingHops?: readonly PelagoDelegationQuestionHop[]
}): Set<string> {
  const blocked = new Set<string>()
  if (args.askerBotId) {
    blocked.add(args.askerBotId)
  }
  for (const hop of args.existingHops ?? []) {
    if (hop.botId) {
      blocked.add(hop.botId)
    }
  }
  if (!args.askerBotId) {
    return blocked
  }
  // Build reverse wait edges: if X has an open upward question currently targeting Y (or passing through Y),
  // then Y -> X means X is waiting on Y; any bot reachable from askerBotId is already waiting on askerBotId.
  const waitingOn = new Map<string, Set<string>>()
  const addEdge = (target: string, waiter: string): void => {
    let set = waitingOn.get(target)
    if (!set) {
      set = new Set()
      waitingOn.set(target, set)
    }
    set.add(waiter)
  }
  for (const q of args.openQuestions) {
    if (q.status !== 'open' || q.direction !== 'upward' || !q.askerBotId) {
      continue
    }
    if (q.currentTargetBotId) {
      addEdge(q.currentTargetBotId, q.askerBotId)
    }
    for (const hop of q.hopChain) {
      if (hop.botId && hop.botId !== q.askerBotId) {
        addEdge(hop.botId, q.askerBotId)
      }
    }
  }
  const queue = [args.askerBotId]
  while (queue.length > 0) {
    const curr = queue.shift()!
    for (const waiter of waitingOn.get(curr) ?? []) {
      if (!blocked.has(waiter)) {
        blocked.add(waiter)
        queue.push(waiter)
      }
    }
  }
  return blocked
}
