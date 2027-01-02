// Which turns of a chat belong to one matter: an order and all that came of it. By what the record shows (numbers of
// tasks and questions, batches, subjects, files), never by guessing at the topic.
import { getRuntimePathBasename } from '../../../shared/file-access/cross-platform-path'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { dispatchedId, idsIn, textAt, toolNameOf } from './chat-ledger'
import { searchTerms } from './chat-search'
import type { ChatCall, ChatTurn } from './chat-turns'

export type ChatMatter = {
  /** The number of its first turn; with an M before it the handle that opens it. */
  number: number
  title: string
  turns: ChatTurn[]
}

const SHORT_ADDITION_MS = 60 * 60_000
const SHORT_ADDITION_CHARS = 60
// also, another thing, besides, once more, change, instead, just now, that one, it, this, above, go on
const ADDITION_RE =
  /^(?:\u5bf9\u4e86|\u5c0d\u4e86|\u53e6\u5916|\u8fd8\u6709|\u9084\u6709|\u518d|\u6539|\u6362|\u63db|\u521a\u624d|\u525b\u624d|\u90a3|\u5b83|\u8fd9|\u9019|\u4e0a\u9762|\u7ee7\u7eed|\u7e7c\u7e8c|\u597d|\u53ef\u4ee5|\u884c|\u662f|\u4e0d)|\u6539\u6210|\u6539\u4e3a|\u6539\u70ba|\u5176\u4ed6\u4e0d\u53d8|\u5176\u4ed6\u4e0d\u8b8a|^(?:also|and|change|make it|instead|that|it|this|the same|continue|go on|yes|no|ok)\b/i
// anything else, still need, shall I also
const POLITE_OFFER_RE =
  /\u8fd8\u6709|\u9084\u6709|\u5176\u4ed6|\u522b\u7684|\u5225\u7684|\u9700\u8981\u6211|anything else|would you like|do you want me|let me know/i
const OWN_NOTES_RE = /^(?:memory|agents|claude|soul|user|tools|identity)\.md$|^\d{4}-\d{2}-\d{2}\.md$/i
const WRITES: ReadonlySet<string> = new Set([
  'write_file', 'edit_file', 'create_document', 'edit_document', 'create_spreadsheet',
  'edit_spreadsheet', 'generate_presentation', 'edit_presentation'
])

/** The file a call made or changed; an employee's own notes are no part of a matter. */
export function writtenFile(call: ChatCall): string | null {
  if (call.failed || !WRITES.has(toolNameOf(call))) {
    return null
  }
  const path = textAt(call.input, 'output_path') || textAt(call.input, 'path')
  return path && !OWN_NOTES_RE.test(getRuntimePathBasename(path)) ? path : null
}

const taskKey = (title: string): string => `task:${inlineUntrusted(title).toLowerCase()}`
const fileKey = (path: string): string => `file:${getRuntimePathBasename(path).toLowerCase()}`
const subjectOf = (text: string): string =>
  (/^Subject: (.*)$/m.exec(text)?.[1] ?? '').replace(/^(?:re:\s*)+/i, '').trim()

function openerKeys({ opener }: ChatTurn): string[] {
  const batch = opener.header ? /\u00b7 Batch ([^\u00b7\]]+?)(?: \u00b7|$)/.exec(opener.header)?.[1] : undefined
  const subject = opener.kind === 'colleague' ? subjectOf(opener.text) : ''
  // An approval request names its task only by the title.
  const task = opener.header ? /^Task: (.+)$/m.exec(opener.text)?.[1] : undefined
  return [
    ...idsIn(opener.header ?? opener.text),
    ...(batch ? [`batch:${batch}`] : []),
    ...(subject ? [`subject:${subject}`] : []),
    ...(task ? [taskKey(task)] : [])
  ]
}

/** What a turn acted on: numbers it named in a call, and files it wrote. */
function actedOn(turn: ChatTurn): string[] {
  return turn.calls.flatMap((call) => {
    const file = writtenFile(call)
    const named = Object.entries(call.input).flatMap(([key, value]) =>
      typeof value === 'string' && /(?:_id|^id)$/.test(key) ? idsIn(value) : []
    )
    return [...named, ...(file ? [fileKey(file)] : [])]
  })
}

/** Numbers a turn brought into the world. */
function broughtUp(turn: ChatTurn): string[] {
  return turn.calls.flatMap((call) => {
    const name = toolNameOf(call)
    if (call.failed || (name !== 'delegation_dispatch' && name !== 'delegation_ask')) {
      return []
    }
    const batch = textAt(call.input, 'batch_id')
    const title = textAt(call.input, 'title')
    const made = name === 'delegation_dispatch' ? dispatchedId(call.output) : idsIn(call.output).find((id) => id.startsWith('Q-'))
    return [...(made ? [made] : []), ...(batch ? [`batch:${batch}`] : []), ...(title ? [taskKey(title)] : [])]
  })
}

/** The question a turn ended with for its reader; an offer of further help is none. */
export function questionLeft(turn: ChatTurn): string | null {
  const last = turn.replies.at(-1)?.trim().split(/\n\s*\n/).at(-1) ?? ''
  return /[?\uff1f]/.test(last) && !POLITE_OFFER_RE.test(last) ? last : null
}

const ANSWER_MS = 24 * 60 * 60_000
const BARE_ANSWER_CHARS = 12
const MIN_LATIN_TERM = 4

/** Taken for the answer only when it looks like one: a question that is lost is worse than a matter told in two. */
function answers(text: string, question: string): boolean {
  const asked = new Set(searchTerms(question))
  return (
    text.length <= BARE_ANSWER_CHARS ||
    searchTerms(text).some((term) => asked.has(term) && (term.charCodeAt(0) > 0x3000 || term.length >= MIN_LATIN_TERM))
  )
}

function addsToThePrevious(turn: ChatTurn, before: ChatTurn | undefined): boolean {
  if (!before || turn.opener.kind !== 'person') {
    return false
  }
  const { text } = turn.opener
  const question = questionLeft(before)
  // Said into the work that was going on, before anything was answered.
  const isCutIn = before.replies.length === 0 && before.calls.length > 0 && !before.stopped
  return (
    isCutIn ||
    (question !== null && turn.startedAt - before.endedAt <= ANSWER_MS && answers(text, question)) ||
    (text.length <= SHORT_ADDITION_CHARS &&
      turn.startedAt - before.endedAt <= SHORT_ADDITION_MS &&
      ADDITION_RE.test(text))
  )
}

function titleOf({ opener, calls }: ChatTurn): string {
  const { text } = opener
  const named = /^(?:Title|Task|Subject): (.+)$/m.exec(text)?.[1]
  const first = opener.header
    ? (/^- (.+)$/m.exec(text)?.[1] ?? opener.header.replace(/^Pelago /, ''))
    : (text.split('\n').find((line) => line.trim()) ?? calls[0]?.name ?? 'start of the chat')
  const title = (named ?? first).replace(/\s+/g, ' ').trim()
  return title.length > 70 ? `${title.slice(0, 69)}\u2026` : title
}

/** A file, a title or a subject comes up again in other matters: a report written anew each day is not one endless
 *  matter. Numbers belong to one matter for good. */
const SAME_NAME_MS = 12 * 60 * 60_000
const isNumberKey = (key: string): boolean => /^[DQP]-/.test(key)

/** The matters of a chat, in the order they came up. Every turn is in exactly one. */
export function chatMatters(turns: readonly ChatTurn[]): ChatMatter[] {
  const matters: ChatMatter[] = []
  const byKey = new Map<string, ChatMatter>()
  let previous: ChatMatter | undefined
  for (const [index, turn] of turns.entries()) {
    const known = (keys: readonly string[]): ChatMatter | undefined =>
      keys
        .map((key) => {
          const found = byKey.get(key)
          const isLongAgo = found && turn.startedAt - found.turns.at(-1)!.endedAt > SAME_NAME_MS
          return isLongAgo && !isNumberKey(key) ? undefined : found
        })
        .find((found) => found !== undefined)
    const opened = openerKeys(turn)
    const acted = actedOn(turn)
    let matter =
      turn.opener.kind === 'restart' || addsToThePrevious(turn, turns[index - 1])
        ? previous
        : (known(opened) ?? known(acted))
    if (!matter) {
      matter = { number: turn.number, title: titleOf(turn), turns: [] }
      matters.push(matter)
    }
    matter.turns.push(turn)
    for (const key of [...opened, ...acted, ...broughtUp(turn)]) {
      if (!byKey.has(key) || !isNumberKey(key)) {
        byKey.set(key, matter)
      }
    }
    previous = matter
  }
  return matters
}

/** The matter a turn number lies in. */
export const matterOfTurn = (matters: readonly ChatMatter[], turn: number): ChatMatter | undefined =>
  matters.find((matter) => matter.turns.some(({ number }) => number === turn))
