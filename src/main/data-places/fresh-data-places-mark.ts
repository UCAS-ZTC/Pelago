// Writes the mark that says "the new pair is in force". Synchronous: it runs before anything else may
// open a file below the folders, and a start without the mark must not go on.
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  PELAGO_HOME_DIR_NAMES,
  PELAGO_HOME_MARK_FILE,
  PELAGO_USER_DATA_DIR_NAMES,
  type PelagoHomeMark
} from '../../shared/app-lifecycle/pelago-data-places'
import { pelagoDataPlaces } from './data-places-in-force'

/** Whole or not at all: half a mark would stop every later start. */
export function writePelagoHomeMark(folder: string, mark: PelagoHomeMark): void {
  mkdirSync(folder, { recursive: true })
  const target = join(folder, PELAGO_HOME_MARK_FILE)
  const staged = `${target}.${process.pid}.tmp`
  try {
    writeFileSync(staged, `${JSON.stringify(mark, null, 2)}\n`, { mode: 0o600, flush: true })
    renameSync(staged, target)
  } catch (error) {
    rmSync(staged, { force: true })
    throw error
  }
}

/** At the start of the app and of a server: on a computer without any data the new pair counts from now on,
 *  whatever appears beside it later. The mark goes first and its twin second; the other way round a stop
 *  between them would look like a lost mark. */
export function keepFreshPelagoDataPlaces(now: Date = new Date()): void {
  const { reason, homeDir, appDataDir } = pelagoDataPlaces()
  if (reason !== 'fresh' || !appDataDir) {
    return
  }
  const mark: PelagoHomeMark = {
    format: 1,
    origin: 'fresh',
    state: 'confirmed',
    since: now.toISOString()
  }
  writePelagoHomeMark(join(appDataDir, PELAGO_USER_DATA_DIR_NAMES.new), mark)
  writePelagoHomeMark(join(homeDir, PELAGO_HOME_DIR_NAMES.new), mark)
}
