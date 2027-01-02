// Is there something to move, and where does a move stand? Reads only.
import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  PELAGO_BEFORE_SUFFIX,
  PELAGO_FAILED_SUFFIX
} from '../../shared/app-lifecycle/pelago-data-places'
import { journalRoot, type DataMovePlan } from './data-move-plan'
import { isMissingFile } from './data-move-put-off'
import { readDataMoveMark } from './data-move-switch'

export type DataMoveStanding =
  /** The new pair is in force and proved. */
  | 'done'
  /** The new pair is in force, its first start has not been checked. */
  | 'check'
  /** The old pair holds a company of Pelago, perhaps with a copy already begun. */
  | 'move'
  /** The old pair holds data, but nothing Pelago made: it is Orca's. Only the owner can say. */
  | 'orca-only'
  | 'nothing'

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    (error: unknown) => !isMissingFile(error)
  )

const holdsSomething = (folder: string): Promise<boolean> =>
  readdir(folder).then(
    (names) => names.some((name) => !name.startsWith('orcad.lock')),
    (error: unknown) => !isMissingFile(error)
  )

const MADE_BY_PELAGO = {
  home: ['pelago-credential-vault.enc', 'pelago-model-providers.json', 'bots/_shared'],
  data: ['pelago-org.sqlite']
} as const

export async function isPelagoCompany(plan: DataMovePlan): Promise<boolean> {
  for (const root of plan.roots) {
    for (const role of root.roles) {
      for (const name of MADE_BY_PELAGO[role]) {
        if (await exists(join(root.from, name))) {
          return true
        }
      }
    }
  }
  return false
}

export async function standingOfDataMove(plan: DataMovePlan): Promise<DataMoveStanding> {
  const mark = await readDataMoveMark(journalRoot(plan).to)
  if (mark) {
    return mark.state === 'confirmed' ? 'done' : 'check'
  }
  const held = await Promise.all(plan.roots.map((root) => holdsSomething(root.from)))
  if (!held.some(Boolean)) {
    return 'nothing'
  }
  return (await isPelagoCompany(plan)) ? 'move' : 'orca-only'
}

/** Folders with the names a failed move or a way back gave them, the newest first. */
export async function foldersSetAside(plan: DataMovePlan): Promise<string[]> {
  const found: string[] = []
  for (const root of plan.roots) {
    const names = await readdir(dirname(root.to)).catch(() => [])
    for (const suffix of [PELAGO_FAILED_SUFFIX, PELAGO_BEFORE_SUFFIX]) {
      const start = basename(root.to) + suffix
      found.push(
        ...names
          .filter((name) => name.startsWith(start))
          .map((name) => join(dirname(root.to), name))
      )
    }
  }
  return found.sort().toReversed()
}
