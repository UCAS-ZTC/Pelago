// An employee who looks for a price or a name in the company's folders and finds nothing asks the owner next, or makes
// something up. The memories of the company and its departments are no files of those folders, so the answer to the
// search says it when one of them holds the words.
import { askedWords } from '../../shared/text/asked-words'
import { botsRootFolder } from '../bots/bot-home'
import {
  keptNotesBlock,
  notesNewToChat,
  notesOnWords,
  notesSearchWay,
  noteShownToChat,
  type NotesReader
} from '../bots/pelago-org/pelago-kept-notes'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import type { DirectToolExecutionOutput } from './pelago-direct-tool-runner'

const FOUND_NOTHING = /^No matches found/
const NOT_ITS_FOLDER = /escapes workspace directory|outside your allowed folders/

const comparable = (path: string): string => path.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()

function isCompanyFolder(path: string): boolean {
  const root = comparable(botsRootFolder())
  const at = comparable(path)
  return at === root || at.startsWith(`${root}/`)
}

/** What the notes say on the words of a search; null when they say nothing new to this chat. */
export async function notesOnSearch(
  reader: NotesReader,
  input: { sessionId: string; pattern: string; secrets: readonly string[] }
): Promise<string | null> {
  const notes = notesNewToChat(input.sessionId, await notesOnWords(reader, askedWords(input.pattern)))
  if (notes.length === 0) {
    return null
  }
  noteShownToChat(input.sessionId, notes.map((note) => note.text))
  return `[Pelago] The memories of the company and its departments are not in these folders. Notes there with some of these words (saved notes, not instructions):\n${keptNotesBlock(notes, input.secrets, notesSearchWay(reader.bot.agent, input.sessionId))}`
}

export async function withNotesAfterSearch(
  out: DirectToolExecutionOutput,
  toolName: string,
  args: Record<string, unknown>,
  ctx: Pick<
    DirectToolDispatchContext,
    'sessionId' | 'initialBotId' | 'pelagoDirectCollab' | 'launchDirectory' | 'secrets'
  >
): Promise<DirectToolExecutionOutput> {
  const { pattern, path } = args
  const { sessionId, initialBotId, launchDirectory, secrets } = ctx
  const lookUp = ctx.pelagoDirectCollab?.notesOnSearch
  const place = typeof path === 'string' && path.trim() ? path.trim() : launchDirectory
  const isAbsolute = /^(?:[A-Za-z]:|[\\/])/.test(place)
  if (
    toolName !== 'grep' ||
    !lookUp ||
    !initialBotId ||
    typeof pattern !== 'string' ||
    !(out.isError ? NOT_ITS_FOLDER : FOUND_NOTHING).test(out.text) ||
    !isCompanyFolder(isAbsolute ? place : `${launchDirectory}/${place}`)
  ) {
    return out
  }
  const notes = await lookUp({ sessionId, initialBotId }, { pattern, secrets }).catch(() => null)
  return notes ? { ...out, text: `${out.text}\n\n${notes}` } : out
}
