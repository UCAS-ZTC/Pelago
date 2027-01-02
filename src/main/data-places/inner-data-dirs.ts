// The small folder Pelago keeps inside an employee's home, inside the company's tool list and inside projects.
// New ones get the name in force; one that still has the old name is used as it is.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  PELAGO_DATA_DIR_NAMES,
  PELAGO_HOME_DIR_NAMES
} from '../../shared/app-lifecycle/pelago-data-places'
import { pelagoDataPlaces } from './data-places-in-force'

function employeeDataDirName(folder: string): string {
  const { old, new: current } = PELAGO_HOME_DIR_NAMES
  return !existsSync(join(folder, current)) && existsSync(join(folder, old)) ? old : current
}

// Looked up once per home and process, by whoever asks first: only the mover renames this folder, and a move
// ends with a new start. Held as a value for the reason given at `firstLook` in `data-places-in-force.ts`.
const firstLook = { nameOf: employeeDataDirName }
const known = new Map<string, string>()

/** An employee's settings (`bot-tools.json`, sign-ins, excerpts waiting for the chat). The mover renames this
 *  folder; a home that was copied in by hand keeps the old name and must not lose its tools by that. */
export function employeeDataDir(folder: string): string {
  if (pelagoDataPlaces().pair === 'old') {
    return join(folder, PELAGO_HOME_DIR_NAMES.old)
  }
  let name = known.get(folder)
  if (name === undefined) {
    name = firstLook.nameOf(folder)
    known.set(folder, name)
  }
  return join(folder, name)
}

/** Every name such a folder can have in a project now: the one in force first. Projects are never changed by a
 *  move, so what is not found under the first name may still lie under the other. */
export const projectDataDirNames = (): readonly string[] =>
  pelagoDataPlaces().pair === 'old'
    ? [PELAGO_HOME_DIR_NAMES.old]
    : PELAGO_DATA_DIR_NAMES.toReversed()
