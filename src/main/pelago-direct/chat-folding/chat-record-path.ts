// Paths that name the record of a chat instead of a file. Kept apart: the gates of the file tool ask it, too.
import { BOT_CHAT_ID_PREFIX } from '../../../shared/bots/bot-chat-row'

/** The same sign under which `pelago bot chats` prints a chat. */
export const CHAT_PATH_PREFIX = BOT_CHAT_ID_PREFIX

export const isChatRecordPath = (path: string): boolean => path.trim().startsWith(CHAT_PATH_PREFIX)

/** For every place where something of a chat was shortened. */
export const WHERE_THE_RECORD_IS =
  'The complete record is kept: read_file(path="chat:list") shows its matters, read_file(path="chat:find <words>") searches it.'
