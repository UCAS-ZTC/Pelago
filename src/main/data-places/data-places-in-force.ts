// Decides once per process which pair of data folders is in force. Everything that needs the home
// folder or the app's data folder asks here: app, command line, hooks, server and daemon.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  PELAGO_HOME_DIR_NAMES,
  PELAGO_HOME_MARK_FILE,
  PELAGO_MOVING_SUFFIX,
  PELAGO_USER_DATA_DIR_NAMES,
  currentPelagoPath,
  currentPelagoPathsInText,
  oldPelagoPathsInText,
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

/** `%APPDATA%`, or where Windows puts it when the variable is missing. Null on other systems. */
function windowsAppDataDir(homeDir: string, env: NodeJS.ProcessEnv): string | null {
  return process.platform === 'win32'
    ? (knownAppDataDir ?? (env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming')))
    : null
}

const decided = new Map<string, PelagoDataPlacesDecision>()
let installed: PelagoDataPlacesDecision | null = null
let knownAppDataDir: string | null = null

/** The app asks Windows itself where roaming data lies, which can differ from the variable. */
export function setPelagoAppDataDir(appDataDir: string): void {
  knownAppDataDir = appDataDir
}

/** Accounts without an entry and without HOME (some containers) have none. */
function userHome(): string {
  try {
    return homedir()
  } catch {
    return ''
  }
}

/** The pair in force. Read from the disk once per process; a move ends with a new start. */
export function pelagoDataPlaces(): PelagoDataPlacesDecision {
  if (installed) {
    return installed
  }
  const homeDir = userHome()
  const appDataDir = windowsAppDataDir(homeDir, process.env)
  // One entry in a real process. Tests change their home within one process.
  const key = `${process.platform}\0${homeDir}\0${appDataDir ?? ''}`
  let decision = decided.get(key)
  if (!decision) {
    decision = decidePelagoDataPlaces({
      platform: process.platform,
      homeDir,
      appDataDir,
      turnedOn: pelagoDataMoveTurnedOn()
    })
    decided.set(key, decision)
  }
  return decision
}

/** The name of the data folder in the user's home: `.orca` or `.pelago`. */
export const pelagoHomeDirName = (): string => PELAGO_HOME_DIR_NAMES[pelagoDataPlaces().pair]

/** The data folder in the user's home. `homeDir` is for callers that were given another home. */
export const pelagoHomeFolder = (homeDir: string = homedir()): string =>
  join(homeDir, pelagoHomeDirName())

/** The name of the app's data folder. `oldName` keeps the spelling a caller always used. */
export const pelagoUserDataDirName = (oldName: string = PELAGO_USER_DATA_DIR_NAMES.old): string =>
  pelagoDataPlaces().pair === 'new' ? PELAGO_USER_DATA_DIR_NAMES.new : oldName

/** The app's data folder below `appDataDir`. */
export const pelagoUserDataFolder = (appDataDir: string, oldName?: string): string =>
  join(appDataDir, pelagoUserDataDirName(oldName))

/** A path below the old pair, as it is named today; for paths out of records, chats and orders. */
export const toCurrentPelagoPath = (path: string): string =>
  currentPelagoPath(path, pelagoDataPlaces())

export const toCurrentPelagoPathsInText = (text: string): string =>
  currentPelagoPathsInText(text, pelagoDataPlaces())

export const oldPelagoPathsIn = (text: string): { old: string; current: string }[] =>
  oldPelagoPathsInText(text, pelagoDataPlaces())

/** For tests on other systems than Windows. Null goes back to reading the disk. */
export function installPelagoDataPlacesForTests(decision: PelagoDataPlacesDecision | null): void {
  installed = decision
  knownAppDataDir = null
  decided.clear()
}
