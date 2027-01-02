// Copies everything that travels unchanged. Each file is read once, written, waited for, read back and
// only then written into the journal, so an interruption costs at most the files that were under way.
import { chmod, lstat, mkdir, readdir, rm, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { DATA_MOVE_RECORD_FOLDER, type DataMovePlan } from './data-move-plan'
import type { DataMoveControl } from './data-move-control'
import {
  patiently,
  SMALL_FILE_BYTES,
  type CopiedContent,
  type DataMoveDisk
} from './data-move-disk'
import type { DataMoveJournal } from './data-move-journal'
import { makeMovedLink } from './data-move-links'
import {
  entryKey,
  sourceOf,
  stagedPathOf,
  type DataMoveEntry,
  type DataMoveList
} from './data-move-list'
import type { DataMovePathMap } from './data-move-path-map'
import { DataMovePutOff, errorCode, isMissingFile, putOffForFile } from './data-move-put-off'

const FILES_AT_ONCE = 4

export type DataMoveCopyDeps = {
  plan: DataMovePlan
  list: DataMoveList
  journal: DataMoveJournal
  disk: DataMoveDisk
  control: DataMoveControl
  paths: DataMovePathMap
}

/** What the report says about links and second names. */
export type DataMoveCopyNotes = { linksNotMade: string[]; separated: string[] }

export async function copyUnchangedFiles(deps: DataMoveCopyDeps): Promise<DataMoveCopyNotes> {
  const { plan, list } = deps
  await clearStage(deps)
  for (const entry of list.entries) {
    if (entry.kind === 'folder') {
      await mkdir(stagedPathOf(plan, entry), { recursive: true, mode: 0o700 })
    }
  }
  const notes: DataMoveCopyNotes = { linksNotMade: [], separated: [] }
  const files = list.entries.filter((entry) => entry.kind === 'file' && entry.way === 'copy')
  const progress = progressOf(deps, files)
  await inTurn(
    files.filter((entry) => !entry.sameAs),
    deps.control,
    async (entry) => {
      await (entry.shared ? addName(deps, entry, notes) : copyFile(deps, entry))
      progress(entry)
    }
  )
  const byKey = new Map(files.map((entry) => [entryKey(entry), entry]))
  await inTurn(
    files.filter((entry) => entry.sameAs),
    deps.control,
    async (entry) => {
      const first = byKey.get(entryKey({ root: entry.root, path: entry.sameAs ?? '' }))
      await addNameInside(deps, entry, first, notes)
      progress(entry)
    }
  )
  for (const entry of list.entries) {
    if (entry.kind === 'link' && !(await makeMovedLink(plan, entry, deps.disk, deps.paths))) {
      notes.linksNotMade.push(sourceOf(plan, entry))
    }
  }
  await deps.journal.flush()
  return notes
}

function progressOf({ control }: DataMoveCopyDeps, files: readonly DataMoveEntry[]) {
  const totalBytes = files.reduce((sum, entry) => sum + entry.size, 0)
  let done = 0
  let bytes = 0
  const tell = () =>
    control.progress({ step: 'copy', files: done, totalFiles: files.length, bytes, totalBytes })
  tell()
  return (entry: DataMoveEntry): void => {
    done += 1
    bytes += entry.size
    tell()
  }
}

/** The first fault stops all of them; the others finish the file they hold. */
async function inTurn(
  entries: readonly DataMoveEntry[],
  control: DataMoveControl,
  work: (entry: DataMoveEntry) => Promise<void>
): Promise<void> {
  let next = 0
  let fault: { error: unknown } | null = null
  const worker = async (): Promise<void> => {
    while (!fault && next < entries.length) {
      const entry = entries[next++]
      try {
        await control.check()
        await work(entry)
      } catch (error) {
        fault ??= { error }
      }
    }
  }
  await Promise.all(Array.from({ length: FILES_AT_ONCE }, worker))
  // Read through a function: the workers set it, which the compiler cannot see.
  const first = ((): { error: unknown } | null => fault)()
  if (first) {
    throw first.error
  }
}

/** Takes away what is no longer in the old folders, and everything that is not what it should be. */
async function clearStage({ plan, list }: DataMoveCopyDeps): Promise<void> {
  const expected = plan.roots.map(() => new Map<string, DataMoveEntry['kind']>())
  for (const entry of list.entries) {
    expected[entry.root].set(entry.to, entry.kind)
  }
  for (const [index, root] of plan.roots.entries()) {
    await mkdir(root.stage, { recursive: true, mode: 0o700 })
    const waiting = ['']
    while (waiting.length > 0) {
      const folder = waiting.pop()!
      for (const found of await readdir(join(root.stage, folder), { withFileTypes: true })) {
        const path = folder ? `${folder}/${found.name}` : found.name
        if (path === DATA_MOVE_RECORD_FOLDER) {
          continue
        }
        const kind = found.isDirectory() ? 'folder' : found.isFile() ? 'file' : 'link'
        if (expected[index].get(path) !== kind) {
          await rm(join(root.stage, path), { recursive: true, force: true })
        } else if (kind === 'folder') {
          waiting.push(path)
        }
      }
    }
  }
}

const NAMES_OLD_RE = /\.(?:orca|pelago)\b|[\\/](?:orca|pelago)[\\/]/i

/** Scripts and notes of employees stay as they are; the report says which ones name the old folder. */
export function namesOldFolder(content: Buffer | null, paths: DataMovePathMap): boolean {
  if (!content || content.length > SMALL_FILE_BYTES || content.includes(0)) {
    return false
  }
  const text = content.toString('utf8')
  return NAMES_OLD_RE.test(text) && paths.text(text) !== text
}

async function isDone(deps: DataMoveCopyDeps, entry: DataMoveEntry): Promise<boolean> {
  const done = deps.journal.state.files.get(entryKey(entry))
  if (
    !done ||
    done.to !== entry.to ||
    done.size !== entry.size ||
    done.mtimeNs !== entry.mtimeNs ||
    (done.linked === true) !== (entry.shared === true)
  ) {
    return false
  }
  const copy = await lstat(stagedPathOf(deps.plan, entry), { bigint: true }).catch(() => null)
  return (
    copy !== null &&
    copy.isFile() &&
    Number(copy.size) === done.copySize &&
    String(copy.mtimeNs) === done.copyMtimeNs
  )
}

/** Copies one file whole and compares what the disk gives back with what was read. */
export async function copyContentChecked(
  disk: DataMoveDisk,
  source: string,
  target: string
): Promise<CopiedContent> {
  for (let attempt = 1; ; attempt++) {
    // The name may be a second name of the original from an interrupted run: it goes, and only it.
    await patiently(() => rm(target, { force: true }))
    const copied = await disk.copyContent(source, target).catch((error: unknown) => {
      throw putOffForFile(error, source)
    })
    if ((await disk.hashOf(target)) === copied.hash) {
      return copied
    }
    if (attempt === 2) {
      throw new DataMovePutOff('copy-differs', source)
    }
  }
}

/** Time and right to write, as the original has them. */
export async function keepTimesAndRights(source: string, target: string): Promise<void> {
  const original = await stat(source)
  // In seconds with a fraction: a Date is rounded to the nearest millisecond, in either direction.
  await patiently(() => utimes(target, original.atimeMs / 1000, original.mtimeMs / 1000))
  await patiently(() => chmod(target, original.mode & 0o777))
}

async function copyFile(deps: DataMoveCopyDeps, entry: DataMoveEntry): Promise<void> {
  if (await isDone(deps, entry)) {
    return
  }
  const source = sourceOf(deps.plan, entry)
  const target = stagedPathOf(deps.plan, entry)
  try {
    const copied = await copyContentChecked(deps.disk, source, target)
    await keepTimesAndRights(source, target)
    const after = await lstat(source, { bigint: true })
    if (String(after.mtimeNs) !== entry.mtimeNs || copied.bytes !== entry.size) {
      // Written while it was read. Not noted as done, so the next comparison brings it again.
      deps.journal.forget(entryKey(entry))
      return
    }
    await note(deps, entry, copied.hash, namesOldFolder(copied.small, deps.paths))
  } catch (error) {
    if (isMissingFile(error) || (error instanceof DataMovePutOff && isMissingFile(error.cause))) {
      // Gone since the list was made; the comparison finds it missing and makes a new list.
      deps.journal.forget(entryKey(entry))
      return
    }
    throw putOffForFile(error, source)
  }
}

async function note(
  deps: DataMoveCopyDeps,
  entry: DataMoveEntry,
  hash: string,
  namesOld = false
): Promise<void> {
  const copy = await lstat(stagedPathOf(deps.plan, entry), { bigint: true })
  deps.journal.copied({
    key: entryKey(entry),
    to: entry.to,
    size: entry.size,
    mtimeNs: entry.mtimeNs,
    hash,
    copySize: Number(copy.size),
    copyMtimeNs: String(copy.mtimeNs),
    ...(entry.shared ? { linked: true as const } : {}),
    ...(namesOld ? { namesOld: true as const } : {})
  })
}

const NO_SECOND_NAME = new Set(['EXDEV', 'EPERM', 'EMLINK', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])

/** Histories that Codex and Claude also keep under their own name stay one file. */
async function addName(
  deps: DataMoveCopyDeps,
  entry: DataMoveEntry,
  notes: DataMoveCopyNotes
): Promise<void> {
  if (await isDone(deps, entry)) {
    return
  }
  const source = sourceOf(deps.plan, entry)
  const target = stagedPathOf(deps.plan, entry)
  await rm(target, { force: true })
  try {
    await deps.disk.hardLink(source, target)
    await note(deps, entry, '')
  } catch (error) {
    if (!NO_SECOND_NAME.has(errorCode(error) ?? '')) {
      throw putOffForFile(error, source)
    }
    notes.separated.push(source)
    await copyFile(deps, { ...entry, shared: undefined })
  }
}

async function addNameInside(
  deps: DataMoveCopyDeps,
  entry: DataMoveEntry,
  first: DataMoveEntry | undefined,
  notes: DataMoveCopyNotes
): Promise<void> {
  const target = stagedPathOf(deps.plan, entry)
  const existing = first ? stagedPathOf(deps.plan, first) : null
  if (existing && (await sameFile(existing, target))) {
    return
  }
  await rm(target, { force: true })
  try {
    if (!existing) {
      throw Object.assign(new Error('no first name'), { code: 'EXDEV' })
    }
    await deps.disk.hardLink(existing, target)
  } catch (error) {
    if (!NO_SECOND_NAME.has(errorCode(error) ?? '') && !isMissingFile(error)) {
      throw putOffForFile(error, sourceOf(deps.plan, entry))
    }
    notes.separated.push(sourceOf(deps.plan, entry))
    await copyFile(deps, entry)
  }
}

async function sameFile(left: string, right: string): Promise<boolean> {
  const [one, other] = await Promise.all(
    [left, right].map((path) => lstat(path, { bigint: true }).catch(() => null))
  )
  return one !== null && other !== null && one.ino === other.ino && one.dev === other.dev
}
