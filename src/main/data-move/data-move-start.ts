// Decides at the very start of the app whether this start belongs to the move of the data folders, and
// closes the old folders behind a company that has moved.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, dialog, shell } from 'electron'
import {
  PELAGO_HOME_MARK_FILE,
  parsePelagoHomeMark,
  type PelagoDataParents,
  type PelagoHomeMark
} from '../../shared/app-lifecycle/pelago-data-places'
import {
  decidePelagoDataPlaces,
  pelagoDataMoveTurnedOn,
  type PelagoDataPlacesDecision
} from '../data-places/data-places-in-force'
import { prepareEarlyMainUiLanguage, translateMain } from '../i18n/main-i18n'
import { argvRequestsServeMode } from '../startup/serve-launch/serve-mode-argv'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { closeOldFolders, lookAtOldFoldersLater } from './data-move-after'
import { finishInterruptedWayBack, isWayBackRequested } from './data-move-back'
import { findUnmovedCompany } from './data-move-finder'
import { dataMovePlanFor, journalRoot } from './data-move-plan'
import {
  beginDataMoveVisit,
  dataMoveProfileFolder,
  forgetProfileLater,
  mayPassOnce
} from './data-move-visit'

/** Lets a build that is not installed, or one with its own profile folder, go through the move. */
export const PELAGO_DATA_MOVE_ANY_START_ENV = 'PELAGO_DATA_MOVE_ANY_START'

function isInstalledApp(): boolean {
  return (
    process.platform === 'win32' &&
    (process.env[PELAGO_DATA_MOVE_ANY_START_ENV] === '1' ||
      (app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')))
  )
}

/** As the ordinary start does it: Windows is asked; a named profile folder goes by the environment. */
function parentsOfThisUser(): PelagoDataParents {
  const homeDir = homedir()
  const named = process.env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming')
  if (app.commandLine.hasSwitch('user-data-dir')) {
    return { homeDir, appDataDir: named }
  }
  try {
    return { homeDir, appDataDir: app.getPath('appData') || named }
  } catch {
    return { homeDir, appDataDir: named }
  }
}

function decide(parents: PelagoDataParents): PelagoDataPlacesDecision | null {
  try {
    return decidePelagoDataPlaces({
      ...parents,
      platform: process.platform,
      turnedOn: pelagoDataMoveTurnedOn()
    })
  } catch {
    // A damaged new pair is explained by the ordinary start.
    return null
  }
}

function markIn(dataFolder: string): PelagoHomeMark | null {
  try {
    return parsePelagoHomeMark(readFileSync(join(dataFolder, PELAGO_HOME_MARK_FILE), 'utf8'))
  } catch {
    return null
  }
}

/** True when this start belongs to the mover, or must not go on. */
export function startDataMoveInstead(argv: readonly string[] = process.argv): boolean {
  if (!isInstalledApp()) {
    return false
  }
  try {
    return decideThisStart(argv)
  } catch (error) {
    // The mover may fail; then Pelago starts with the folders in force, which are complete.
    console.error('[data-move] Could not look at the data folders:', error)
    return false
  }
}

function decideThisStart(argv: readonly string[]): boolean {
  const parents = parentsOfThisUser()
  finishInterruptedWayBack(parents)
  const decision = decide(parents)
  if (!decision) {
    return false
  }
  const unmoved = findUnmovedCompany(decision, translateMain)
  if (unmoved) {
    void explainUnmovedCompany(decision)
    return true
  }
  // A server and a start in the background have nobody to ask. They use the folders in force.
  const hasOwner = !argvRequestsServeMode(argv) && !isBackgroundLaunch()
  const newData = journalRoot(dataMovePlanFor(parents)).to
  const oldData = journalRoot(dataMovePlanFor(parents)).from
  const mark = decision.reason === 'mark' ? markIn(newData) : null
  if (hasOwner && !mayPassOnce(dataMoveProfileFolder(), Date.now())) {
    if (decision.reason === 'old-data') {
      beginDataMoveVisit({ parents, work: 'move', keyFolder: oldData }, argv)
      return true
    }
    if (mark?.state === 'switched') {
      beginDataMoveVisit({ parents, work: 'move', keyFolder: newData }, argv)
      return true
    }
    if (mark && isWayBackRequested(newData)) {
      beginDataMoveVisit({ parents, work: 'back', keyFolder: newData }, argv)
      return true
    }
  }
  forgetProfileLater()
  // A company that began in the new folders has no backup, and folders with the old names are Orca's.
  if (mark?.origin === 'moved') {
    if (!closeOldFolders(dataMovePlanFor(parents), hasOwner)) {
      return true
    }
    lookAtOldFoldersLater(dataMovePlanFor(parents))
  }
  return false
}

async function explainUnmovedCompany(decision: PelagoDataPlacesDecision): Promise<void> {
  await app.whenReady()
  await prepareEarlyMainUiLanguage()
  const words = findUnmovedCompany(decision, translateMain)
  if (words && !isBackgroundLaunch()) {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'Pelago',
      message: words.title,
      detail: words.text,
      buttons: [words.button, translateMain('dataMove.button.close', 'Close')],
      cancelId: 1
    })
    if (response === 0) {
      await shell.openExternal(words.url)
    }
  }
  app.exit(1)
}
