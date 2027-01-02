// What the running app can say and do about the move: for Settings, Storage.
import { homedir } from 'node:os'
import type {
  PelagoDataMoveDeleted,
  PelagoDataMoveStatus,
  PelagoDataMoveSummary,
  PelagoDataMoveTaken,
  PelagoOldFolders
} from '../../shared/ztc-bots/pelago-data-move-contract'
import {
  pelagoDataPlaces,
  type PelagoDataPlacesDecision
} from '../data-places/data-places-in-force'
import { requestWayBack } from './data-move-back'
import { realDataMoveDisk } from './data-move-disk'
import {
  deleteOldFolders,
  isOrcaInstalled,
  programsNamingOldFolder,
  whyOldFolderStays
} from './data-move-old-folder'
import { releaseOldFolders } from './data-move-old-folder-lock'
import { dataMovePlanFor, journalRoot, type DataMovePlan } from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'
import { readDataMoveReport, type DataMoveReport } from './data-move-report'
import { readPutOff } from './data-move-status'
import { terminalsOfOldFolder } from './data-move-terminals'
import {
  oldFoldersExist,
  readOldFolderWatch,
  takeOverOldFile,
  watchOldFolders,
  type OldFolderWatch
} from './data-move-watch'

/**
 * The way back copies the data as it is. The first version that changes the structure of a database
 * turns this off: an earlier version could not read what it gets.
 */
export const EARLIER_VERSION_READS_OUR_DATABASES: boolean = true

export function summaryOf(report: DataMoveReport): PelagoDataMoveSummary {
  return {
    movedAt: report.finishedAt,
    employees: report.employees.length,
    chats: report.chats,
    files: report.files,
    bytes: report.bytes,
    oldFolders: report.folders.map(({ from }) => from),
    newFolders: report.folders.map(({ to }) => to),
    leftOut: report.leftOut.map(({ path, what, size }) => ({ path, what, size })),
    unopenedToolKeys: report.texts.toolKeys.unopened,
    cutTranscripts: report.transcripts?.cutNames.length ?? 0,
    remarks: report.remarks
  }
}

type Moved = { plan: DataMovePlan; report: DataMoveReport; homeDir: string }

async function movedCompany(places: PelagoDataPlacesDecision): Promise<Moved | null> {
  const plan = dataMovePlanFor(places)
  const report = places.reason === 'mark' ? await readDataMoveReport(journalRoot(plan).to) : null
  return report && { plan, report, homeDir: places.homeDir }
}

async function mayDelete(moved: Moved, watch: OldFolderWatch | null): Promise<boolean> {
  const facts = {
    report: moved.report,
    watch,
    now: new Date(),
    orcaInstalled: isOrcaInstalled(process.env, process.execPath),
    programs: [],
    terminals: 'none' as const
  }
  // Reading the settings of other programs is worth it only when nothing else speaks against it.
  return (
    whyOldFolderStays(facts) === null &&
    whyOldFolderStays({
      ...facts,
      programs: await programsNamingOldFolder(moved.plan, moved.homeDir || homedir()),
      terminals: await terminalsOfOldFolder(journalRoot(moved.plan).from)
    }) === null
  )
}

async function oldFoldersOf(moved: Moved): Promise<PelagoOldFolders> {
  if (!oldFoldersExist(moved.plan)) {
    return { state: 'gone' }
  }
  const watch = await readOldFolderWatch(moved.plan)
  return {
    state: 'kept',
    changes: watch?.changes ?? [],
    moreChanges: watch?.moreChanges ?? 0,
    canDelete: await mayDelete(moved, watch)
  }
}

export async function pelagoDataMoveStatus(
  places: PelagoDataPlacesDecision = pelagoDataPlaces()
): Promise<PelagoDataMoveStatus> {
  if (places.reason === 'old-data') {
    const putOff = await readPutOff(dataMovePlanFor(places))
    return {
      state: 'waiting',
      putOff: putOff && { reason: putOff.reason, detail: putOff.detail, at: putOff.at }
    }
  }
  const moved = await movedCompany(places)
  return moved
    ? {
        state: 'moved',
        summary: summaryOf(moved.report),
        old: await oldFoldersOf(moved),
        canPrepareEarlier: EARLIER_VERSION_READS_OUR_DATABASES
      }
    : { state: 'not-used' }
}

async function requireMoved(places: PelagoDataPlacesDecision): Promise<Moved> {
  const moved = await movedCompany(places)
  if (!moved) {
    throw new DataMovePutOff('failed', 'this company has not moved')
  }
  return moved
}

export async function takeOverFromOldFolder(
  path: string,
  places: PelagoDataPlacesDecision = pelagoDataPlaces()
): Promise<PelagoDataMoveTaken> {
  return takeOverOldFile((await requireMoved(places)).plan, path, realDataMoveDisk)
}

/** Looks once more before anything goes: the answer of this morning is not good enough for it. */
export async function deleteOldFoldersNow(
  forGood: boolean,
  places: PelagoDataPlacesDecision = pelagoDataPlaces()
): Promise<PelagoDataMoveDeleted> {
  const moved = await requireMoved(places)
  const watch = await watchOldFolders(moved.plan, realDataMoveDisk, new Date(), false)
  if (!watch || !(await mayDelete(moved, watch))) {
    return { result: 'still-needed' }
  }
  releaseOldFolders()
  return { result: await deleteOldFolders(moved.plan, watch, forGood, new Date()) }
}

export async function prepareEarlierVersion(
  places: PelagoDataPlacesDecision = pelagoDataPlaces()
): Promise<void> {
  const moved = await requireMoved(places)
  if (!EARLIER_VERSION_READS_OUR_DATABASES) {
    throw new DataMovePutOff('failed', 'an earlier version cannot read these databases')
  }
  requestWayBack(journalRoot(moved.plan).to)
}
