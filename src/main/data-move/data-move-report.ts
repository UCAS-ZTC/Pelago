// What a move did, in numbers and names. It lies in the new data folder; the window and Settings show
// it, and the first start and the watch over the old folder compare with it.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CarriedTranscripts } from './data-move-claude-transcripts'
import { replaceFileText } from './data-move-disk'
import type { MovedDatabase } from './data-move-databases'
import { sourceOf, type DataMoveList, type LeftOutPlace } from './data-move-list'
import type { DataMoveJournal } from './data-move-journal'
import { DATA_MOVE_RECORD_FOLDER, stagedRecordFolder, type DataMovePlan } from './data-move-plan'
import type { MovedTexts } from './data-move-texts'
import type { DataMoveCopyNotes } from './data-move-copy'

const REPORT = 'report.json'
/** Lists in the report are for reading; the full ones are in the journal. */
const MAX_NAMES = 200
/** What Windows programs without support for long paths can open. */
const SHORT_PATH_CHARS = 260

export type DataMoveReport = {
  format: 1
  move: string
  direction: 'new' | 'old'
  startedAt: string
  finishedAt: string
  /** From where to where, per folder. */
  folders: { from: string; to: string }[]
  files: number
  folderCount: number
  links: number
  bytes: number
  /** By kind, for the list "what was taken along". */
  kinds: { what: string; files: number; bytes: number }[]
  employees: string[]
  chats: number
  databases: MovedDatabase[]
  texts: Omit<MovedTexts, 'notText'>
  leftOut: LeftOutPlace[]
  /** Written after the switch. */
  transcripts?: CarriedTranscripts
  /** Each of these is named to the owner. */
  remarks: {
    damagedDatabases: string[]
    unknownTables: string[]
    notCopied: string[]
    linksNotMade: string[]
    separatedFiles: string[]
    namesOldFolder: string[]
    longPaths: string[]
    notText: string[]
  }
}

const shorten = (names: string[]): string[] => names.slice(0, MAX_NAMES)

export function buildDataMoveReport(input: {
  plan: DataMovePlan
  move: string
  startedAt: string
  finishedAt: string
  list: DataMoveList
  journal: DataMoveJournal
  notes: DataMoveCopyNotes
  databases: MovedDatabase[]
  texts: MovedTexts
}): DataMoveReport {
  const { plan, list } = input
  const files = list.entries.filter((entry) => entry.kind === 'file')
  const kinds = new Map<string, { what: string; files: number; bytes: number }>()
  for (const entry of files) {
    const kind = kinds.get(entry.what) ?? { what: entry.what, files: 0, bytes: 0 }
    kind.files += 1
    kind.bytes += entry.size
    kinds.set(entry.what, kind)
  }
  const namesOld = [...input.journal.state.files.values()].filter((file) => file.namesOld)
  const { notText, ...texts } = input.texts
  return {
    format: 1,
    move: input.move,
    direction: plan.direction,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    folders: plan.roots.map(({ from, to }) => ({ from, to })),
    files: files.length,
    folderCount: list.entries.filter((entry) => entry.kind === 'folder').length,
    links: list.entries.filter((entry) => entry.kind === 'link').length,
    bytes: files.reduce((sum, entry) => sum + entry.size, 0),
    kinds: [...kinds.values()].sort((left, right) => right.bytes - left.bytes),
    employees: employeesIn(list),
    chats: input.databases.reduce(
      (most, database) => Math.max(most, database.rows.agent_session_records ?? 0),
      0
    ),
    databases: input.databases,
    texts,
    leftOut: list.leftOut,
    remarks: {
      damagedDatabases: input.databases.filter((row) => row.damaged).map((row) => row.path),
      unknownTables: input.databases.flatMap((row) =>
        row.unknownTables.map((table) => `${row.path}: ${table}`)
      ),
      notCopied: shorten(list.notCopied.map(({ path }) => path)),
      linksNotMade: shorten(input.notes.linksNotMade),
      separatedFiles: shorten([
        ...input.notes.separated,
        ...list.separated.map(({ root, path }) => join(plan.roots[root].from, path))
      ]),
      namesOldFolder: shorten(namesOld.map((file) => file.to)),
      longPaths: shorten(longPathsIn(plan, list)),
      notText: shorten(notText)
    }
  }
}

/** Paths that only pass the limit because the new names are longer. */
export const longPathsIn = (plan: DataMovePlan, list: DataMoveList): string[] =>
  list.entries.flatMap((entry) => {
    const moved = join(plan.roots[entry.root].to, entry.to)
    return moved.length >= SHORT_PATH_CHARS && sourceOf(plan, entry).length < SHORT_PATH_CHARS
      ? [moved]
      : []
  })

/** Folders of employees and groups: every folder directly below `bots/` that holds something. */
export const employeesIn = (list: DataMoveList): string[] =>
  list.entries.flatMap((entry) =>
    entry.kind === 'folder' && /^bots\/[^_/][^/]*$/.test(entry.path)
      ? [entry.path.slice('bots/'.length)]
      : []
  )

export const writeDataMoveReport = (plan: DataMovePlan, report: DataMoveReport): Promise<void> =>
  replaceFileText(join(stagedRecordFolder(plan), REPORT), `${JSON.stringify(report, null, 2)}\n`)

export async function addToReport(
  dataFolder: string,
  more: Pick<DataMoveReport, 'transcripts'>
): Promise<void> {
  const report = await readDataMoveReport(dataFolder)
  if (report) {
    await replaceFileText(
      join(dataFolder, DATA_MOVE_RECORD_FOLDER, REPORT),
      `${JSON.stringify({ ...report, ...more }, null, 2)}\n`
    )
  }
}

/** `dataFolder` is the staged or the moved data folder. */
export async function readDataMoveReport(dataFolder: string): Promise<DataMoveReport | null> {
  try {
    const text = await readFile(join(dataFolder, DATA_MOVE_RECORD_FOLDER, REPORT), 'utf8')
    const report = JSON.parse(text) as DataMoveReport
    return report.format === 1 ? report : null
  } catch {
    return null
  }
}
