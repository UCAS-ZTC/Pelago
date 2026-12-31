// Recognizes and localizes host-written English notices explaining why a colleague request
// received no answer (`bot-request-unanswered.ts` and `bot-request-pending-view.ts`).
// Stored text stays English for agent consumption; people read plain localized sentences.

export const COLLEAGUE_UNANSWERED_NOTE_KEY = 'pelago.colleagueReply.unanswered'

export const COLLEAGUE_UNANSWERED_EN_DEFAULTS = {
  endedQuestion: '{{name}} did not answer this question.',
  endedHandoff: '{{name}} did not take this handoff.',
  endedHandoffKept:
    '{{name}} read the handoff without replying yet; the work is still with {{name}}.',
  failed: '{{name}} ran into an error and did not answer: {{reason}}',
  failedNoReason: '{{name}} ran into an error and did not answer.',
  failedContinues: '{{name}} paused after an error and will continue once the limit resets.',
  failedContinuesReason:
    '{{name}} paused after an error ({{reason}}) and will continue once the limit resets.',
  paused: '{{name}} was paused before reading this.',
  deleted: '{{name}} was removed before reading this.',
  newChat: '{{name}} started a new chat before reading this.',
  withdrawn: 'This was removed before {{name}} read it.',
  chatDeleted: "{{name}}'s chat was deleted before reading this.",
  unpaired: "{{name}}'s computer was disconnected before answering.",
  notStarted: "{{name}}'s chat did not start, so this message has not been read yet.",
  notStartedReason:
    "{{name}}'s chat did not start ({{reason}}), so this message has not been read yet."
} as const

export type ColleagueUnansweredNoteId = keyof typeof COLLEAGUE_UNANSWERED_EN_DEFAULTS

export type ParsedColleagueUnansweredNote = Readonly<{
  id: ColleagueUnansweredNoteId
  params: Readonly<Record<string, string>>
  /** Extracted request id when the host notice carried no mail threadId (e.g. not-started notice). */
  refId?: string
}>

type TranslateLike = (
  key: string,
  defaultValue: string,
  options?: Record<string, string>
) => string

const TAIL_RE = ", so do it yourself or tell .+? that (.+?) couldn't take it\\.$"

const ENDED_RE = new RegExp(`^(.+?) ended its turn without answering your (question|handoff)${TAIL_RE}`)
const FAILED_WITH_REASON_RE = new RegExp(
  `^(.+?)'s turn failed: ([\\s\\S]+?) It ended without answering your (question|handoff)${TAIL_RE}`
)
const FAILED_NO_REASON_RE = new RegExp(
  `^(.+?)'s turn failed with an error\\. It ended without answering your (question|handoff)${TAIL_RE}`
)
const FAILED_CONTINUES_REASON_RE =
  /^(.+?)'s turn failed: ([\s\S]+?) Your (?:question|handoff) hasn't been handled yet; (.+?) continues on its own when the limit resets, so don't redo it\.$/
const FAILED_CONTINUES_NO_REASON_RE =
  /^(.+?)'s turn failed with an error\. Your (?:question|handoff) hasn't been handled yet; (.+?) continues on its own when the limit resets, so don't redo it\.$/
const HANDOFF_KEPT_RE =
  /^(.+?) read your handoff and ended its turn without a reply; the job is still (.+?)'s, so don't redo it or call it dropped\./
const NEW_CHAT_RE = new RegExp(
  `^(.+?) started a new Chat before it read your (?:question|handoff)${TAIL_RE}`
)
const WITHDRAWN_RE = new RegExp(
  `^(.+?)'s owner removed your (?:question|handoff) before (.+?) read it${TAIL_RE}`
)
const CHAT_DELETED_RE = new RegExp(
  `^(.+?)'s chat was deleted before it read your (?:question|handoff)${TAIL_RE}`
)
const UNPAIRED_RE = new RegExp(
  `^(.+?)'s owner unpaired its computer from this one before (.+?) answered your (?:question|handoff)${TAIL_RE}`
)
const DROP_STATUS_RE = new RegExp(
  `^(.+?) was (paused|deleted) before it read your (?:question|handoff)${TAIL_RE}`
)
const NOT_STARTED_RE =
  /^(.+?)'s chat didn't hand your (?:question|handoff) (\S+) \("(?:[^"\\]|\\.)*"\) to its agent(?: \(([\s\S]+?)\))?, so (.+?) hasn't read it yet\./
const LEGACY_UNANSWERED_RE = /^(?:Your (?:question|handoff) to |No answer came back|Couldn't reach )/

function sameBot(a: string | undefined, b: string | undefined): boolean {
  return Boolean(a && b && a.trim() === b.trim())
}

/** Parses every host-written unanswered / dropped / not-started bot-request notice; null for human or colleague prose. */
export function readColleagueUnansweredNote(text: string): ParsedColleagueUnansweredNote | null {
  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }
  const ended = ENDED_RE.exec(trimmed)
  if (ended && sameBot(ended[1], ended[3])) {
    return {
      id: ended[2] === 'handoff' ? 'endedHandoff' : 'endedQuestion',
      params: { name: ended[1]!.trim() }
    }
  }
  const failedNoReason = FAILED_NO_REASON_RE.exec(trimmed)
  if (failedNoReason && sameBot(failedNoReason[1], failedNoReason[3])) {
    return { id: 'failedNoReason', params: { name: failedNoReason[1]!.trim() } }
  }
  const failedReason = FAILED_WITH_REASON_RE.exec(trimmed)
  if (failedReason && sameBot(failedReason[1], failedReason[4])) {
    return {
      id: 'failed',
      params: { name: failedReason[1]!.trim(), reason: failedReason[2]!.trim() }
    }
  }
  const contNoReason = FAILED_CONTINUES_NO_REASON_RE.exec(trimmed)
  if (contNoReason && sameBot(contNoReason[1], contNoReason[2])) {
    return { id: 'failedContinues', params: { name: contNoReason[1]!.trim() } }
  }
  const contReason = FAILED_CONTINUES_REASON_RE.exec(trimmed)
  if (contReason && sameBot(contReason[1], contReason[3])) {
    return {
      id: 'failedContinuesReason',
      params: { name: contReason[1]!.trim(), reason: contReason[2]!.trim() }
    }
  }
  const handoffKept = HANDOFF_KEPT_RE.exec(trimmed)
  if (handoffKept && sameBot(handoffKept[1], handoffKept[2])) {
    return { id: 'endedHandoffKept', params: { name: handoffKept[1]!.trim() } }
  }
  const newChat = NEW_CHAT_RE.exec(trimmed)
  if (newChat && sameBot(newChat[1], newChat[2])) {
    return { id: 'newChat', params: { name: newChat[1]!.trim() } }
  }
  const withdrawn = WITHDRAWN_RE.exec(trimmed)
  if (withdrawn && sameBot(withdrawn[1], withdrawn[2]) && sameBot(withdrawn[1], withdrawn[3])) {
    return { id: 'withdrawn', params: { name: withdrawn[1]!.trim() } }
  }
  const chatDeleted = CHAT_DELETED_RE.exec(trimmed)
  if (chatDeleted && sameBot(chatDeleted[1], chatDeleted[2])) {
    return { id: 'chatDeleted', params: { name: chatDeleted[1]!.trim() } }
  }
  const unpaired = UNPAIRED_RE.exec(trimmed)
  if (unpaired && sameBot(unpaired[1], unpaired[2]) && sameBot(unpaired[1], unpaired[3])) {
    return { id: 'unpaired', params: { name: unpaired[1]!.trim() } }
  }
  const dropped = DROP_STATUS_RE.exec(trimmed)
  if (dropped && sameBot(dropped[1], dropped[3])) {
    return {
      id: dropped[2] === 'deleted' ? 'deleted' : 'paused',
      params: { name: dropped[1]!.trim() }
    }
  }
  const notStarted = NOT_STARTED_RE.exec(trimmed)
  if (notStarted && sameBot(notStarted[1], notStarted[4])) {
    const reason = notStarted[3]?.trim()
    return reason
      ? {
          id: 'notStartedReason',
          params: { name: notStarted[1]!.trim(), reason },
          refId: notStarted[2]!.trim()
        }
      : {
          id: 'notStarted',
          params: { name: notStarted[1]!.trim() },
          refId: notStarted[2]!.trim()
        }
  }
  return null
}

export function isColleagueUnansweredNoticeText(text: string): boolean {
  return readColleagueUnansweredNote(text) !== null || LEGACY_UNANSWERED_RE.test(text.trim())
}

/** Translates a host-written unanswered notice into plain reader copy; leaves real colleague words untouched. */
export function localizeColleagueUnansweredNote(t: TranslateLike, text: string): string {
  const note = readColleagueUnansweredNote(text)
  if (!note) {
    return text
  }
  return t(
    `${COLLEAGUE_UNANSWERED_NOTE_KEY}.${note.id}`,
    COLLEAGUE_UNANSWERED_EN_DEFAULTS[note.id],
    { ...note.params }
  )
}
