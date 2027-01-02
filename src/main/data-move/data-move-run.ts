// The move from beginning to end. Every start goes through here: it finds out where an earlier run
// stopped and goes on from there. Nothing above this file knows about half-done states.
import { randomUUID } from 'node:crypto'
import { DATA_MOVE_FILE_RULES } from './data-move-file-table'
import { copyUnchangedFiles, type DataMoveCopyDeps } from './data-move-copy'
import { changesSince, type DataMoveChange } from './data-move-compare'
import type { DataMoveControl, DataMoveStep } from './data-move-control'
import { moveDatabases } from './data-move-databases'
import type { DataMoveDisk } from './data-move-disk'
import { DataMoveJournal, readMovedList } from './data-move-journal'
import type { DataMoveKeys } from './data-move-keys'
import { listDataMove, type DataMoveList } from './data-move-list'
import { dataMovePathMap } from './data-move-path-map'
import { journalRoot, type DataMovePlan } from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'
import {
  buildDataMoveReport,
  readDataMoveReport,
  writeDataMoveReport,
  type DataMoveReport
} from './data-move-report'
import {
  assertPlacesAreUsable,
  assertTargetsAreFree,
  roomFor,
  type DataMoveVolumes
} from './data-move-space'
import {
  isBetweenTheRenames,
  markReady,
  switchToCopy,
  undoFirstRenames,
  unmarkReady
} from './data-move-switch'
import { moveTexts, noteWorkspaceKey, type ChangedWorkspaceKeys } from './data-move-texts'

const MAX_ROUNDS = 3

export type DataMoveDeps = {
  plan: DataMovePlan
  disk: DataMoveDisk
  keys: DataMoveKeys
  volumes: DataMoveVolumes
  control: DataMoveControl
  now: () => Date
  /** Named points where a test ends the process. */
  reached?: (point: string) => Promise<void>
}

export type DataMoveCount = {
  files: number
  bytes: number
  needed: number
  free: number
  /** There is room, but only without the parts that can be downloaded again. */
  withoutDownloads: boolean
  enough: boolean
  list: DataMoveList
}

/** Reads only. */
export async function countDataMove(
  deps: Pick<DataMoveDeps, 'plan' | 'disk' | 'volumes' | 'control'>,
  alreadyCopied = 0
): Promise<DataMoveCount> {
  const { plan, disk, control } = deps
  await assertPlacesAreUsable(plan, deps.volumes)
  for (const withoutDownloads of [false, true]) {
    const list = await listDataMove(plan, {
      withoutDownloads,
      check: control.check,
      onProgress: (files) =>
        control.progress({ step: 'count', files, totalFiles: 0, bytes: 0, totalBytes: 0 })
    })
    const room = await roomFor(plan, list.entries, alreadyCopied, disk)
    if (room.enough || withoutDownloads) {
      const files = list.entries.filter((entry) => entry.kind === 'file')
      return {
        ...room,
        files: files.length,
        bytes: files.reduce((sum, entry) => sum + entry.size, 0),
        withoutDownloads,
        list
      }
    }
  }
  throw new Error('unreachable')
}

/** Copies, checks, compares and switches. Afterwards the new pair is in force, but not yet confirmed. */
export async function runDataMove(deps: DataMoveDeps): Promise<DataMoveReport> {
  const { plan, disk } = deps
  const between = await isBetweenTheRenames(plan)
  if (!between) {
    await assertTargetsAreFree(plan)
  }
  const report = await withJournal(deps, async (journal, startedAt) => {
    if (between) {
      if ((await changesInOldFolders(deps, journal)).length === 0) {
        return null
      }
      // The old pair was in force and somebody worked in it: the copy is brought up to date first.
      await undoFirstRenames(plan, disk)
    }
    return prepareRounds(deps, journal, startedAt)
  })
  return finishSwitch(deps, report)
}

/** Everything but the switch: a checked copy beside the folders it will replace. */
export const prepareCopy = (deps: DataMoveDeps): Promise<DataMoveReport> =>
  withJournal(deps, (journal, startedAt) => prepareRounds(deps, journal, startedAt))

/** Closed before any folder gets another name: Windows does not rename a folder with an open file. */
async function withJournal<T>(
  deps: DataMoveDeps,
  work: (journal: DataMoveJournal, startedAt: string) => Promise<T>
): Promise<T> {
  const startedAt = deps.now().toISOString()
  const journal = await DataMoveJournal.open(deps.plan, { id: randomUUID(), since: startedAt })
  try {
    return await work(journal, startedAt)
  } finally {
    await journal.close().catch(() => {})
  }
}

async function prepareRounds(
  deps: DataMoveDeps,
  journal: DataMoveJournal,
  startedAt: string
): Promise<DataMoveReport> {
  const reached = deps.reached ?? (async () => {})
  await unmarkReady(deps.plan)
  for (let round = 1; ; round++) {
    const report = await bringCopyUpToDate(deps, journal, startedAt)
    await reached('before-compare')
    tell(deps, 'compare')
    const changes = await changesInOldFolders(deps, journal)
    if (changes.length === 0) {
      await deps.control.check()
      await markReady(deps.plan, journal.state.id, startedAt)
      await reached('ready')
      return report
    }
    if (round === MAX_ROUNDS) {
      throw new DataMovePutOff('keeps-changing', changes[0].path)
    }
    await journal.step('reopened')
  }
}

const DOWNLOADS = new Set(
  DATA_MOVE_FILE_RULES.filter((rule) => rule.downloadable).map((rule) => rule.what)
)
const withoutDownloads = (list: DataMoveList): boolean =>
  list.leftOut.some((place) => DOWNLOADS.has(place.what))

async function changesInOldFolders(
  { plan, disk, control }: DataMoveDeps,
  journal: DataMoveJournal
): Promise<DataMoveChange[]> {
  const list = await readMovedList(journalRoot(plan).stage)
  return list
    ? changesSince(plan, list, (key) => journal.state.files.get(key)?.hash ?? null, disk, {
        withoutDownloads: withoutDownloads(list),
        check: control.check
      })
    : [{ path: plan.roots[0].from, kind: 'changed' }]
}

function tell({ control }: DataMoveDeps, step: DataMoveStep): void {
  control.progress({ step, files: 0, totalFiles: 0, bytes: 0, totalBytes: 0 })
}

/** One whole round. What an earlier round or run finished is recognised and kept. */
async function bringCopyUpToDate(
  deps: DataMoveDeps,
  journal: DataMoveJournal,
  startedAt: string
): Promise<DataMoveReport> {
  const { plan, disk, control } = deps
  const reached = deps.reached ?? (async () => {})
  const stage = journalRoot(plan).stage
  if (journal.state.rewritten) {
    const earlier = await readDataMoveReport(stage)
    if (earlier && (await readMovedList(stage))) {
      return earlier
    }
  }
  const copied = [...journal.state.files.values()].reduce((sum, file) => sum + file.size, 0)
  const count = await countDataMove(deps, copied)
  if (!count.enough) {
    throw new DataMovePutOff('no-space', `${count.needed - count.free}`)
  }
  await reached('counted')
  const { list } = count
  const shared = { plan, list, journal, disk, control }
  const notes = await copyUnchangedFiles({ ...shared, paths: dataMovePathMap(plan) })
  await reached('copied')
  const workspaces: ChangedWorkspaceKeys = new Map()
  const rewriting: DataMoveCopyDeps = {
    ...shared,
    paths: dataMovePathMap(plan, noteWorkspaceKey(workspaces))
  }
  const databases = await moveDatabases(rewriting)
  await reached('databases')
  const texts = await moveTexts(rewriting, deps.keys, workspaces)
  await reached('texts')
  await journal.writeList(list)
  const report = buildDataMoveReport({
    plan,
    move: journal.state.id,
    startedAt,
    finishedAt: deps.now().toISOString(),
    list,
    journal,
    notes,
    databases,
    texts
  })
  await writeDataMoveReport(plan, report)
  await journal.step('rewritten')
  return report
}

async function finishSwitch(
  deps: DataMoveDeps,
  known: DataMoveReport | null = null
): Promise<DataMoveReport> {
  tell(deps, 'switch')
  const reached = deps.reached ?? (async () => {})
  await switchToCopy(deps.plan, deps.disk, (index) => reached(`rename-${index}`))
  const report = known ?? (await readDataMoveReport(journalRoot(deps.plan).to))
  if (!report) {
    throw new DataMovePutOff('failed', 'the report of the move is missing')
  }
  return report
}
