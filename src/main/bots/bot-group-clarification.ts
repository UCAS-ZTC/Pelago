// Clarification-pending detection and multi-round chain resolution for War Room specialist fan-outs.
import type { BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import type { BotGroupStore } from './bot-group-store'

/** Maximum automated Lead <-> Specialist clarification rounds per fan-out chain before terminal synthesis. */
export const MAX_CLARIFICATION_ROUNDS = 2

const MAX_QUESTION_SNIPPET_CHARS = 320
const MAX_NATURAL_CLARIFICATION_REPLY_CHARS = 2_400

const START_ANCHORED_CLARIFICATION_TAG =
  /^(?:[#*>\s\-•]*)(?:\[(?:NEEDS_CLARIFICATION|CLARIFICATION_NEEDED|待澄清|需澄清)\]|【(?:待澄清|需澄清)】)/i

const START_ANCHORED_CONFIRM_TAG =
  /^(?:[#*>\s\-•]*)(?:\[(?:待确认|待確認|需確認)\]|【(?:待确认|待確認|需確認)】)/i

const ANY_LEADING_CLARIFICATION_TAG =
  /^(?:[#*>\s\-•]*)(?:\[(?:NEEDS_CLARIFICATION|CLARIFICATION_NEEDED|待澄清|需澄清|待确认|待確認|需確認)\]|【(?:待澄清|需澄清|待确认|待確認|需確認)】)\s*[:：-]?\s*/i

const URL_PATTERN = /https?:\/\/\S+/gi

const STRONG_BLOCKING_PHRASES = [
  /(?:在(?:开始|起草|撰写|输出|动笔|继续|正式)[^。！？\n]{0,18}(?:前|之前)|(?:需|需要|请)先?(?:确认|明确|澄清)(?:以下|如下)?|有\s*\d*\s*个(?:关键)?(?:问题|口径|细节)(?:需要|待)(?:确认|明确|澄清)|口径尚未明确|口径不明确|请先拍板|需要(?:您|主管|老板|负责人)先?(?:确认|明确|澄清))/,
  /(?:在(?:開始|起草|撰寫|輸出|動筆|繼續|正式)[^。！？\n]{0,18}(?:前|之前)|(?:需|需要|請)先?(?:確認|明確|澄清|釐清)(?:以下|如下)?|有\s*\d*\s*個(?:關鍵)?(?:問題|口徑|細節)(?:需要|待)(?:確認|明確|澄清|釐清)|請先拍板|需要(?:您|主管|老闆|負責人)先?(?:確認|明確|澄清|釐清))/,
  /\b(?:before\s+(?:i\s+)?(?:proceed|start|write|draft|finalize|proceeding|starting|writing|drafting|finalizing)|need(?:s)?\s+(?:your\s+)?clarification|could\s+you\s+(?:please\s+)?(?:clarify|confirm)|please\s+(?:clarify|confirm)\s+(?:before|which|whether|the\s+following)|blocked\s+on\s+clarification|have\s+(?:a\s+few|\d+|two|three)\s+(?:quick\s+)?questions?\s+(?:before|to\s+clarify))\b/i
]

const DIRECTED_CLARIFICATION_PHRASES = [
  /(?:请问|请确认|请明确|能否确认|可否确认|是否仅|是否包含|(?:是[^，。！？\n]{1,16})?还是(?:仅|包含|覆盖|按|采用|需要|面向)|哪一种|哪个口径|怎么定|按哪种)/,
  /(?:請問|請確認|請明確|能否確認|可否確認|是否僅|是否包含|(?:是[^，。！？\n]{1,16})?還是(?:僅|包含|覆蓋|按|採用|需要|面向)|哪一種|哪個口徑|怎麼定)/,
  /\b(?:could\s+you\s+confirm|can\s+you\s+clarify|which\s+(?:scope|tier|option|version|approach)|should\s+this\s+(?:cover|target|include)|please\s+confirm)\b/i
]

const POLITE_CLOSING_ONLY = [
  /(?:如有(?:任何)?(?:需要|问题|疑问|调整|修改).*请(?:随时)?(?:告知|联系|说明|指正)|如需(?:进一步|调整|修改|补充).*请(?:告知|说明)|以上(?:为|是).*请(?:审阅|查收|核对)|已完成.*(?:汇总|交付|写入|保存)|已保存.*ready\s+for\s+synthesis)/i,
  /(?:如有(?:任何)?(?:需要|問題|疑問|調整|修改).*請(?:隨時)?(?:告知|聯繫|說明|指正)|如需(?:進一步|調整|修改|補充).*請(?:告知|說明)|已完成.*(?:彙總|交付|寫入|儲存))/i,
  /\b(?:let\s+me\s+know\s+if\s+you\s+(?:need|want|have)|feel\s+free\s+to\s+(?:ask|reach\s+out)|ready\s+for\s+synthesis|over\s+to\s+you|all\s+set|work\s+complete|findings\s+complete)\b/i
]

const COMPLETED_DELIVERABLE_SIGNAL = [
  /(?:已(?:完成|写入|保存|输出|生成|提交|核验)|交付物位于|文件路径[：:])/,
  /(?:已(?:完成|寫入|儲存|輸出|生成|提交|核驗)|交付物位於|檔案路徑[：:])/,
  /\b(?:saved\s+to|written\s+to|deliverable\s+saved|here\s+is\s+the\s+(?:final|complete)|completed\s+(?:the\s+)?(?:analysis|draft|report|document))\b/i
]

const ADDRESSED_AUTHORITY_WORD =
  /(?:@[^\s]{1,32}\s*(?:主管|负责人|負責人|老板|老闆|创始人|創始人)|(?:请|請|需要|烦请|煩請|麻烦|麻煩)\s*(?:主管|负责人|負責人|老板|老闆|创始人|創始人)|\b(?:hi|dear|hey)\s+(?:lead|owner|chief)\b|\b(?:lead|owner|chief)\s*[,:：])/i

const NUMBERED_OR_BULLET_LIST = /^\s*(?:\d+[.、)]|[-*•])\s+\S/m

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

  const hasQuestionMark = /[?？]/.test(textWithoutUrls)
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
