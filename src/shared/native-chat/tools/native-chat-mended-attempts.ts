// Which failed tool calls of a turn leave nothing undone for a reader of the finished turn: those a later call of the
// same turn made good (the same work on the same thing, done in the end), and look-ups the turn did without.
import { agentJournalToolCallLifecycle } from '../../agent-session/journal/agent-journal-tool-call-lifecycle'
import { SHARED_TOOL_CARD_BY_NAME } from '../../pelago-tools'
import { queryWords } from '../../text/query-words'
import { TOOL_ENTRANCE_SERVER } from '../../ztc-bots/pelago-tool-entrance'
import type { NativeChatBlock } from '../native-chat-types'
import { nativeChatToolCategory } from './native-chat-tool-icon'
import { pairToolBlocks } from './native-chat-tool-pairs'

export type NativeChatToolAttempt = {
  /** What kind of work it was. */
  work: string
  /** What it was done on; null when a call that writes a file does not say which. */
  on: string | null
  /** For a change inside a file, the input it is told from another change of the same file by. */
  change?: unknown
  /** It only reads, searches or lists. */
  isLookUp: boolean
  failed: boolean
  succeeded: boolean
}

const PATH_KEYS = ['path', 'file_path', 'filePath', 'TargetFile', 'AbsolutePath'] as const
/** What a call without a path is about, such as a message to one colleague or one command. */
const SUBJECT_KEYS = [
  'command',
  'cmd',
  'CommandLine',
  'method',
  'url',
  'server',
  'to_bot',
  'to',
  'delegation_id',
  'message_id',
  'title',
  'query'
] as const

/** They change files as well, but never stand in for writing one. */
const UNDOING_TOOL_RE = /delete|remove|undo/i
const CHANGING_TOOL_RE = /edit|replace/i
const WRITING = 'writing a file'
const WRITING_TOOL_RE = /^(?:write|edit|create)_(?:file|document|spreadsheet)$|^write_to_file$|^replace_file_content$/

const LOOKING_CATEGORIES = new Set(['read', 'search', 'listFiles', 'webSearch'])
const ENTRANCE_PREFIX = `mcp__${TOOL_ENTRANCE_SERVER}__`

/** Pelago's own tools say it on their card; the files and search tools of the engines by their kind. */
function isLookUp(name: string, input: unknown): boolean {
  const word = name.trim().replace(ENTRANCE_PREFIX, '')
  const card = SHARED_TOOL_CARD_BY_NAME.get(word)
  return card
    ? card.readOnly === true
    : LOOKING_CATEGORIES.has(nativeChatToolCategory(word, undefined, input) ?? '')
}

function inputText(input: unknown, key: string): string | null {
  if (typeof input === 'string') {
    // Often a call fails because its arguments were no proper JSON; what it was about can still be read.
    const found = new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(input.slice(0, 20_000))?.[1]
    try {
      return found ? (JSON.parse(found) as string) : null
    } catch {
      return null
    }
  }
  const value = input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : null
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function subjectOf(input: unknown, work: string): string | null {
  for (const key of PATH_KEYS) {
    const path = inputText(input, key)
    if (path) {
      return `path:${path.replaceAll('\\', '/').toLowerCase()}`
    }
  }
  const subjects = SUBJECT_KEYS.flatMap((key) => {
    const value = inputText(input, key)
    return value ? [`${key}:${value}`] : []
  })
  if (subjects.length > 0) {
    return subjects.join('\n')
  }
  return work === WRITING ? null : `input:${JSON.stringify(input) ?? ''}`
}

function workOf(name: string, input: unknown): string {
  const word = name.trim().toLowerCase()
  const isWriting =
    !UNDOING_TOOL_RE.test(word) &&
    (WRITING_TOOL_RE.test(word) || ['edit', 'multiedit', 'write'].includes(word)) &&
    nativeChatToolCategory(name, undefined, input) !== 'mcpToolCall'
  return isWriting ? WRITING : word
}

function wordsIn(value: unknown): string[] {
  if (typeof value === 'string') {
    return queryWords(value.slice(0, 20_000).replace(/[{}[\]\\<>|*#=`]+/g, ' '))
  }
  return value && typeof value === 'object' ? Object.values(value).flatMap(wordsIn) : []
}

/** Two tries at one change say much the same; two changes of one file do not. */
function isSameChange(a: unknown, b: unknown): boolean {
  const [fewer, more] = [new Set(wordsIn(a)), new Set(wordsIn(b))].toSorted((x, y) => x.size - y.size)
  const shared = [...fewer!].filter((word) => more!.has(word)).length
  return shared * 2 >= fewer!.size
}

/** `change` leaves the path out: it is the same for every change of the file. */
function changeOf(name: string, input: unknown): { change?: unknown } {
  if (!CHANGING_TOOL_RE.test(name) || !input) {
    return {}
  }
  const fields = typeof input === 'object' ? Object.entries(input) : null
  return {
    change: fields
      ? fields.flatMap(([key, value]) => (PATH_KEYS.some((path) => path === key) ? [] : [value]))
      : input
  }
}

export function nativeChatToolAttempts(blocks: readonly NativeChatBlock[]): NativeChatToolAttempt[] {
  return pairToolBlocks(blocks).flatMap(({ call, result }) => {
    if (!call) {
      return []
    }
    const state = agentJournalToolCallLifecycle(call)
    const failed = state === 'failed' || (state !== 'interrupted' && result?.isError === true)
    const work = workOf(call.name, call.input)
    return [
      {
        work,
        on: subjectOf(call.input, work),
        ...changeOf(call.name, call.input),
        isLookUp: isLookUp(call.name, call.input),
        failed,
        succeeded: !failed && (state === 'completed' || (state === undefined && result !== undefined))
      }
    ]
  })
}

/** The same file may be named from the employee's folder once and in full the other time. */
function isSameThing(a: string | null, b: string | null): boolean {
  if (a === b) {
    return true
  }
  if (!a?.startsWith('path:') || !b?.startsWith('path:')) {
    return false
  }
  const [short, long] = [a.slice(5).replace(/^\.\//, ''), b.slice(5)].toSorted((x, y) => x.length - y.length)
  return long!.endsWith(`/${short!}`)
}

function madeGood(attempt: NativeChatToolAttempt, later: NativeChatToolAttempt): boolean {
  return (
    later.work === attempt.work &&
    isSameThing(later.on, attempt.on) &&
    // Writing the whole file again stands for any change of it.
    (attempt.change === undefined ||
      later.change === undefined ||
      isSameChange(attempt.change, later.change))
  )
}

/** How many failed attempts of each row leave nothing undone; `rows` are one turn's, in their order. */
export function nativeChatMendedAttemptCounts(
  rows: readonly {
    attempts: readonly NativeChatToolAttempt[]
    /** The agent still had something to say here or later. */
    isAnswered: boolean
  }[],
  /** An error ended the turn: then nobody knows what it could do without. */
  brokeOff: boolean
): number[] {
  const counts = rows.map(() => 0)
  const done: NativeChatToolAttempt[] = []
  for (let row = rows.length - 1; row >= 0; row -= 1) {
    for (const attempt of rows[row]!.attempts.toReversed()) {
      if (attempt.succeeded) {
        done.push(attempt)
      } else if (
        attempt.failed &&
        ((attempt.isLookUp && !brokeOff && (rows[row]!.isAnswered || done.length > 0)) ||
          done.some((later) => madeGood(attempt, later)))
      ) {
        counts[row]! += 1
      }
    }
  }
  return counts
}
