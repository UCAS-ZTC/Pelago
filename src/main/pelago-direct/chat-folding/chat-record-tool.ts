// The file tool's answer for a path into the record of a chat. Who reads the record is set from outside, once, where
// the chat host is put together: nearly everything hangs on the file tool, so it must not pull the host in itself.
import { formatBoundedLinesWithMap } from '../pelago-direct-read-doc-format'
import type { DirectToolExecutionOutput, DirectToolRunContext } from '../pelago-direct-tool-runner'

export type ChatRecordAnswer = { text: string; isFromOtherChats: boolean }

/** `mayRead` is the host's own rule for an employee's chats; without it a turn reads only its own chat. */
export type ChatRecordReader = (
  path: string,
  sessionId: string,
  mayRead?: (targetSessionId: string) => boolean
) => Promise<ChatRecordAnswer>

let readRecord: ChatRecordReader | null = null

export function setChatRecordReader(next: ChatRecordReader | null): void {
  readRecord = next
}

export async function execReadChatRecord(
  path: string,
  ctx: Pick<DirectToolRunContext, 'sessionId' | 'actsForOwner' | 'readOnlyMode' | 'canReadOwnAgentSession'>,
  range: { start: number; end?: number }
): Promise<DirectToolExecutionOutput> {
  if (!readRecord) {
    throw new Error('The record of this chat cannot be read here.')
  }
  // Somebody else's message must not bring out what the owner said in another chat.
  const readsOthers = ctx.actsForOwner === true && ctx.readOnlyMode !== 'reply-only'
  const { text, isFromOtherChats } = await readRecord(
    path,
    ctx.sessionId,
    readsOthers ? ctx.canReadOwnAgentSession : undefined
  )
  const lines = text.split('\n')
  if (range.start > lines.length) {
    return { text: `${path.trim()} has ${lines.length} lines.`, isError: false }
  }
  return {
    text: formatBoundedLinesWithMap({
      displayPath: path.trim(),
      lines,
      start: range.start,
      end: Math.min(lines.length, Math.max(range.start, range.end ?? lines.length)),
      hashline: false
    }),
    isError: false,
    // Others may have written there, in a group or from outside.
    ...(isFromOtherChats ? { untrustedSourceLabel: 'Record of your other chats' } : {})
  }
}
