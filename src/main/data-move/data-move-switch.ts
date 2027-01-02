// The switch: two renames. Until the second one the old pair is in force; from it on, the new one.
// Every stop in between leaves a state the next start recognises by the marks and the journal.
import { mkdir, open, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PELAGO_BEFORE_SUFFIX,
  PELAGO_FAILED_SUFFIX,
  PELAGO_HOME_MARK_FILE,
  parsePelagoHomeMark,
  type PelagoHomeMark
} from '../../shared/app-lifecycle/pelago-data-places'
import type { DataMoveDisk } from './data-move-disk'
import { replaceFileText } from './data-move-disk'
import {
  DATA_MOVE_RECORD_FOLDER,
  journalRoot,
  stagedRecordFolder,
  type DataMovePlan
} from './data-move-plan'
import { DataMovePutOff, isMissingFile, putOffForFile } from './data-move-put-off'
import { removeEmptyTarget } from './data-move-space'

/** `move` ties the two halves of one move together. */
export type DataMoveMark = PelagoHomeMark & { move: string }

const READY = 'ready.json'
const ASIDE = 'aside.json'

export async function readDataMoveMark(folder: string): Promise<DataMoveMark | null> {
  const text = await readFile(join(folder, PELAGO_HOME_MARK_FILE), 'utf8').catch(
    (error: unknown) => {
      if (isMissingFile(error)) {
        return null
      }
      throw error
    }
  )
  const mark = text === null ? null : parsePelagoHomeMark(text)
  if (!mark || text === null) {
    return null
  }
  const { move } = JSON.parse(text) as { move?: unknown }
  return { ...mark, move: typeof move === 'string' ? move : '' }
}

const writeMark = (folder: string, mark: DataMoveMark): Promise<void> =>
  replaceFileText(join(folder, PELAGO_HOME_MARK_FILE), `${JSON.stringify(mark, null, 2)}\n`)

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    (error: unknown) => !isMissingFile(error)
  )

/** POSIX keeps a rename only once its folder is written; Windows does it by itself. */
async function keepFolder(folder: string): Promise<void> {
  if (process.platform === 'win32') {
    return
  }
  const handle = await open(folder, 'r').catch(() => null)
  await handle?.sync().catch(() => {})
  await handle?.close()
}

async function renameFolder(disk: DataMoveDisk, from: string, to: string): Promise<void> {
  await disk.rename(from, to).catch((error: unknown) => {
    throw putOffForFile(error, from)
  })
  await keepFolder(join(to, '..'))
}

/** Everything is copied, checked and compared. From here only the two renames are missing. */
export async function markReady(plan: DataMovePlan, move: string, since: string): Promise<void> {
  // The way back fills the old names; what it makes carries no mark, or it would count as moved.
  if (plan.direction === 'new') {
    for (const root of plan.roots) {
      await writeMark(root.stage, { format: 1, origin: 'moved', state: 'switched', since, move })
    }
  }
  await replaceFileText(join(stagedRecordFolder(plan), READY), `${JSON.stringify({ move })}\n`)
}

export async function isMarkedReady(plan: DataMovePlan): Promise<boolean> {
  return exists(join(stagedRecordFolder(plan), READY))
}

/** A copy that is taken up again is not ready until it has been compared again. */
export async function unmarkReady(plan: DataMovePlan): Promise<void> {
  await rm(join(stagedRecordFolder(plan), READY), { force: true })
}

/** True when the first rename of this very move is done and the second is not. */
export async function isBetweenTheRenames(plan: DataMovePlan): Promise<boolean> {
  const last = journalRoot(plan)
  if (plan.roots.length < 2 || !(await isMarkedReady(plan))) {
    return false
  }
  const staged = await readDataMoveMark(last.stage)
  const done = await Promise.all(
    plan.roots.slice(0, -1).map(async (root) => {
      const mark = await readDataMoveMark(root.to)
      return mark !== null && mark.move === staged?.move && !(await exists(root.stage))
    })
  )
  return staged !== null && staged.move !== '' && done.every(Boolean)
}

export async function switchToCopy(
  plan: DataMovePlan,
  disk: DataMoveDisk,
  beforeRename: (index: number) => Promise<void> = async () => {}
): Promise<void> {
  for (const [index, root] of plan.roots.entries()) {
    if (!(await exists(root.stage))) {
      // Done before the interruption; `isBetweenTheRenames` has proved it.
      continue
    }
    await beforeRename(index)
    await removeEmptyTarget(root.to)
    await renameFolder(disk, root.stage, root.to)
  }
}

/** Gives the folders that were already renamed their name as a copy again. */
export async function undoFirstRenames(plan: DataMovePlan, disk: DataMoveDisk): Promise<void> {
  for (const root of plan.roots.slice(0, -1)) {
    if (!(await exists(root.stage))) {
      await renameFolder(disk, root.to, root.stage)
    }
  }
}

/** The first start on the new pair was good. */
export async function confirmMove(plan: DataMovePlan): Promise<void> {
  // The last folder decides, so it is confirmed last.
  for (const root of plan.roots) {
    const mark = await readDataMoveMark(root.to)
    if (mark) {
      await writeMark(root.to, { ...mark, state: 'confirmed' })
    }
  }
}

type Aside = { renames: { from: string; to: string }[] }

const stamp = (now: Date): string => now.toISOString().replace(/[:.]/g, '-').toLowerCase()

/**
 * The new pair did not pass its first start: both folders get another name and the old pair is in
 * force again. The data folder goes first, because its mark decides; its record brings the other one.
 */
export async function setNewPairAside(
  plan: DataMovePlan,
  disk: DataMoveDisk,
  now: Date,
  kind: 'failed' | 'before' = 'failed'
): Promise<string[]> {
  const suffix = (kind === 'failed' ? PELAGO_FAILED_SUFFIX : PELAGO_BEFORE_SUFFIX) + stamp(now)
  const renames = plan.roots.map((root) => ({ from: root.to, to: root.to + suffix })).toReversed()
  const aside: Aside = { renames }
  await replaceFileText(
    join(renames[0].from, DATA_MOVE_RECORD_FOLDER, ASIDE),
    `${JSON.stringify(aside)}\n`
  )
  // Without the mark in the data folder the mark in the other one would look like a lost company.
  for (const root of plan.roots.slice(0, -1)) {
    await rm(join(root.to, PELAGO_HOME_MARK_FILE), { force: true })
  }
  await finishAside(aside, disk)
  return renames.map(({ to }) => to)
}

async function finishAside(aside: Aside, disk: DataMoveDisk): Promise<void> {
  for (const { from, to } of aside.renames) {
    if (await exists(from)) {
      if (await exists(to)) {
        throw new DataMovePutOff('target-exists', to)
      }
      await renameFolder(disk, from, to)
    }
  }
  // A later move uses the same names again; a record of this one must not touch them.
  await rm(join(aside.renames[0].to, DATA_MOVE_RECORD_FOLDER, ASIDE), { force: true })
}

/** Ends a setting aside that was interrupted. `candidates` are the folders it may have got so far. */
export async function continueSettingAside(
  plan: DataMovePlan,
  disk: DataMoveDisk,
  candidates: readonly string[]
): Promise<boolean> {
  for (const folder of [journalRoot(plan).to, ...candidates]) {
    const text = await readFile(join(folder, DATA_MOVE_RECORD_FOLDER, ASIDE), 'utf8').catch(
      () => null
    )
    if (text !== null) {
      await finishAside(JSON.parse(text) as Aside, disk)
      return true
    }
  }
  return false
}

/** A mark for a company that starts new: there was nothing to move. */
export async function markFreshPair(folders: readonly string[], since: string): Promise<void> {
  for (const folder of folders) {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await writeMark(folder, { format: 1, origin: 'fresh', state: 'confirmed', since, move: '' })
  }
}
