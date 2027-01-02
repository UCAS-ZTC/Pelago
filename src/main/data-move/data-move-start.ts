// Decides at the very start of the app whether this start belongs to the move of the data folders. Then
// nothing else of Pelago runs: the mover works with a throw-away profile, and Pelago starts anew after it.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, type Event } from 'electron'
import {
  PELAGO_HOME_MARK_FILE,
  parsePelagoHomeMark,
  type PelagoDataParents
} from '../../shared/app-lifecycle/pelago-data-places'
import { setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  decidePelagoDataPlaces,
  pelagoDataMoveTurnedOn,
  type PelagoDataPlacesDecision
} from '../data-places/data-places-in-force'
import { markFreshPelagoDataPlaces } from '../data-places/fresh-data-places-mark'
import { ElectronSecretStore } from '../host/electron-secret-store'
import { guardedSafeStorage, prepareWindowsSafeStorage } from '../host/safe-storage-availability'
import { mainI18n, prepareEarlyMainUiLanguage, translateMain } from '../i18n/main-i18n'
import { stopLocalTerminalDaemons } from '../daemon/launch/local-terminal-daemon-stop'
import { argvRequestsServeMode } from '../startup/serve-launch/serve-mode-argv'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { claudeProjectFolders } from './data-move-claude-transcripts'
import { standingOfDataMove } from './data-move-decide'
import { guideDataMove, type DataMoveGuideEnd } from './data-move-guide'
import { dataMovePlanFor, journalRoot, type DataMovePlan } from './data-move-plan'
import { terminalsOfOldFolder } from './data-move-terminals'
import { openDataMoveWindow } from './data-move-window'
import { startDataMoveThread } from './data-move-worker'

/** Lets a build that is not installed, or one with its own profile folder, go through the move. */
export const PELAGO_DATA_MOVE_ANY_START_ENV = 'PELAGO_DATA_MOVE_ANY_START'
/** Left in the throw-away profile: the start right after the mover goes past the question once. */
const PASS = 'pass-once'
const PASS_COUNTS_MS = 5 * 60 * 1000
/** One name for all starts, so a second one finds the first. */
const PROFILE = 'pelago-data-move'

export const dataMoveProfileFolder = (): string => join(tmpdir(), PROFILE)

/** True once: the note is taken away with the first look. */
export function mayPassOnce(profile: string, now: number): boolean {
  const note = join(profile, PASS)
  try {
    const at = Number(readFileSync(note, 'utf8'))
    rmSync(note, { force: true })
    return Math.abs(now - at) < PASS_COUNTS_MS
  } catch {
    return false
  }
}

/** Arguments for the start after the mover. A profile folder that was named follows the data. */
export function argumentsAfterDataMove(
  argv: readonly string[],
  plan: DataMovePlan,
  end: DataMoveGuideEnd
): string[] {
  const { from, to } = journalRoot(plan)
  return argv.map((arg) =>
    end !== 'old' && arg.toLowerCase() === `--user-data-dir=${from}`.toLowerCase()
      ? `--user-data-dir=${to}`
      : arg
  )
}

function belongsToTheMove(argv: readonly string[]): boolean {
  if (process.platform !== 'win32' || argvRequestsServeMode(argv) || isBackgroundLaunch()) {
    return false
  }
  return (
    process.env[PELAGO_DATA_MOVE_ANY_START_ENV] === '1' ||
    (app.isPackaged && !app.commandLine.hasSwitch('user-data-dir'))
  )
}

/** As the ordinary start does it: Windows is asked; a named profile folder goes by the environment. */
function appDataFolder(homeDir: string): string {
  const named = process.env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming')
  if (app.commandLine.hasSwitch('user-data-dir')) {
    return named
  }
  try {
    return app.getPath('appData') || named
  } catch {
    return named
  }
}

function decide(): PelagoDataPlacesDecision | null {
  const homeDir = homedir()
  try {
    return decidePelagoDataPlaces({
      platform: process.platform,
      homeDir,
      appDataDir: appDataFolder(homeDir),
      turnedOn: pelagoDataMoveTurnedOn()
    })
  } catch {
    // A damaged new pair is explained by the ordinary start.
    return null
  }
}

function isUnconfirmed(dataFolder: string): boolean {
  try {
    const text = readFileSync(join(dataFolder, PELAGO_HOME_MARK_FILE), 'utf8')
    return parsePelagoHomeMark(text)?.state === 'switched'
  } catch {
    return false
  }
}

/** True when the mover has taken this start. */
export function startDataMoveInstead(argv: readonly string[] = process.argv): boolean {
  if (!belongsToTheMove(argv)) {
    return false
  }
  const decision = decide()
  if (!decision?.appDataDir) {
    return false
  }
  const plan = dataMovePlanFor(decision)
  const isCheck = decision.reason === 'mark' && isUnconfirmed(journalRoot(plan).to)
  if (
    (decision.reason !== 'old-data' && !isCheck) ||
    mayPassOnce(dataMoveProfileFolder(), Date.now())
  ) {
    forgetProfileLater()
    return false
  }
  startOwnProfile(journalRoot(plan)[isCheck ? 'to' : 'from'])
  if (!app.requestSingleInstanceLock()) {
    app.exit(0)
    return true
  }
  void app
    .whenReady()
    .then(() => visit(plan, decision))
    .catch((error: unknown) => {
      console.error('[data-move] The mover ended with a fault:', error)
      return 'old' as const
    })
    .then((end) => {
      if (end === 'old') {
        writeFileSync(join(dataMoveProfileFolder(), PASS), String(Date.now()))
      }
      app.relaunch({ args: argumentsAfterDataMove(argv.slice(1), plan, end) })
      app.exit(0)
    })
  return true
}

/**
 * The key for all sealed values lies in `Local State` of the data folder, sealed by Windows for this
 * user. Electron reads it from the profile folder while it starts, so the copy must be there now.
 */
function startOwnProfile(dataFolder: string): void {
  const profile = dataMoveProfileFolder()
  mkdirSync(profile, { recursive: true })
  const keyFile = join(dataFolder, 'Local State')
  if (existsSync(keyFile)) {
    try {
      copyFileSync(keyFile, join(profile, 'Local State'))
    } catch (error) {
      // Held by a second start, which copied the same file. A wrong key shows before the copy begins.
      console.warn('[data-move] Could not copy the key file:', error)
    }
  }
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
}

/** The mover has just ended and its helpers may still hold files. What stays, goes another time. */
function forgetProfileLater(): void {
  const profile = dataMoveProfileFolder()
  if (existsSync(profile)) {
    setTimeout(() => {
      void rm(profile, { recursive: true, force: true }).catch(() => {})
    }, 60_000).unref()
  }
}

async function visit(plan: DataMovePlan, parents: PelagoDataParents): Promise<DataMoveGuideEnd> {
  app.on('window-all-closed', (event?: Event) => event?.preventDefault?.())
  await prepareEarlyMainUiLanguage()
  await prepareWindowsSafeStorage()
  setSecretStore(new ElectronSecretStore())
  const window = await openDataMoveWindow()
  app.on('second-instance', () => window.focus())
  const oldData = journalRoot(plan).from
  try {
    const end = await guideDataMove({
      words: {
        lang: mainI18n.language,
        t: (key, fallback, values) => translateMain(key, fallback, values)
      },
      standing: await standingOfDataMove(plan),
      show: window.show,
      nextAct: window.nextAct,
      onAct: window.onAct,
      terminals: () => terminalsOfOldFolder(oldData),
      endTerminals: () => stopLocalTerminalDaemons(oldData),
      work: (options) =>
        startDataMoveThread({
          ...options,
          plan,
          claudeProjects: claudeProjectFolders(parents.homeDir, process.env),
          openSealed: (sealed) => guardedSafeStorage.decryptString(sealed)
        }),
      now: Date.now
    })
    if (end === 'empty') {
      markFreshPelagoDataPlaces(parents)
    }
    return end
  } finally {
    window.close()
  }
}
