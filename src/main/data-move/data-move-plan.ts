// What one move is about: the folders it reads, the folders it fills and how paths are spelled in the
// data. The mover knows no other source of folders, so a test or a rehearsal can hand it any copy.
import { join, resolve } from 'node:path'
import {
  PELAGO_HOME_DIR_NAMES,
  PELAGO_MOVING_SUFFIX,
  PELAGO_USER_DATA_DIR_NAMES,
  type PelagoDataPair,
  type PelagoDataParents
} from '../../shared/app-lifecycle/pelago-data-places'

/** `home` is `~/.orca`, `data` is `%APPDATA%\Orca`. One folder can be both, as on a server. */
export type DataMoveRole = 'home' | 'data'

export type DataMoveRoot = {
  name: DataMoveRole
  roles: readonly DataMoveRole[]
  /** Read, never written. */
  from: string
  /** Filled while the other pair is still in force. */
  stage: string
  /** The stage gets this name by one rename. */
  to: string
}

export type DataMovePlan = {
  /** The pair that is being filled: `new` for the move, `old` for the way back. */
  direction: PelagoDataPair
  /** In the order of the switch. The last one holds the journal; its rename is the switch. */
  roots: readonly DataMoveRoot[]
  /** The folders as the data itself names them. Differs from `from` only in a rehearsal on a copy. */
  named: { home: string; data: string | null }
}

export type DataMoveFolders = {
  fromHome: string
  /** Null or the same as `fromHome`: one folder holds everything. */
  fromData: string | null
  toHome: string
  toData: string | null
  /** For a rehearsal: where the copied company used to lie. */
  namedHome?: string
  namedData?: string | null
}

export function dataMovePlan(
  folders: DataMoveFolders,
  direction: PelagoDataPair = 'new'
): DataMovePlan {
  const fromHome = resolve(folders.fromHome)
  const toHome = resolve(folders.toHome)
  const fromData = folders.fromData ? resolve(folders.fromData) : null
  const twoFolders = fromData !== null && fromData !== fromHome
  if (twoFolders && !folders.toData) {
    throw new Error('The move needs a target for the second folder.')
  }
  const home: DataMoveRoot = {
    name: 'home',
    roles: twoFolders ? ['home'] : ['home', 'data'],
    from: fromHome,
    stage: toHome + PELAGO_MOVING_SUFFIX,
    to: toHome
  }
  const namedHome = resolve(folders.namedHome ?? fromHome)
  if (!twoFolders) {
    return { direction, roots: [home], named: { home: namedHome, data: null } }
  }
  const toData = resolve(folders.toData ?? '')
  return {
    direction,
    roots: [
      home,
      {
        name: 'data',
        roles: ['data'],
        from: fromData,
        stage: toData + PELAGO_MOVING_SUFFIX,
        to: toData
      }
    ],
    named: { home: namedHome, data: resolve(folders.namedData ?? fromData) }
  }
}

/** The plan for the real folders of this user. */
export function dataMovePlanFor(
  parents: PelagoDataParents,
  direction: PelagoDataPair = 'new'
): DataMovePlan {
  const from = direction === 'new' ? 'old' : 'new'
  const inAppData = (pair: PelagoDataPair): string | null =>
    parents.appDataDir ? join(parents.appDataDir, PELAGO_USER_DATA_DIR_NAMES[pair]) : null
  return dataMovePlan(
    {
      fromHome: join(parents.homeDir, PELAGO_HOME_DIR_NAMES[from]),
      fromData: inAppData(from),
      toHome: join(parents.homeDir, PELAGO_HOME_DIR_NAMES[direction]),
      toData: inAppData(direction)
    },
    direction
  )
}

/** Pure text, so a path of Windows is understood on every system. */
export const parentOfNamed = (folder: string): string => folder.replace(/[\\/]+[^\\/]+[\\/]*$/, '')

/** The parents the data itself speaks of. */
export const namedParents = (plan: DataMovePlan): PelagoDataParents => ({
  homeDir: parentOfNamed(plan.named.home),
  appDataDir: plan.named.data ? parentOfNamed(plan.named.data) : null
})

export const journalRoot = (plan: DataMovePlan): DataMoveRoot => plan.roots.at(-1)!

/** Inside the data folder, before and after the switch: journal, list of files and report. */
export const DATA_MOVE_RECORD_FOLDER = 'data-move'

export const stagedRecordFolder = (plan: DataMovePlan): string =>
  join(journalRoot(plan).stage, DATA_MOVE_RECORD_FOLDER)
