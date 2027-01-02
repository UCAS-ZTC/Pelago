// What stands behind a path that begins with "chat:": the record of a chat, read on demand. The file tool reads it, so
// that every engine has it in its everyday list, in every mode, and pages through it by lines like through any file.
import { chatMatters } from './chat-matters'
import { CHAT_PATH_PREFIX } from './chat-record-path'
import {
  matterListText,
  recordPartText,
  searchRecordText,
  type ChatRecord
} from './chat-record-text'
import type { ChatRecordAnswer } from './chat-record-tool'
import { chatTurns, type ChatRecordItem } from './chat-turns'

/** `wentOnIn`: after a /clear the same conversation went on under another id. */
export type NamedChat = { sessionId: string; title: string | null; wentOnIn?: string | null }

export type ChatRecordSource = {
  /** The chat that asks. */
  sessionId: string
  itemsOf: (sessionId: string) => Promise<readonly ChatRecordItem[]>
  /** The employee's other chats the running turn may read, newest first. */
  otherChats: () => readonly NamedChat[]
  /** A chat by its id or the beginning of it; null when there is none or the turn may not read it. */
  chatNamed: (id: string) => NamedChat | null
}

const CHATS_PER_SEARCH = 60
const PART_RE = /^([MT])(\d{1,7})$/i
const DAYS_RE = /^(\d{4}-\d{2}-\d{2})(?:\s*(?:\.\.|to)\s*(\d{4}-\d{2}-\d{2}))?$/
const OTHER_CHAT_RE = /^(?:orca_session_id:)?([0-9a-f]{8}[0-9a-f-]*)(?:\/(.*))?$/i
const FIND_RE = /^(?:find|search)[\s:/]+(.+)$/is

const HOW = [
  'Paths into the record of your chats:',
  '- chat:list  all matters of this chat; chat:2027-01-31 those of a day, chat:2027-01-01..2027-01-31 of some days',
  '- chat:M12  the whole matter M12; chat:T14  only turn 14',
  '- chat:find <words>  searches this chat and your other chats',
  '- chat:<chat id>/list, chat:<chat id>/M12  the same in another chat of yours'
].join('\n')

async function recordOf(
  source: ChatRecordSource,
  chat: NamedChat
): Promise<ChatRecord> {
  const turns = chatTurns(await source.itemsOf(chat.sessionId))
  const isOwn = chat.sessionId === source.sessionId
  return {
    path: isOwn ? '' : `${chat.sessionId.slice(0, 8)}/`,
    title: isOwn ? null : (chat.title ?? 'untitled'),
    turns,
    matters: chatMatters(turns)
  }
}

async function searchAll(source: ChatRecordSource, query: string): Promise<ChatRecordAnswer> {
  const others = source.otherChats()
  const records = [await recordOf(source, { sessionId: source.sessionId, title: null })]
  for (const chat of others.slice(0, CHATS_PER_SEARCH)) {
    // One chat that cannot be opened does not hide what the others hold.
    const record = await recordOf(source, chat).catch(() => null)
    if (record) {
      records.push(record)
    }
  }
  const left = others.length - CHATS_PER_SEARCH
  const text = [
    searchRecordText(query, records),
    ...(left > 0
      ? [`Searched: this chat and your ${CHATS_PER_SEARCH} newest others. Not searched: ${left} older ones; \`pelago bot chats --all\` lists them, chat:<chat id>/find <words> searches one.`]
      : [])
  ].join('\n\n')
  return { text, isFromOtherChats: records.length > 1 }
}

/** The text behind a `chat:` path. Throws with the ways that exist when there is none. */
export async function readChatRecord(path: string, source: ChatRecordSource): Promise<ChatRecordAnswer> {
  let wanted = path.trim().slice(CHAT_PATH_PREFIX.length).trim()
  let other: NamedChat | null = null
  const named = PART_RE.test(wanted) || DAYS_RE.test(wanted) ? null : OTHER_CHAT_RE.exec(wanted)
  if (named) {
    other = source.chatNamed(named[1]!.toLowerCase())
    if (!other) {
      throw new Error(`There is no chat "${named[1]}" that you can read here.\n${HOW}`)
    }
    wanted = named[2]?.trim() || 'list'
  }
  const query = FIND_RE.exec(wanted)?.[1]?.trim()
  if (query && !other) {
    return searchAll(source, query)
  }
  const record = await recordOf(source, other ?? { sessionId: source.sessionId, title: null })
  const text = query ? searchRecordText(query, [record]) : partOf(record, wanted, other?.wentOnIn ?? null)
  return { text, isFromOtherChats: record.path !== '' }
}

function partOf(record: ChatRecord, wanted: string, wentOnIn: string | null): string {
  const part = PART_RE.exec(wanted)
  const text = part
    ? recordPartText(record, part[1]!.toUpperCase() === 'M' ? 'M' : 'T', Number(part[2]))
    : null
  if (text) {
    return text
  }
  const days = DAYS_RE.exec(wanted)
  if (days) {
    return matterListText(record, { from: days[1]!, to: days[2] ?? days[1]! })
  }
  if (/^(?:list|all)?$/i.test(wanted)) {
    return `${matterListText(record)}${wentOnIn ? `\nThis conversation went on in chat:${wentOnIn.slice(0, 8)}/list` : ''}`
  }
  throw new Error(`The record holds no "${wanted}".\n${HOW}`)
}
