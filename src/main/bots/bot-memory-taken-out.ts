// Which lines of MEMORY.md a chat took out on purpose. Rewriting the whole file from an old copy loses
// lines by accident, so those are put back; changing or deleting exactly one line is what somebody asked for.
import type { AgentJournalItemBody } from '../../shared/agent-session/journal/agent-session-journal-types'
import { type BotMemoryLine, botMemoryLineKey } from '../../shared/bot-memory-lines'
import { editFilesFromToolPair } from '../../shared/native-chat/tools/native-chat-edit-normalize'

const MEMORY_FILE = /(?:^|[\\/])MEMORY\.md$/i
/** Shorter pieces of an edited line could be part of any line. */
const MIN_PIECE = 4

function linesTakenOut(body: AgentJournalItemBody): string[] {
  if (body.kind === 'diff') {
    return MEMORY_FILE.test(body.path)
      ? body.patch.head
          .split(/\r?\n/)
          .filter((line) => line.startsWith('-') && !line.startsWith('--- '))
          .map((line) => line.slice(1))
      : []
  }
  if (body.kind !== 'tool-call') {
    return []
  }
  const files = editFilesFromToolPair({ name: body.name, input: body.input, state: body.state })
  return (files ?? [])
    .filter((file) => file.changeKind === 'edited' && MEMORY_FILE.test(file.path))
    .flatMap((file) => file.lines.filter(({ kind }) => kind === 'del').map(({ text }) => text))
}

/** Tells the lines the turn's own edits took out, given the lines missing after it. */
export function memoryLinesTakenOut(
  turn: readonly { body: AgentJournalItemBody }[]
): (missing: BotMemoryLine) => boolean {
  const pieces = turn.flatMap(({ body }) => linesTakenOut(body)).map((line) => line.trim())
  const keys = new Set(pieces.map((line) => botMemoryLineKey({ line, after: null })))
  return (missing) => {
    const key = botMemoryLineKey(missing)
    return (
      key !== null &&
      (keys.has(key) ||
        pieces.some((piece) => piece.length >= MIN_PIECE && missing.line.includes(piece)))
    )
  }
}
