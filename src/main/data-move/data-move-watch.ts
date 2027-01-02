// The old folders after the move: a backup that nobody should write any more. Engines and scripts may
// still know the old path, so each start looks once whether something changed there, and the owner can
// take a file over. Nothing here writes into the old folders.
import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, rename } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { changesSince, type DataMoveChange } from './data-move-compare'
import { copyContentChecked } from './data-move-copy'
import { replaceFileText, type DataMoveDisk } from './data-move-disk'
import { innerSettingsFolder, treatmentOf } from './data-move-file-table'
import { readMovedHashes, readMovedList } from './data-move-journal'
import { pathBelow } from './data-move-links'
import { dataMovePathMap } from './data-move-path-map'
import { DATA_MOVE_RECORD_FOLDER, journalRoot, type DataMovePlan } from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'

const WATCH = 'watch.json'
/** More than this is not read by anybody; the number is enough. */
const MAX_CHANGES = 50
/** The time passes through a number with a fraction on its way, which loses less than this. */
const SAME_TIME_NS = 2_000n

export type OldFolderChange = DataMoveChange & { canTake: boolean }

export type OldFolderWatch = {
  checkedAt: string
  /** Starts of Pelago with the new folders that came as far as this look. */
  starts: number
  changes: OldFolderChange[]
  moreChanges: number
  /** Path → size and time of the file as it was taken over. */
  taken: Record<string, string>
  deletedAt?: string
}

const watchFile = (plan: DataMovePlan): string =>
  join(journalRoot(plan).to, DATA_MOVE_RECORD_FOLDER, WATCH)

export async function readOldFolderWatch(plan: DataMovePlan): Promise<OldFolderWatch | null> {
  try {
    return JSON.parse(await readFile(watchFile(plan), 'utf8')) as OldFolderWatch
  } catch {
    return null
  }
}

const write = (plan: DataMovePlan, watch: OldFolderWatch): Promise<void> =>
  replaceFileText(watchFile(plan), `${JSON.stringify(watch, null, 2)}\n`)

export const oldFoldersExist = (plan: DataMovePlan): boolean =>
  plan.roots.some(({ from }) => existsSync(from))

const stampOf = async (path: string): Promise<string> =>
  lstat(path, { bigint: true }).then(
    (stats) => `${stats.size}:${stats.mtimeNs}`,
    () => ''
  )

/** `countsAsStart` once per start of the app; a look on demand does not make the backup older. */
export async function watchOldFolders(
  plan: DataMovePlan,
  disk: Pick<DataMoveDisk, 'hashOf'>,
  now: Date,
  countsAsStart: boolean
): Promise<OldFolderWatch | null> {
  const dataFolder = journalRoot(plan).to
  const list = await readMovedList(dataFolder)
  if (!list || !oldFoldersExist(plan)) {
    return null
  }
  const known = await readOldFolderWatch(plan)
  const hashes = await readMovedHashes(dataFolder)
  const taken = known?.taken ?? {}
  const found: OldFolderChange[] = []
  for (const change of await changesSince(plan, list, (key) => hashes.get(key) ?? null, disk, {
    ignoreShared: true
  })) {
    if (!taken[change.path] || taken[change.path] !== (await stampOf(change.path))) {
      found.push({ ...change, canTake: await canTake(plan, change) })
    }
  }
  // What can be taken over comes first, so it is not lost behind a long list.
  found.sort((left, right) => Number(right.canTake) - Number(left.canTake))
  const watch: OldFolderWatch = {
    checkedAt: now.toISOString(),
    starts: (known?.starts ?? 0) + (countsAsStart ? 1 : 0),
    changes: found.slice(0, MAX_CHANGES),
    moreChanges: Math.max(0, found.length - MAX_CHANGES),
    taken
  }
  await write(plan, watch)
  return watch
}

/** Work of employees only. A changed database means that an earlier Pelago ran there. */
async function canTake(plan: DataMovePlan, change: DataMoveChange): Promise<boolean> {
  const place = placeOf(plan, change.path)
  return (
    change.kind !== 'gone' &&
    place !== null &&
    place.path.startsWith('bots/') &&
    place.way !== 'database' &&
    (await lstat(change.path).catch(() => null))?.isFile() === true
  )
}

function placeOf(plan: DataMovePlan, path: string) {
  for (const root of plan.roots) {
    const below = pathBelow(root.from, path)?.replaceAll('\\', '/')
    if (below) {
      const inner = innerSettingsFolder(below)
      const to = inner
        ? below.replace(`${inner.parent}.${inner.name}`, `${inner.parent}.pelago`)
        : below
      return { root, path: below, to, way: treatmentOf(root.roles, below).way }
    }
  }
  return null
}

export type TakenFile = { path: string; beside: boolean }

/**
 * Brings one file from the old folder into the new one. When the new file was changed since the move as
 * well, both stay: the old one gets a name of its own beside it.
 */
export async function takeOverOldFile(
  plan: DataMovePlan,
  path: string,
  disk: DataMoveDisk
): Promise<TakenFile> {
  const watch = await readOldFolderWatch(plan)
  const place = placeOf(plan, path)
  const isListed = watch?.changes.some((change) => change.path === path && change.canTake)
  if (!watch || !place || !isListed) {
    throw new DataMovePutOff('file-unreadable', path)
  }
  const stamp = await stampOf(path)
  const wanted = join(place.root.to, place.to)
  const beside = !(await isAsMoved(plan, place.path, wanted))
  const target = beside ? freeNameBeside(wanted) : wanted
  await mkdir(dirname(target), { recursive: true })
  const staged = `${target}.pelago-move`
  await copyContentChecked(disk, path, staged)
  if (place.way === 'text') {
    const text = await readFile(staged, 'utf8')
    await replaceFileText(staged, dataMovePathMap(plan).text(text))
  }
  await rename(staged, target)
  await write(plan, {
    ...watch,
    changes: watch.changes.filter((change) => change.path !== path),
    taken: { ...watch.taken, [path]: stamp }
  })
  return { path: target, beside }
}

export const isSameTime = (left: bigint, right: bigint): boolean =>
  left - right < SAME_TIME_NS && right - left < SAME_TIME_NS

/** The move gives each copy the time of its original; another time means somebody worked on it. */
async function isAsMoved(plan: DataMovePlan, path: string, target: string): Promise<boolean> {
  const stats = await lstat(target, { bigint: true }).catch(() => null)
  if (!stats) {
    return true
  }
  const list = await readMovedList(journalRoot(plan).to)
  const entry = list?.entries.find(
    (row) => plan.roots[row.root].roles.includes('home') && row.path === path
  )
  return entry !== undefined && isSameTime(BigInt(entry.mtimeNs), stats.mtimeNs)
}

function freeNameBeside(path: string): string {
  const extension = extname(path)
  const name = basename(path, extension)
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? '' : ` ${number}`
    const candidate = join(dirname(path), `${name} (old folder${suffix})${extension}`)
    if (!existsSync(candidate)) {
      return candidate
    }
  }
}
