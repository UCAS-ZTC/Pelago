// The small folder Pelago keeps inside an employee's home, inside the company's tool list and inside projects.
// New ones get the name in force; one that still has the old name is used as it is.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  PELAGO_DATA_DIR_NAMES,
  PELAGO_HOME_DIR_NAMES
} from '../../shared/app-lifecycle/pelago-data-places'
import { pelagoDataPlaces, pelagoHomeDirName } from './data-places-in-force'

/** An employee's settings (`bot-tools.json`, sign-ins, excerpts waiting for the chat). The mover renames this
 *  folder; a home that was copied in by hand keeps the old name and must not lose its tools by that. */
export function employeeDataDir(folder: string): string {
  const current = join(folder, pelagoHomeDirName())
  if (pelagoDataPlaces().pair === 'old' || existsSync(current)) {
    return current
  }
  const old = join(folder, PELAGO_HOME_DIR_NAMES.old)
  return existsSync(old) ? old : current
}

/** The name of the folder that holds `file` inside a project: the one in force, or the old one when only that
 *  has the file. Projects are never changed by a move. */
export function projectDataDirName(projectPath: string, file: string): string {
  const current = pelagoHomeDirName()
  const { old } = PELAGO_HOME_DIR_NAMES
  return current !== old &&
    !existsSync(join(projectPath, current, file)) &&
    existsSync(join(projectPath, old, file))
    ? old
    : current
}

/** Every name such a folder can have in a project now: the one in force first. */
export const projectDataDirNames = (): readonly string[] =>
  pelagoDataPlaces().pair === 'old'
    ? [PELAGO_HOME_DIR_NAMES.old]
    : PELAGO_DATA_DIR_NAMES.toReversed()
