// What an overview of a matter says, taken from facts the record holds: the words of whoever asked, what came out, the
// files, who did what, and what is still open. No model is asked.
import { getRuntimePathBasename } from '../../../shared/file-access/cross-platform-path'
import { nextFence } from '../../../shared/ztc-bots/pelago-notice-text'
import { idsIn, isOpenTask, textAt, toolNameOf, type ChatLedger, type HandedOutTask } from './chat-ledger'
import { questionLeft, writtenFile, type ChatMatter } from './chat-matters'
import { ownerWords, type ChatTurn } from './chat-turns'

export type ChatMatterFacts = {
  /** In the order they were said. */
  asked: string[]
  /** Who began it, when nobody asked for it in words: an event, a notice, a colleague. */
  cameIn: string | null
  cameOut: string[]
  files: string[]
  tasks: HandedOutTask[]
  decided: string[]
  open: string[]
  /** Questions that got no answer before the work was handed in all the same. */
  unanswered: string[]
  steps: number
}

const SMALL_REPLY_CHARS = 40
const FILE_LINE_RE = /^- ((?:[A-Za-z]:[\\/]|\/)[^\n]+?)(?: \([\d.]+ [KMG]?B\))?$/gm

function filesOf(turns: readonly ChatTurn[]): string[] {
  const byName = new Map<string, string>()
  const add = (path: string): void => {
    byName.set(getRuntimePathBasename(path).toLowerCase(), path)
  }
  for (const { opener, calls } of turns) {
    for (const call of calls) {
      const path = writtenFile(call)
      if (path) {
        add(path)
      }
      const handedIn = toolNameOf(call) === 'delegation_report' ? call.input.deliverable_paths : null
      if (Array.isArray(handedIn)) {
        handedIn.filter((entry) => typeof entry === 'string').forEach(add)
      }
    }
    // What colleagues handed in, and what the order came with.
    if (opener.header) {
      for (const [, path] of opener.text.matchAll(FILE_LINE_RE)) {
        add(path!)
      }
    }
  }
  return [...byName.values()]
}

/** The fullest of the last replies or the report, and after it the very last words when they came later. */
function cameOutOf(turns: readonly ChatTurn[]): string[] {
  const said = turns.flatMap(({ number, calls, replies }) => {
    const report = calls.findLast((call) => toolNameOf(call) === 'delegation_report' && !call.failed)
    const reply = replies.at(-1) ?? ''
    const summary = report ? textAt(report.input, 'summary') : ''
    // Report and closing words of one turn say the same twice; the words are the ones its reader got.
    const words = reply.length * 2 >= summary.length ? reply : summary
    return words ? [{ number, words }] : []
  }).slice(-3)
  const fullest = said.toSorted((a, b) => b.words.length - a.words.length || b.number - a.number)[0]
  const closing = said.at(-1)
  return [
    ...(fullest ? [fullest.words] : []),
    ...(closing && closing !== fullest && closing.words.length > SMALL_REPLY_CHARS ? [closing.words] : [])
  ]
}

function decisionsOf(turns: readonly ChatTurn[]): string[] {
  return turns.flatMap(({ calls }) =>
    calls.flatMap((call) => {
      const name = toolNameOf(call)
      if (call.failed) {
        return []
      }
      if (name === 'ask_user_question') {
        const asked = textAt(call.input, 'question') || JSON.stringify(call.input.questions ?? '')
        return [`asked here "${asked}", answer: ${call.output}`]
      }
      if (name === 'approval_decide') {
        const note = textAt(call.input, 'note')
        return [`${textAt(call.input, 'decision')} ${textAt(call.input, 'proposal_id')}${note ? `: ${note}` : ''}`]
      }
      return []
    })
  )
}

function openOf(
  matter: ChatMatter,
  ledger: ChatLedger,
  tasks: readonly HandedOutTask[]
): Pick<ChatMatterFacts, 'open' | 'unanswered'> {
  const last = matter.turns.at(-1)!
  const named = new Set(matter.turns.flatMap(({ opener, calls }) => [
    ...idsIn(opener.header ?? ''),
    ...calls.flatMap((call) => (toolNameOf(call) === 'delegation_ask' ? idsIn(call.output) : []))
  ]))
  const waiting = [...ledger.waiting].filter(([id]) => named.has(id)).map(([, words]) => words)
  const isHandedIn = [...named].some((id) => ledger.handedIn.has(id))
  const question = last.stopped ? null : questionLeft(last)
  // A turn that only took note of something leaves no reply, and nothing is missing then.
  const cutOff = !last.stopped && last.replies.length === 0 && last.opener.kind === 'person'
  return {
    open: [
      ...tasks.filter(isOpenTask).map(({ id, title, to, state }) => `${to} "${title}" (${id}, ${state})`),
      ...(isHandedIn ? [] : waiting),
      ...(question ? [`you asked, and no later message here clearly answers it: ${question}`] : []),
      ...(cutOff ? ['the last message got no reply'] : [])
    ],
    unanswered: isHandedIn ? waiting : []
  }
}

/** Pelago's or a colleague's message as it came in, without the marks around the quoted part and what follows it. */
function noticeWords({ opener }: ChatTurn): string {
  const lines = opener.text.split('\n')
  const quoted = nextFence(lines, 1)
  const start = lines.findIndex((line) => /^\s*<{3,}$/.test(line))
  return quoted ? [...lines.slice(0, start), quoted.text].join('\n') : opener.text
}

export function chatMatterFacts(matter: ChatMatter, ledger: ChatLedger): ChatMatterFacts {
  const { turns } = matter
  const asked = turns.flatMap(({ opener }) => ownerWords(opener) ?? [])
  const mine = new Set(
    turns.flatMap(({ calls }) =>
      calls.flatMap((call) => (toolNameOf(call) === 'delegation_dispatch' ? idsIn(call.output) : []))
    )
  )
  const tasks = [...ledger.tasks.values()].filter(({ id }) => mine.has(id))
  return {
    asked,
    cameIn: asked.length === 0 ? noticeWords(turns[0]!) || null : null,
    cameOut: cameOutOf(turns),
    files: filesOf(turns),
    tasks,
    decided: decisionsOf(turns),
    ...openOf(matter, ledger, tasks),
    steps: turns.reduce((sum, { calls }) => sum + calls.length, 0)
  }
}

// from now on, in future, every time, without exception, never, do not again, remember, always, by default, rule
const LASTING_RE =
  /\u4ee5\u540e|\u4ee5\u5f8c|\u4eca\u540e|\u4eca\u5f8c|\u4ece\u73b0\u5728|\u5f9e\u73fe\u5728|\u4ece\u4eca|\u5f9e\u4eca|\u6bcf\u6b21|\u4e00\u5f8b|\u6c38\u8fdc|\u6c38\u9060|\u4e0d\u8981\u518d|\u522b\u518d|\u5225\u518d|\u8bb0\u4f4f|\u8a18\u4f4f|\u603b\u662f|\u7e3d\u662f|\u59cb\u7ec8|\u59cb\u7d42|\u4e0b\u6b21|\u9ed8\u8ba4|\u9810\u8a2d|\u51e1\u662f|\u89c4\u77e9|\u898f\u77e9|\bfrom now on\b|\bin (?:the )?future\b|\balways\b|\bnever\b|\bevery time\b|\bremember\b|\bby default\b|\bwhenever\b|\bnext time\b/i
// wrong, mixed up, I said, should be, not what I
const CORRECTION_RE =
  /\u4e0d\u5bf9|\u4e0d\u5c0d|\u9519\u4e86|\u932f\u4e86|\u641e\u9519|\u641e\u932f|\u6211\u8bf4\u8fc7|\u6211\u8aaa\u904e|\u5e94\u8be5\u662f|\u61c9\u8a72\u662f|\bwrong\b|\bI (?:said|told you)\b|\bnot what I\b/i

/** The sentences that go beyond their matter: wishes that last, and corrections. */
export function lastingWishes(words: string): string[] {
  return words
    .split(/(?<=[\u3002\uff01\uff1f!?])|(?<=\.)\s|\n/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => LASTING_RE.test(sentence) || CORRECTION_RE.test(sentence))
}
