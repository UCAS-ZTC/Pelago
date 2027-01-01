// Strict exact-after-normalization deduplication, cycle detection, and approval reminders for delegation questions.
import type {
  PelagoDelegationQuestionHop,
  PelagoDelegationQuestionRecord
} from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'

// Fixed list of polite prefixes (Simplified Chinese, Traditional Chinese, English) stripped before exact comparison.
const POLITE_PREFIX_RE =
  /^(?:\u8bf7\u95ee\u4e00\u4e0b|\u8acb\u554f\u4e00\u4e0b|\u8bf7\u95ee|\u8acb\u554f|\u60f3\u95ee\u4e00\u4e0b|\u60f3\u554f\u4e00\u4e0b|\u60f3\u786e\u8ba4\u4e00\u4e0b|\u60f3\u78ba\u8a8d\u4e00\u4e0b|\u9ebb\u70e6\u786e\u8ba4\u4e00\u4e0b|\u9ebb\u7169\u78ba\u8a8d\u4e00\u4e0b|\u9ebb\u70e6\u786e\u8ba4|\u9ebb\u7169\u78ba\u8a8d|\u80fd\u5426\u786e\u8ba4|\u80fd\u5426\u78ba\u8a8d|\u8bf7\u786e\u8ba4|\u8acb\u78ba\u8a8d|\u95ee\u4e00\u4e0b|\u554f\u4e00\u4e0b|\u9ebb\u70e6|\u9ebb\u7169|please\s+confirm|could\s+you\s+confirm|can\s+you\s+confirm|would\s+you\s+confirm|please\s+tell\s+me|could\s+you\s+tell\s+me|can\s+you\s+tell\s+me|quick\s+question|question)\s*[:\uff1a,\uff0c]?\s*/iu

// Fixed list of polite words & modal filler particles stripped without altering substantive nouns, numbers, or choices.
const EN_FILLER_RE = /\b(?:please|kindly|just)\b/giu
const CJK_FILLER_RE =
  /(?:\u8bf7\u95ee|\u8acb\u554f|\u4e00\u4e0b|[\u7684\u4e86\u5417\u55ce\u5462\u5427\u554a\u5440\u561b\u54e6\u5594\u5566])/gu
const STRIP_PUNCT_RE =
  /[\s?!.,;:()[\]{}"'`~@#$%^&*+=|\\/<>\u2014\u2013\-\uff1f\u3002\uff01\uff0c\u3001\uff1b\uff1a\uff08\uff09\u3010\u3011\u300a\u300b\u300c\u300d\u300e\u300f\u201c\u201d\u2018\u2019]/gu

/** Canonical normalized form used for strict exact-match duplicate question detection. */
export function normalizeQuestionForDedup(raw: string): string {
  const withoutPrefix = raw.trim().replace(POLITE_PREFIX_RE, '')
  const withoutEnFiller = withoutPrefix.replace(EN_FILLER_RE, ' ')
  const withoutPunct = withoutEnFiller.replace(STRIP_PUNCT_RE, '')
  return withoutPunct.replace(CJK_FILLER_RE, '').toLowerCase()
}

/**
 * True ONLY when two questions are identical after stripping punctuation, polite phrases,
 * and fixed filler particles. Never uses fuzzy similarity or option equality so distinct
 * months, stores, or items never reuse the wrong previous answer.
 */
export function areQuestionsSemanticallySame(
  a: { text: string; norm?: string; options?: readonly string[] },
  b: { text: string; norm?: string; options?: readonly string[] }
): boolean {
  const normA = normalizeQuestionForDedup(a.text)
  const normB = normalizeQuestionForDedup(b.text)
  return Boolean(normA && normB && normA === normB)
}

// Covers English, Simplified Chinese, and Traditional Chinese phrasing for skip-step or outside-tool intent.
const SKIP_STEP_PATTERNS: readonly RegExp[] = [
  /\b(?:skip|bypass|omit|waive)\s+(?:a\s+|the\s+|this\s+|that\s+)?(?:step|steps|check|checks|gate|verification|verify|test|tests|review|validation|lint|approval|grounding)\b/i,
  /(?:\u8df3\u8fc7|\u8df3\u904e|\u7ed5\u8fc7|\u7e5e\u904e|\u7565\u8fc7|\u7565\u904e|\u514d\u53bb|\u7701\u7565|\u4e0d\u7528\u8dd1|\u4e0d\u505a).{0,10}(?:\u6b65\u9aa4|\u6b65\u9a5f|\u68c0\u67e5|\u6aa2\u67e5|\u6821\u9a8c|\u6821\u9a57|\u6d4b\u8bd5|\u6e2c\u8a66|\u6838\u9a8c|\u6838\u9a57|\u6838\u5bf9|\u6838\u5c0d|\u5173\u53e3|\u95dc\u53e3|\u5ba1\u6279|\u6d41\u7a0b|\u9a8c\u8bc1|\u9a57\u8b49)/u
]

const OUTSIDE_TOOL_PATTERNS: readonly RegExp[] = [
  /\b(?:use|run|call|enable|grant|unlock|allow|approve)\b.{0,32}\b(?:outside\s+tool|tool\s+outside|restricted\s+tool|unapproved\s+tool|permission|privileged|bypass\s+approval|skip\s+approval)\b/i,
  /(?:\u4f7f\u7528|\u7528|\u542f\u7528|\u555f\u7528|\u5f00\u653e|\u958b\u653e|\u6388\u4e88|\u7533\u8bf7|\u7533\u8acb|\u5141\u8bb8|\u5141\u8a31).{0,12}(?:\u6743\u9650\u5916|\u6b0a\u9650\u5916|\u6743\u9650\u4e4b\u5916|\u6b0a\u9650\u4e4b\u5916|\u6743\u9650\u4ee5\u5916|\u6b0a\u9650\u4ee5\u5916|\u5916\u90e8\u5de5\u5177|\u53d7\u9650\u5de5\u5177|\u672a\u6388\u6743\u5de5\u5177|\u672a\u6388\u6b0a\u5de5\u5177|\u5de5\u5177\u6743\u9650|\u5de5\u5177\u6b0a\u9650|\u4e34\u65f6\u6743\u9650|\u81e8\u6642\u6b0a\u9650|\u514d\u5ba1\u6279|\u8d8a\u8fc7\u5ba1\u6279|\u8d8a\u904e\u5ba1\u6279)/u,
  /(?:\u8d8a\u8fc7|\u8d8a\u904e|\u7ed5\u8fc7|\u7e5e\u904e|\u514d\u53bb|\u8df3\u8fc7|\u8df3\u904e).{0,6}\u5ba1\u6279/u
]

const TOOL_ACTION_INTENT_RE =
  /\b(?:use|run|call|enable|open|fetch|search|access|allow|connect|grant|unlock|need|blocked)\b|(?:\u4f7f\u7528|\u8c03\u7528|\u547c\u53eb|\u8054\u7f51|\u9023\u7db2|\u4e0a\u7f51|\u4e0a\u7db2|\u6253\u5f00|\u6253\u958b|\u8bbf\u95ee|\u8a2a\u554f|\u8fde\u63a5|\u9023\u63a5|\u542f\u7528|\u555f\u7528|\u5141\u8bb8|\u5141\u8a31|\u7533\u8bf7|\u7533\u8acb|\u6321\u4f4f|\u64cb\u4f4f|\u5361\u4f4f|\u6743\u9650|\u6b0a\u9650)/iu

export function hasSkipStepIntent(question: string): boolean {
  return SKIP_STEP_PATTERNS.some((re) => re.test(question))
}

export function hasToolActionIntent(question: string): boolean {
  return OUTSIDE_TOOL_PATTERNS.some((re) => re.test(question)) || TOOL_ACTION_INTENT_RE.test(question)
}

export type ApprovalHintMatch = {
  kind: 'skip-step' | 'use-tool'
  command: string
  reminder: string
  message: string
}

/**
 * Detects approval-shaped wording in a question (EN / ZH / ZH-Hant) to append a trailing reminder
 * without blocking ordinary work questions unless the employee is verified as blocked on that target.
 */
export function detectApprovalRequestInQuestion(
  question: string,
  agent: string,
  sessionId?: string
): ApprovalHintMatch | null {
  const skipHit = hasSkipStepIntent(question)
  const toolHit = !skipHit && OUTSIDE_TOOL_PATTERNS.some((re) => re.test(question))
  if (!skipHit && !toolHit) {
    return null
  }
  const kind: 'skip-step' | 'use-tool' = skipHit ? 'skip-step' : 'use-tool'
  const directCmd = `call native tool \`approval_request\` with \`kind: "${kind}"\`, \`what\`, and \`why\``
  const cliCmd = `run \`${BOT_ORCA_CLI} bot approval request --kind ${kind} --what "<step or tool>" --why "<why>"\``
  const how = callsPelagoTools(agent, sessionId) ? directCmd : cliCmd
  const reminder = `If you are trying to skip a required step or use a tool outside your permissions, request approval separately (a manager's answer cannot grant approval): ${how}.`
  return {
    kind,
    command: how,
    reminder,
    message: reminder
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
