// One start of the app that belongs to the mover: a throw-away profile, the small window, and then a new
// start of Pelago with the folders that are in force.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, type Event } from 'electron'
import type { PelagoDataParents } from '../../shared/app-lifecycle/pelago-data-places'
import { setSecretStore } from '../../shared/secure-storage/secret-store'
import { stopLocalTerminalDaemons } from '../daemon/launch/local-terminal-daemon-stop'
import { writePelagoHomeMark } from '../data-places/fresh-data-places-mark'
import { ElectronSecretStore } from '../host/electron-secret-store'
import { guardedSafeStorage, prepareWindowsSafeStorage } from '../host/safe-storage-availability'
import { mainI18n, prepareEarlyMainUiLanguage, translateMain } from '../i18n/main-i18n'
import { forgetWayBack } from './data-move-back'
import { claudeProjectFolders } from './data-move-claude-transcripts'
import { standingOfDataMove } from './data-move-decide'
import { guideDataMove, guideWayBack, type DataMoveGuideEnd } from './data-move-guide'
import { dataMoveWithoutWindow, isWithoutWindow } from './data-move-no-window'
import { dataMovePlanFor, journalRoot, type DataMovePlan } from './data-move-plan'
import { assertTargetsAreFree } from './data-move-space'
import { takeHooksOutOfOtherPrograms } from './data-move-take-hooks-out'
import { terminalsOfOldFolder } from './data-move-terminals'
import { openDataMoveWindow } from './data-move-window'
import { startDataMoveThread } from './data-move-worker'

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

/** The mover has just ended and its helpers may still hold files. What stays, goes another time. */
export function forgetProfileLater(): void {
  const profile = dataMoveProfileFolder()
  if (existsSync(profile)) {
    setTimeout(() => {
      void rm(profile, { recursive: true, force: true }).catch(() => {})
    }, 60_000).unref()
  }
}

export type DataMoveVisit = {
  parents: PelagoDataParents
  work: 'move' | 'back'
  /** The data folder whose key file opens the saved values. */
  keyFolder: string
}

/** Takes over the process. Pelago itself starts anew when it is done. */
export function beginDataMoveVisit(visit: DataMoveVisit, argv: readonly string[]): void {
  const plan = dataMovePlanFor(visit.parents, visit.work === 'back' ? 'old' : 'new')
  startOwnProfile(visit.keyFolder)
  if (!app.requestSingleInstanceLock()) {
    app.exit(0)
    return
  }
  void app
    .whenReady()
    .then(() => guide(plan, visit))
    .catch((error: unknown) => {
      console.error('[data-move] The mover ended with a fault:', error)
      return 'old' as const
    })
    .then((end) => {
      if (end === 'back') {
        // This version would ask at once whether the data should move again.
        app.exit(0)
        return
      }
      if (end === 'old') {
        writeFileSync(join(dataMoveProfileFolder(), PASS), String(Date.now()))
      }
      app.relaunch({ args: argumentsAfterDataMove(argv.slice(1), plan, end) })
      app.exit(0)
    })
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

/** The owner leaves Orca's data to Orca: Pelago begins in its own folders and never asks again. */
async function beginEmpty(plan: DataMovePlan): Promise<void> {
  await assertTargetsAreFree(plan)
  const since = new Date().toISOString()
  // The data folder first: its mark decides, and the other one alone would look like a lost company.
  for (const root of plan.roots.toReversed()) {
    writePelagoHomeMark(root.to, { format: 1, origin: 'fresh', state: 'confirmed', since })
  }
}

async function guide(plan: DataMovePlan, visit: DataMoveVisit): Promise<DataMoveGuideEnd> {
  app.on('window-all-closed', (event?: Event) => event?.preventDefault?.())
  await prepareEarlyMainUiLanguage()
  await prepareWindowsSafeStorage()
  setSecretStore(new ElectronSecretStore())
  const window = isWithoutWindow() ? dataMoveWithoutWindow() : await openDataMoveWindow()
  app.on('second-instance', () => window.focus())
  const dataFolder = journalRoot(plan).from
  const ports: Parameters<typeof guideDataMove>[0] = {
    words: {
      lang: mainI18n.language,
      t: (key, fallback, values) => translateMain(key, fallback, values)
    },
    standing: await standingOfDataMove(plan),
    show: window.show,
    nextAct: window.nextAct,
    onAct: window.onAct,
    terminals: () => terminalsOfOldFolder(dataFolder),
    endTerminals: () => stopLocalTerminalDaemons(dataFolder),
    work: (options) =>
      startDataMoveThread({
        ...options,
        plan,
        claudeProjects: claudeProjectFolders(visit.parents.homeDir, process.env),
        openSealed: (sealed) => guardedSafeStorage.decryptString(sealed)
      }),
    now: Date.now
  }
  try {
    if (visit.work === 'back') {
      const end = await guideWayBack(ports, () => takeHooksOutOfOtherPrograms(dataFolder))
      if (end !== 'back') {
        forgetWayBack(dataFolder)
      }
      return end
    }
    const end = await guideDataMove(ports)
    if (end === 'empty') {
      await beginEmpty(plan)
    }
    return end
  } finally {
    window.close()
  }
}
