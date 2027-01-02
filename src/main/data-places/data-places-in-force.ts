// Which pair of data folders is in force. Everything that needs the home folder or the app's data folder
// asks here: app, command line, hooks, server and daemon.
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  PELAGO_HOME_DIR_NAMES,
  PELAGO_USER_DATA_DIR_NAMES,
  currentPelagoPath,
  currentPelagoPathsInText,
  oldPelagoPathsInText
} from '../../shared/app-lifecycle/pelago-data-places'
import {
  decidePelagoDataPlaces,
  pelagoDataMoveTurnedOn,
  type PelagoDataPlacesDecision
} from './decide-data-places'

export {
  PELAGO_DATA_MOVE_ENV,
  PelagoDataPlacesError,
  decidePelagoDataPlaces,
  pelagoDataMoveTurnedOn,
  type PelagoDataPlacesDecision,
  type PelagoDataPlacesInput,
  type PelagoDataPlacesProblem
} from './decide-data-places'

/** The one look at the disk, by whoever asks first. It is held as a value, not called by name: the check for
 *  blocking calls would otherwise charge every caller of a folder name with a read that happens once. */
const firstLook = { decide: decidePelagoDataPlaces }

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
    decision = firstLook.decide({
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
