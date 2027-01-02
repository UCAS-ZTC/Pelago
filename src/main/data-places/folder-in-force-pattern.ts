import {
  PELAGO_HOME_DIR_NAMES,
  type PelagoDataPair
} from '../../shared/app-lifecycle/pelago-data-places'
import { pelagoDataPlaces } from './data-places-in-force'

/** For rules that OPEN something: what is an employee's own home, what is a shared folder. They know only
 *  the folder in force; otherwise the old copy would count as the employee's home and could be changed.
 *  Rules that CLOSE something take both names, from `shared/app-lifecycle/pelago-data-places.ts`. */
export function folderInForcePattern(build: (dirSource: string) => RegExp): () => RegExp {
  const sourceOf = (pair: PelagoDataPair) => PELAGO_HOME_DIR_NAMES[pair].replaceAll('.', '\\.')
  const patterns = { old: build(sourceOf('old')), new: build(sourceOf('new')) }
  return () => patterns[pelagoDataPlaces().pair]
}
