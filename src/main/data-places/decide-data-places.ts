// The decision which pair of data folders is in force, from what lies on the disk. Synchronous, because
// nothing may open a file before it is taken; it happens once per process and only on Windows.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  PELAGO_HOME_DIR_NAMES,
  PELAGO_HOME_MARK_FILE,
  PELAGO_MOVING_SUFFIX,
  PELAGO_USER_DATA_DIR_NAMES,
  parsePelagoHomeMark,
  type PelagoDataPair,
  type PelagoDataPlaces
} from '../../shared/app-lifecycle/pelago-data-places'

/** `1` turns the move and the new names on. Off by default until the rehearsals have passed. */
export const PELAGO_DATA_MOVE_ENV = 'PELAGO_DATA_MOVE'

export const pelagoDataMoveTurnedOn = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env[PELAGO_DATA_MOVE_ENV]?.trim() === '1'

export type PelagoDataPlacesProblem = 'mark-unreadable' | 'mark-missing' | 'home-missing'

/** The new pair was in force and cannot be used as it is. Never answered with the old pair: that one
 *  is a backup of an earlier day, and work on it would be lost. */
export class PelagoDataPlacesError extends Error {
  constructor(
    readonly problem: PelagoDataPlacesProblem,
    readonly path: string
  ) {
    super(
      {
        'mark-unreadable': `Pelago cannot read ${path}, which says where your data is.`,
        'mark-missing': `Pelago cannot find ${path}, which says where your data is.`,
        'home-missing': `Your data was moved to ${path}, but this folder is missing.`
      }[problem]
    )
    this.name = 'PelagoDataPlacesError'
  }
}

export type PelagoDataPlacesInput = {
  platform: NodeJS.Platform
  homeDir: string
  appDataDir: string | null
  turnedOn: boolean
}

export type PelagoDataPlacesDecision = PelagoDataPlaces & {
  /** `mark`: a mark says so. `fresh`: no data of either kind. `old-data`: the mover has work.
   *  `not-used`: this system or this version keeps the old names. */
  reason: 'mark' | 'fresh' | 'old-data' | 'not-used'
}

const isMissing = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error.code === 'ENOENT' || error.code === 'ENOTDIR')

/** Null when the file is not there. Any other fault stops the start. */
function readMark(path: string): ReturnType<typeof parsePelagoHomeMark> {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw new PelagoDataPlacesError('mark-unreadable', path)
  }
  const mark = parsePelagoHomeMark(text)
  if (!mark) {
    throw new PelagoDataPlacesError('mark-unreadable', path)
  }
  return mark
}

function folderExists(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch (error) {
    // A folder that cannot be looked at is there: it must not count as "no data".
    return !isMissing(error)
  }
}

function holdsSomething(path: string): boolean {
  try {
    return readdirSync(path).length > 0
  } catch (error) {
    return !isMissing(error)
  }
}

/** The decision itself, from the disk as it is now. Never writes. */
export function decidePelagoDataPlaces(input: PelagoDataPlacesInput): PelagoDataPlacesDecision {
  const { homeDir, appDataDir } = input
  const places = (
    pair: PelagoDataPair,
    reason: PelagoDataPlacesDecision['reason']
  ): PelagoDataPlacesDecision => ({ pair, homeDir, appDataDir, reason })
  if (input.platform !== 'win32' || !appDataDir) {
    return places('old', 'not-used')
  }
  const newHome = join(homeDir, PELAGO_HOME_DIR_NAMES.new)
  const newUserData = join(appDataDir, PELAGO_USER_DATA_DIR_NAMES.new)
  const markPath = join(newUserData, PELAGO_HOME_MARK_FILE)
  // The mark counts also with the switch off: a moved company must not wake up in its backup.
  const mark = readMark(markPath)
  if (mark) {
    if (mark.origin === 'moved' && !folderExists(newHome)) {
      throw new PelagoDataPlacesError('home-missing', newHome)
    }
    return places('new', 'mark')
  }
  // The twin in the home folder without the mark: between the two renames of a move the old pair is
  // still in force; otherwise the mark was lost.
  if (
    readMark(join(newHome, PELAGO_HOME_MARK_FILE)) &&
    !folderExists(newUserData + PELAGO_MOVING_SUFFIX)
  ) {
    throw new PelagoDataPlacesError('mark-missing', markPath)
  }
  if (!input.turnedOn) {
    return places('old', 'not-used')
  }
  const oldData =
    holdsSomething(join(homeDir, PELAGO_HOME_DIR_NAMES.old)) ||
    holdsSomething(join(appDataDir, PELAGO_USER_DATA_DIR_NAMES.old))
  return oldData ? places('old', 'old-data') : places('new', 'fresh')
}
