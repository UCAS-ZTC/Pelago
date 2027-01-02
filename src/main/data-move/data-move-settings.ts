// What the running app can say about the move: for Settings, Storage.
import type {
  PelagoDataMoveStatus,
  PelagoDataMoveSummary
} from '../../shared/ztc-bots/pelago-data-move-contract'
import {
  pelagoDataPlaces,
  type PelagoDataPlacesDecision
} from '../data-places/data-places-in-force'
import { dataMovePlanFor, journalRoot } from './data-move-plan'
import { readDataMoveReport, type DataMoveReport } from './data-move-report'
import { readPutOff } from './data-move-status'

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
    remarks: report.remarks
  }
}

export async function pelagoDataMoveStatus(
  places: PelagoDataPlacesDecision = pelagoDataPlaces()
): Promise<PelagoDataMoveStatus> {
  const plan = dataMovePlanFor(places)
  if (places.reason === 'old-data') {
    const putOff = await readPutOff(plan)
    return {
      state: 'waiting',
      putOff: putOff && { reason: putOff.reason, detail: putOff.detail, at: putOff.at }
    }
  }
  const report = places.reason === 'mark' ? await readDataMoveReport(journalRoot(plan).to) : null
  return report ? { state: 'moved', summary: summaryOf(report) } : { state: 'not-used' }
}
