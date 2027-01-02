// The matter a chat with the owner is at: the newest turn, the earlier ones about the same files, what the owner said in
// them, and which files were made. Nothing is kept besides the chat itself.
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { AgentJournalRenderItem, AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { pelagoWorkNotice } from '../../../shared/ztc-bots/pelago-work-notice'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { isRootTurnRecord, turnMessages } from '../bot-turn-messages'
import { normalizeDeliverablePathKey } from '../pelago-org/pelago-deliverable-file-facts'
import { isOwnRecord, type FileChange } from '../pelago-org/pelago-files-made-together'
import { saidByPerson } from '../pelago-org/pelago-owner-words-of-turn'

/** The first line of the message that tells an employee what does not fit. */
export const OWN_WORK_HEADER = '[Pelago Result Check \u00b7 Files for your owner]'

export type OwnTurn = {
  turnId: string
  startedAt: number
  /** What the owner wrote in it, message by message. */
  words: string[]
  /** What Pelago told the employee about its files in it. */
  checks: string[]
  /** An event or a schedule opened it, or somebody else's words: then it is not for the owner. */
  isForOwner: boolean
  /** Files it made or changed, as they can be found on this computer. */
  files: string[]
}

const PIECE = /\.(?:md|markdown|txt|docx|xlsx|pptx|pdf)$/i
const OWN_FOLDERS = /[\\/](?:memory|skills|received|delegations|import)[\\/]/i
/** Reports of colleagues, results of tools: the employee goes on with the owner's order. */
const GOES_ON: ReadonlySet<string> = new Set(['delegation', 'tool', 'subrun', 'approval'])

const textOf = ({ body }: AgentJournalRenderItem): string =>
  body.kind === 'message' ? body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n') : ''

/** Words of calls and answers, to see whether a file that lies in the folder was named in this turn. */
const wordsOfWork = (items: readonly AgentJournalRenderItem[]): string =>
  items
    .map((item) => {
      const { body } = item
      return body.kind === 'tool-call' ? JSON.stringify(body.input ?? '')
        : body.kind === 'diff' ? [body.path, ...(body.paths ?? [])].join('\n')
          : body.kind === 'message' && body.role === 'assistant' ? textOf(item) : ''
    })
    .join('\n')
    .toLowerCase()

export type FileOnDisk = { path: string; updatedAt: number }

async function foundOnDisk(paths: readonly string[], home: string): Promise<string[]> {
  const files = await Promise.all(
    paths.map(async (path) => {
      const isThere = PIECE.test(path) && !isOwnRecord(path) && !OWN_FOLDERS.test(path.startsWith(home) ? path.slice(home.length) : path) &&
        (await stat(windowsFsPath(path)).then((info) => info.isFile(), () => false))
      return isThere ? [path] : []
    })
  )
  return files.flat()
}

/** The turns of a chat up to `turnId`, oldest first; empty when that turn is not in it. */
export async function readOwnTurns(
  { items, submissions }: Pick<AgentJournalSnapshot, 'items' | 'submissions'>,
  turnId: string,
  home: string,
  /** The record of file changes in this chat. */
  changes: readonly FileChange[],
  /** Asked only when the newest turn did something. */
  recentFiles: () => Promise<readonly FileOnDisk[]>
): Promise<OwnTurn[]> {
  const rows = items.filter(isRootTurnRecord)
  const last = rows.findLastIndex(({ body }) => readAgentJournalTurn(body)?.turnId === turnId)
  const upTo = rows.slice(0, last + 1)
  const messages = turnMessages(items, submissions, upTo)
  const starts = upTo.map((row) => readAgentJournalTurn(row.body)?.startedAt ?? row.observedAt)
  const rowsOf = (row: AgentJournalRenderItem): AgentJournalRenderItem[] =>
    items.filter(({ turnScope }) => turnScope?.kind === 'turn' && turnScope.turnItemId === row.itemId)
  const newest = upTo.at(-1) ? rowsOf(upTo.at(-1)!) : []
  const recent = newest.some(({ body }) => body.kind === 'tool-call' || body.kind === 'diff') ? await recentFiles() : []
  return Promise.all(
    upTo.map(async (row, index): Promise<OwnTurn> => {
      const turn = readAgentJournalTurn(row.body)!
      const startedAt = starts[index]!
      const own = index === last ? newest : rowsOf(row)
      const said = messages[index]!
      const bodies = said.flatMap(({ body }) => (body.kind === 'message' ? [body] : []))
      // A connector's message is answered where it came from, once.
      const isOwners = (body: (typeof bodies)[number]): boolean => saidByPerson(body) && body.origin === undefined
      const texts = said.map(textOf)
      const work = index === last ? wordsOfWork(own) : ''
      const named = [
        ...changes.flatMap(({ at, canonicalPath }) => (at >= startedAt && at < (starts[index + 1] ?? Infinity) ? [canonicalPath] : [])),
        // A script leaves no record of the file it writes, but names it.
        ...recent.flatMap(({ path, updatedAt }) => (work && updatedAt >= startedAt && work.includes(basename(path).toLowerCase()) ? [path] : []))
      ]
      const opener = bodies[0]
      const files = new Map((await foundOnDisk(named, home)).map((path) => [normalizeDeliverablePathKey(path), path]))
      return {
        turnId: turn.turnId,
        startedAt,
        words: said.flatMap((item, at) => (item.body.kind === 'message' && isOwners(item.body) && texts[at]!.trim() ? [texts[at]!] : [])),
        checks: texts.filter((text) => text.startsWith(OWN_WORK_HEADER)),
        isForOwner: opener !== undefined && (bodies.some(isOwners) || GOES_ON.has(pelagoWorkNotice(opener)?.mark.origin ?? '')),
        files: [...files.values()]
      }
    })
  )
}

export type Matter = {
  files: string[]
  /** The owner's messages in it, newest first. */
  words: string[]
}

/** The newest turn with the earlier ones that worked on the same files. A change the owner names is about what was made
 *  last, also when the newest turn touched none of it. */
export function matterOf(turns: readonly OwnTurn[], isChange: boolean): Matter {
  const files = new Map<string, string>()
  const take = (turn: OwnTurn): void => turn.files.forEach((path) => files.set(normalizeDeliverablePathKey(path), path))
  let first = turns.length - 1
  let hasLooked = !isChange
  take(turns[first]!)
  for (let index = first - 1; index >= 0; index -= 1) {
    const turn = turns[index]!
    if (turn.files.length > 0 && (!hasLooked || turn.files.some((path) => files.has(normalizeDeliverablePathKey(path))))) {
      hasLooked = true
      take(turn)
      first = index
    }
  }
  return { files: [...files.values()], words: turns.slice(first).flatMap(({ words }) => words).toReversed() }
}
