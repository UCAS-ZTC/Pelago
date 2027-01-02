// The journal of a move: one line per finished file and per finished step, kept inside the copy. After
// an interruption it says what need not be done again; after the switch it stays as the record.
import { mkdir, open, readFile, rename, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { DATA_MOVE_RECORD_FOLDER, stagedRecordFolder, type DataMovePlan } from './data-move-plan'
import { isMissingFile } from './data-move-put-off'
import type { DataMoveEntry, DataMoveList } from './data-move-list'

/** A finished copy: how the original was and how the copy lies on the disk. */
export type CopiedFile = {
  key: string
  to: string
  size: number
  mtimeNs: string
  hash: string
  /** The copy's own size and time, to see whether anything touched it since. */
  copySize: number
  copyMtimeNs: string
  /** The copy is another name of the original. */
  linked?: true
  /** The file still names the old folder inside; for the report. */
  namesOld?: true
}

type JournalLine =
  | ({ line: 'file' } & CopiedFile)
  | { line: 'start'; id: string; format: number; roots: string[]; since: string }
  /** Files, databases and paths are done, for the list that lies beside the journal. */
  | { line: 'rewritten' }
  /** Something changed afterwards: the databases and paths have to be done again. */
  | { line: 'reopened' }

const JOURNAL_FORMAT = 1
const JOURNAL = 'journal.jsonl'
const LIST = 'list.jsonl'

export type DataMoveJournalState = {
  id: string
  files: Map<string, CopiedFile>
  rewritten: boolean
}

export class DataMoveJournal {
  private waiting: string[] = []
  private writing: Promise<void> = Promise.resolve()

  private constructor(
    private readonly folder: string,
    private readonly handle: FileHandle,
    readonly state: DataMoveJournalState
  ) {}

  /** Goes on with the journal of an interrupted move, or starts one. */
  static async open(
    plan: DataMovePlan,
    fresh: { id: string; since: string }
  ): Promise<DataMoveJournal> {
    const folder = stagedRecordFolder(plan)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const path = join(folder, JOURNAL)
    const roots = plan.roots.map((root) => `${root.from}\n${root.to}`)
    const lines = await readJournal(path)
    const start = lines.find((line) => line.line === 'start')
    const same =
      start !== undefined &&
      start.format === JOURNAL_FORMAT &&
      JSON.stringify(start.roots) === JSON.stringify(roots)
    if (!same) {
      // A stage of another kind of move proves nothing about its files.
      await rm(path, { force: true })
    }
    const state: DataMoveJournalState = {
      id: same ? start.id : fresh.id,
      files: new Map(),
      rewritten: false
    }
    for (const line of same ? lines : []) {
      if (line.line === 'file') {
        const { line: _kind, ...file } = line
        state.files.set(file.key, file)
      } else if (line.line !== 'start') {
        state.rewritten = line.line === 'rewritten'
      }
    }
    const handle = await open(path, 'a', 0o600)
    const journal = new DataMoveJournal(folder, handle, state)
    if (same) {
      // A line cut off by the interruption must not swallow the next one.
      await handle.appendFile('\n')
    } else {
      journal.add({ line: 'start', format: JOURNAL_FORMAT, roots, ...fresh })
      await journal.flush()
    }
    return journal
  }

  private add(line: JournalLine): void {
    this.waiting.push(JSON.stringify(line))
  }

  copied(file: CopiedFile): void {
    this.state.files.set(file.key, file)
    this.add({ line: 'file', ...file })
    if (this.waiting.length >= 200) {
      void this.flush().catch(() => {})
    }
  }

  forget(key: string): void {
    this.state.files.delete(key)
  }

  async step(line: 'rewritten' | 'reopened'): Promise<void> {
    this.state.rewritten = line === 'rewritten'
    this.add({ line })
    await this.flush()
  }

  flush(): Promise<void> {
    const write = this.writing.then(async () => {
      if (this.waiting.length === 0) {
        return
      }
      const lines = this.waiting
      this.waiting = []
      await this.handle.appendFile(`${lines.join('\n')}\n`)
      await this.handle.sync()
    })
    this.writing = write.catch(() => {})
    return write
  }

  /** The list the copy was made from; the switch and the watch over the old folder compare with it. */
  async writeList(list: DataMoveList): Promise<void> {
    const path = join(this.folder, LIST)
    const { entries, ...rest } = list
    const lines = [JSON.stringify(rest), ...entries.map((entry) => JSON.stringify(entry))]
    await writeFile(`${path}.new`, `${lines.join('\n')}\n`, { mode: 0o600, flush: true })
    await rename(`${path}.new`, path)
  }

  async close(): Promise<void> {
    await this.flush()
    await this.handle.close()
  }
}

async function readJournal(path: string): Promise<JournalLine[]> {
  const text = await readFile(path, 'utf8').catch((error: unknown) => {
    if (isMissingFile(error)) {
      return ''
    }
    throw error
  })
  return text.split('\n').flatMap((line) => {
    try {
      // Written only by this file; a line that was cut off does not parse and its file is done again.
      return line.trim() ? [JSON.parse(line) as JournalLine] : []
    } catch {
      return []
    }
  })
}

/** Content of the originals at the time of the move, by entry. */
export async function readMovedHashes(folder: string): Promise<Map<string, string>> {
  const lines = await readJournal(join(folder, DATA_MOVE_RECORD_FOLDER, JOURNAL))
  return new Map(
    lines.flatMap((line) => (line.line === 'file' ? [[line.key, line.hash] as const] : []))
  )
}

/** `folder` is the data folder itself, staged or in force. */
export async function readMovedList(folder: string): Promise<DataMoveList | null> {
  const text = await readFile(join(folder, DATA_MOVE_RECORD_FOLDER, LIST), 'utf8').catch(
    (error: unknown) => {
      if (isMissingFile(error)) {
        return null
      }
      throw error
    }
  )
  if (text === null) {
    return null
  }
  const [head, ...lines] = text.split('\n').filter((line) => line !== '')
  const rest = JSON.parse(head) as Omit<DataMoveList, 'entries'>
  return { ...rest, entries: lines.map((line) => JSON.parse(line) as DataMoveEntry) }
}
