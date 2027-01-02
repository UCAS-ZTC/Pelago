// Paths that name the record of a chat instead of a file. Kept apart: the gates of the file tool ask it, too.
import { BOT_CHAT_ID_PREFIX } from '../../../shared/bots/bot-chat-row'

/** The same sign under which `pelago bot chats` prints a chat. */
export const CHAT_PATH_PREFIX = BOT_CHAT_ID_PREFIX

export const isChatRecordPath = (path: string): boolean => path.trim().startsWith(CHAT_PATH_PREFIX)

/** Whether a call looks into the record: as a tool, or as the command other engines type. */
export function opensChatRecord(input: unknown): boolean {
  const fields = input && typeof input === 'object' ? { path: '', command: '', ...input } : { path: '', command: '' }
  const command = Array.isArray(fields.command) ? fields.command.join(' ') : fields.command
  return (
    (typeof fields.path === 'string' && isChatRecordPath(fields.path)) ||
    (typeof command === 'string' && /\bdoc read\b.*--file[ =]\\?["']?chat:/.test(command))
  )
}

/** For every place where something of a chat was shortened. */
export const WHERE_THE_RECORD_IS =
  'The complete record is kept: read_file(path="chat:list") shows its matters, read_file(path="chat:find <words>") searches it.'
