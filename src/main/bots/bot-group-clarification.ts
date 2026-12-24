// Clarification-pending detection and multi-round chain resolution for War Room specialist fan-outs.
import type { BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import type { BotGroupStore } from './bot-group-store'

/** Maximum automated Lead <-> Specialist clarification rounds per fan-out chain before terminal synthesis. */
export const MAX_CLARIFICATION_ROUNDS = 2

const MAX_QUESTION_SNIPPET_CHARS = 320
const MAX_NATURAL_CLARIFICATION_REPLY_CHARS = 2_400

const START_ANCHORED_CLARIFICATION_TAG =
  /^(?:[#*>\s\-\u2022]*)(?:\[(?:NEEDS_CLARIFICATION|CLARIFICATION_NEEDED|\u5f85\u6f84\u6e05|\u9700\u6f84\u6e05)\]|\u3010(?:\u5f85\u6f84\u6e05|\u9700\u6f84\u6e05)\u3011)/i

const START_ANCHORED_CONFIRM_TAG =
  /^(?:[#*>\s\-\u2022]*)(?:\[(?:\u5f85\u786e\u8ba4|\u5f85\u78ba\u8a8d|\u9700\u78ba\u8a8d)\]|\u3010(?:\u5f85\u786e\u8ba4|\u5f85\u78ba\u8a8d|\u9700\u78ba\u8a8d)\u3011)/i

const ANY_LEADING_CLARIFICATION_TAG =
  /^(?:[#*>\s\-\u2022]*)(?:\[(?:NEEDS_CLARIFICATION|CLARIFICATION_NEEDED|\u5f85\u6f84\u6e05|\u9700\u6f84\u6e05|\u5f85\u786e\u8ba4|\u5f85\u78ba\u8a8d|\u9700\u78ba\u8a8d)\]|\u3010(?:\u5f85\u6f84\u6e05|\u9700\u6f84\u6e05|\u5f85\u786e\u8ba4|\u5f85\u78ba\u8a8d|\u9700\u78ba\u8a8d)\u3011)\s*[:\uff1a-]?\s*/i

const URL_PATTERN = /https?:\/\/\S+/gi

const STRONG_BLOCKING_PHRASES = [
  /(?:\u5728(?:\u5f00\u59cb|\u8d77\u8349|\u64b0\u5199|\u8f93\u51fa|\u52a8\u7b14|\u7ee7\u7eed|\u6b63\u5f0f)[^\u3002\uff01\uff1f\n]{0,18}(?:\u524d|\u4e4b\u524d)|(?:\u9700|\u9700\u8981|\u8bf7)\u5148?(?:\u786e\u8ba4|\u660e\u786e|\u6f84\u6e05)(?:\u4ee5\u4e0b|\u5982\u4e0b)?|\u6709\s*\d*\s*\u4e2a(?:\u5173\u952e)?(?:\u95ee\u9898|\u53e3\u5f84|\u7ec6\u8282)(?:\u9700\u8981|\u5f85)(?:\u786e\u8ba4|\u660e\u786e|\u6f84\u6e05)|\u53e3\u5f84\u5c1a\u672a\u660e\u786e|\u53e3\u5f84\u4e0d\u660e\u786e|\u8bf7\u5148\u62cd\u677f|\u9700\u8981(?:\u60a8|\u4e3b\u7ba1|\u8001\u677f|\u8d1f\u8d23\u4eba)\u5148?(?:\u786e\u8ba4|\u660e\u786e|\u6f84\u6e05))/,
  /(?:\u5728(?:\u958b\u59cb|\u8d77\u8349|\u64b0\u5beb|\u8f38\u51fa|\u52d5\u7b46|\u7e7c\u7e8c|\u6b63\u5f0f)[^\u3002\uff01\uff1f\n]{0,18}(?:\u524d|\u4e4b\u524d)|(?:\u9700|\u9700\u8981|\u8acb)\u5148?(?:\u78ba\u8a8d|\u660e\u78ba|\u6f84\u6e05|\u91d0\u6e05)(?:\u4ee5\u4e0b|\u5982\u4e0b)?|\u6709\s*\d*\s*\u500b(?:\u95dc\u9375)?(?:\u554f\u984c|\u53e3\u5f91|\u7d30\u7bc0)(?:\u9700\u8981|\u5f85)(?:\u78ba\u8a8d|\u660e\u78ba|\u6f84\u6e05|\u91d0\u6e05)|\u8acb\u5148\u62cd\u677f|\u9700\u8981(?:\u60a8|\u4e3b\u7ba1|\u8001\u95c6|\u8ca0\u8cac\u4eba)\u5148?(?:\u78ba\u8a8d|\u660e\u78ba|\u6f84\u6e05|\u91d0\u6e05))/,
  /\b(?:before\s+(?:i\s+)?(?:proceed|start|write|draft|finalize|proceeding|starting|writing|drafting|finalizing)|need(?:s)?\s+(?:your\s+)?clarification|could\s+you\s+(?:please\s+)?(?:clarify|confirm)|please\s+(?:clarify|confirm)\s+(?:before|which|whether|the\s+following)|blocked\s+on\s+clarification|have\s+(?:a\s+few|\d+|two|three)\s+(?:quick\s+)?questions?\s+(?:before|to\s+clarify))\b/i
]

const DIRECTED_CLARIFICATION_PHRASES = [
  /(?:\u8bf7\u95ee|\u8bf7\u786e\u8ba4|\u8bf7\u660e\u786e|\u80fd\u5426\u786e\u8ba4|\u53ef\u5426\u786e\u8ba4|\u662f\u5426\u4ec5|\u662f\u5426\u5305\u542b|(?:\u662f[^\uff0c\u3002\uff01\uff1f\n]{1,16})?\u8fd8\u662f(?:\u4ec5|\u5305\u542b|\u8986\u76d6|\u6309|\u91c7\u7528|\u9700\u8981|\u9762\u5411)|\u54ea\u4e00\u79cd|\u54ea\u4e2a\u53e3\u5f84|\u600e\u4e48\u5b9a|\u6309\u54ea\u79cd)/,
  /(?:\u8acb\u554f|\u8acb\u78ba\u8a8d|\u8acb\u660e\u78ba|\u80fd\u5426\u78ba\u8a8d|\u53ef\u5426\u78ba\u8a8d|\u662f\u5426\u50c5|\u662f\u5426\u5305\u542b|(?:\u662f[^\uff0c\u3002\uff01\uff1f\n]{1,16})?\u9084\u662f(?:\u50c5|\u5305\u542b|\u8986\u84cb|\u6309|\u63a1\u7528|\u9700\u8981|\u9762\u5411)|\u54ea\u4e00\u7a2e|\u54ea\u500b\u53e3\u5f91|\u600e\u9ebc\u5b9a)/,
  /\b(?:could\s+you\s+confirm|can\s+you\s+clarify|which\s+(?:scope|tier|option|version|approach)|should\s+this\s+(?:cover|target|include)|please\s+confirm)\b/i
]

const POLITE_CLOSING_ONLY = [
  /(?:\u5982\u6709(?:\u4efb\u4f55)?(?:\u9700\u8981|\u95ee\u9898|\u7591\u95ee|\u8c03\u6574|\u4fee\u6539).*\u8bf7(?:\u968f\u65f6)?(?:\u544a\u77e5|\u8054\u7cfb|\u8bf4\u660e|\u6307\u6b63)|\u5982\u9700(?:\u8fdb\u4e00\u6b65|\u8c03\u6574|\u4fee\u6539|\u8865\u5145).*\u8bf7(?:\u544a\u77e5|\u8bf4\u660e)|\u4ee5\u4e0a(?:\u4e3a|\u662f).*\u8bf7(?:\u5ba1\u9605|\u67e5\u6536|\u6838\u5bf9)|\u5df2\u5b8c\u6210.*(?:\u6c47\u603b|\u4ea4\u4ed8|\u5199\u5165|\u4fdd\u5b58)|\u5df2\u4fdd\u5b58.*ready\s+for\s+synthesis)/i,
  /(?:\u5982\u6709(?:\u4efb\u4f55)?(?:\u9700\u8981|\u554f\u984c|\u7591\u554f|\u8abf\u6574|\u4fee\u6539).*\u8acb(?:\u96a8\u6642)?(?:\u544a\u77e5|\u806f\u7e6b|\u8aaa\u660e|\u6307\u6b63)|\u5982\u9700(?:\u9032\u4e00\u6b65|\u8abf\u6574|\u4fee\u6539|\u88dc\u5145).*\u8acb(?:\u544a\u77e5|\u8aaa\u660e)|\u5df2\u5b8c\u6210.*(?:\u5f59\u7e3d|\u4ea4\u4ed8|\u5beb\u5165|\u5132\u5b58))/i,
  /\b(?:let\s+me\s+know\s+if\s+you\s+(?:need|want|have)|feel\s+free\s+to\s+(?:ask|reach\s+out)|ready\s+for\s+synthesis|over\s+to\s+you|all\s+set|work\s+complete|findings\s+complete)\b/i
]

const COMPLETED_DELIVERABLE_SIGNAL = [
  /(?:\u5df2(?:\u5b8c\u6210|\u5199\u5165|\u4fdd\u5b58|\u8f93\u51fa|\u751f\u6210|\u63d0\u4ea4|\u6838\u9a8c)|\u4ea4\u4ed8\u7269\u4f4d\u4e8e|\u6587\u4ef6\u8def\u5f84[\uff1a:])/,
  /(?:\u5df2(?:\u5b8c\u6210|\u5beb\u5165|\u5132\u5b58|\u8f38\u51fa|\u751f\u6210|\u63d0\u4ea4|\u6838\u9a57)|\u4ea4\u4ed8\u7269\u4f4d\u65bc|\u6a94\u6848\u8def\u5f91[\uff1a:])/,
  /\b(?:saved\s+to|written\s+to|deliverable\s+saved|here\s+is\s+the\s+(?:final|complete)|completed\s+(?:the\s+)?(?:analysis|draft|report|document))\b/i
]

const ADDRESSED_AUTHORITY_WORD =
  /(?:@[^\s]{1,32}\s*(?:\u4e3b\u7ba1|\u8d1f\u8d23\u4eba|\u8ca0\u8cac\u4eba|\u8001\u677f|\u8001\u95c6|\u521b\u59cb\u4eba|\u5275\u59cb\u4eba)|(?:\u8bf7|\u8acb|\u9700\u8981|\u70e6\u8bf7|\u7169\u8acb|\u9ebb\u70e6|\u9ebb\u7169)\s*(?:\u4e3b\u7ba1|\u8d1f\u8d23\u4eba|\u8ca0\u8cac\u4eba|\u8001\u677f|\u8001\u95c6|\u521b\u59cb\u4eba|\u5275\u59cb\u4eba)|\b(?:hi|dear|hey)\s+(?:lead|owner|chief)\b|\b(?:lead|owner|chief)\s*[,:\uff1a])/i

const NUMBERED_OR_BULLET_LIST = /^\s*(?:\d+[.\u3001)]|[-*\u2022])\s+\S/m

export type ClarificationDetectionResult = {
  needed: boolean
  question?: string
}

function collapseSnippet(raw: string): string {
  const cleaned = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(ANY_LEADING_CLARIFICATION_TAG, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) {
    return ''
  }
  return cleaned.length > MAX_QUESTION_SNIPPET_CHARS
    ? `${cleaned.slice(0, MAX_QUESTION_SNIPPET_CHARS - 1)}…`
    : cleaned
}

function extractQuestionSnippet(text: string): string {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(ANY_LEADING_CLARIFICATION_TAG, '').trim())
    .filter(Boolean)
  if (lines.length === 0) {
    return ''
  }
  const picked: string[] = []
  for (let i = 0; i < lines.length && picked.length < 4; i += 1) {
    const line = lines[i]!
    const noUrl = line.replace(URL_PATTERN, '')
    const isQuestion = noUrl.includes('?') || noUrl.includes('？')
    const isHeader = STRONG_BLOCKING_PHRASES.some((re) => re.test(noUrl))
    if (isQuestion) {
      picked.push(line)
    } else if (isHeader) {
      picked.push(line)
      // Include subsequent bullet/question lines immediately following a header prompt.
      for (let j = i + 1; j < Math.min(lines.length, i + 4) && picked.length < 4; j += 1) {
        const nextLine = lines[j]!
        if (!picked.includes(nextLine)) {
          picked.push(nextLine)
        }
      }
    }
  }
  return collapseSnippet((picked.length > 0 ? picked : lines.slice(0, 3)).join('\n'))
}

function stripPoliteClosingTail(text: string): string {
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
  while (paragraphs.length > 0) {
    const last = paragraphs.at(-1)!
    if (POLITE_CLOSING_ONLY.some((re) => re.test(last)) && last.length <= 240) {
      paragraphs.pop()
    } else {
      break
    }
  }
  return paragraphs.join('\n\n')
}

/**
 * Conservatively detects whether a fanned-out specialist reply is asking Lead/Owner for
 * clarification before finalizing its branch (as opposed to returning a finished deliverable or
 * sub-delegating to another peer). Input `maskedReply` MUST already have Markdown code/quotes blanked.
 */
export function detectSpecialistClarificationRequest(
  maskedReply: string,
  options: {
    mentionsDispatcher: boolean
    hasOutwardTargets: boolean
    leadNames: readonly string[]
  }
): ClarificationDetectionResult {
  const trimmed = maskedReply.trim()
  if (!trimmed) {
    return { needed: false }
  }

  // 1. Start-anchored unambiguous protocol markers always trigger clarification.
  if (START_ANCHORED_CLARIFICATION_TAG.test(trimmed)) {
    const snippet = extractQuestionSnippet(trimmed)
    return { needed: true, ...(snippet ? { question: snippet } : {}) }
  }

  const withoutPoliteTail = stripPoliteClosingTail(trimmed)
  if (!withoutPoliteTail) {
    return { needed: false }
  }
  const hasCompletedSignal = COMPLETED_DELIVERABLE_SIGNAL.some((re) => re.test(withoutPoliteTail))

  // 2. Start-anchored [待确认] triggers only when not a completed deliverable or outward sub-delegation.
  if (
    START_ANCHORED_CONFIRM_TAG.test(trimmed) &&
    !hasCompletedSignal &&
    !options.hasOutwardTargets
  ) {
    const snippet = extractQuestionSnippet(trimmed)
    return { needed: true, ...(snippet ? { question: snippet } : {}) }
  }

  // 3. Outward sub-delegation to another specialist without addressing Lead is never hijacked.
  if (options.hasOutwardTargets && !options.mentionsDispatcher) {
    return { needed: false }
  }

  const textWithoutUrls = withoutPoliteTail.replace(URL_PATTERN, '')
  const hasStrongBlocking = STRONG_BLOCKING_PHRASES.some((re) => re.test(textWithoutUrls))
  if (withoutPoliteTail.length > MAX_NATURAL_CLARIFICATION_REPLY_CHARS && !hasStrongBlocking) {
    return { needed: false }
  }
  if (hasCompletedSignal && !hasStrongBlocking) {
    return { needed: false }
  }

  const hasQuestionMark = /[?\uff1f]/.test(textWithoutUrls)
  const hasStructuredList = NUMBERED_OR_BULLET_LIST.test(textWithoutUrls)
  const lowerBody = textWithoutUrls.toLowerCase()
  const addressesLeadOrOwner =
    options.mentionsDispatcher ||
    ADDRESSED_AUTHORITY_WORD.test(textWithoutUrls) ||
    options.leadNames.some((name) => {
      const cleaned = name.trim().toLowerCase()
      return cleaned.length > 0 && lowerBody.includes(cleaned)
    })

  if (hasStrongBlocking && (hasQuestionMark || addressesLeadOrOwner || (!hasCompletedSignal && hasStructuredList))) {
    const snippet = extractQuestionSnippet(withoutPoliteTail)
    return { needed: true, ...(snippet ? { question: snippet } : {}) }
  }
  if (
    hasQuestionMark &&
    addressesLeadOrOwner &&
    withoutPoliteTail.length <= 1_200 &&
    DIRECTED_CLARIFICATION_PHRASES.some((re) => re.test(textWithoutUrls))
  ) {
    const snippet = extractQuestionSnippet(withoutPoliteTail)
    return { needed: true, ...(snippet ? { question: snippet } : {}) }
  }
  return { needed: false }
}

/** Counts how many automated clarification rounds have already occurred along this parent chain / root request. */
export function resolveClarificationRound(
  parentMessage: BotGroupMessage,
  rootRelated: readonly BotGroupMessage[]
): number {
  const chainRound = parentMessage.clarificationRound ?? 0
  const wakeCount = rootRelated.filter(
    (entry) => entry.clarificationWake === true && entry.author.kind === 'bot'
  ).length
  return Math.max(chainRound, wakeCount)
}

export type AncestorFanoutSummary = {
  earliestFanoutCreatedAt: number
  /** Latest non-superseded sibling turns from ancestor rounds (preserving completed, failed, stopped, etc.). */
  priorSiblings: { message: BotGroupMessage; turn: BotGroupTurn }[]
}

/**
 * Walks ancestor `clarificationSourceOpId` links (bounded and cycle-guarded) so final synthesis
 * after multi-round clarification preserves ALL earlier non-superseded sibling outcomes and scans
 * files created since the very first fan-out started.
 */
export function collectAncestorFanoutChain(
  store: BotGroupStore,
  parentMessage: BotGroupMessage,
  rootRelated: readonly BotGroupMessage[],
  currentSiblingBotIds: ReadonlySet<string>
): AncestorFanoutSummary {
  let earliestFanoutCreatedAt = parentMessage.createdAt
  const priorSiblings: { message: BotGroupMessage; turn: BotGroupTurn }[] = []
  const seenBotIds = new Set<string>(currentSiblingBotIds)
  const visitedParentOps = new Set<string>()
  let cursorSourceOpId = parentMessage.clarificationSourceOpId
  let steps = 0

  while (cursorSourceOpId && steps < MAX_CLARIFICATION_ROUNDS + 2) {
    if (visitedParentOps.has(cursorSourceOpId)) {
      break
    }
    visitedParentOps.add(cursorSourceOpId)
    steps += 1

    const ancestorParentMsg = store.operationMessage(cursorSourceOpId)
    if (!ancestorParentMsg) {
      break
    }
    if (ancestorParentMsg.createdAt < earliestFanoutCreatedAt) {
      earliestFanoutCreatedAt = ancestorParentMsg.createdAt
    }

    const ancestorSiblings = rootRelated
      .filter((entry) => entry.fanoutParentOpId === cursorSourceOpId && entry.turns.length > 0)
      .toSorted((left, right) => right.sequence - left.sequence)

    for (const sibling of ancestorSiblings) {
      for (const turn of sibling.turns) {
        if (seenBotIds.has(turn.botId)) {
          continue
        }
        seenBotIds.add(turn.botId)
        priorSiblings.push({ message: sibling, turn })
      }
    }
    cursorSourceOpId = ancestorParentMsg.clarificationSourceOpId
  }

  priorSiblings.reverse()
  return { earliestFanoutCreatedAt, priorSiblings }
}
