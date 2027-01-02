// Turns the old folders into the new ones inside stored text. The forms of a path (slashes, `~`,
// `%APPDATA%`, `file:///`, `/mnt/c/`) are the business of the central place; this file adds JSON and,
// for a rehearsal, targets with other names.
import {
  PELAGO_HOME_DIR_NAMES,
  PELAGO_USER_DATA_DIR_NAMES,
  pelagoPathInPair,
  pelagoPathsInTextToPair
} from '../../shared/app-lifecycle/pelago-data-places'
import { namedParents, parentOfNamed, type DataMovePlan } from './data-move-plan'

export type DataMovePathMap = {
  /** One whole path. */
  path: (value: string) => string
  /** All paths inside a text, a JSON document or lines of JSON. */
  text: (value: string) => string
  /** What a text must contain to be worth a look; for the search inside databases. */
  needles: readonly string[]
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const nameOf = (folder: string): string => folder.slice(parentOfNamed(folder).length + 1)
const fold = (path: string): string => path.replace(/[\\/]+/g, '/').toLowerCase()

/** In a rehearsal the copied company named other folders than the ones that are being filled. */
function relocation(from: string, to: string): ((text: string, whole: boolean) => string) | null {
  if (fold(from) === fold(to)) {
    return null
  }
  const source = from
    .split(/[\\/]+/)
    .filter(Boolean)
    .map(escapeRegex)
    .join('([\\\\/]+)')
  const lead = /^[\\/]/.test(from) ? '(?:[\\\\/]+)' : ''
  const after = '(?![a-z0-9_-]|\\.[a-z0-9])'
  const inText = new RegExp(`(?<![a-z0-9_.~-])${lead}${source}${after}`, 'gi')
  const atStart = new RegExp(`^${lead}${source}${after}`, 'i')
  return (text, whole) =>
    text.replace(whole ? atStart : inText, (_match, ...groups: unknown[]) => {
      // The same kind and number of slashes as the text has, so JSON stays JSON.
      const separator = typeof groups[0] === 'string' ? groups[0] : '/'
      return to.replace(/[\\/]+/g, () => separator)
    })
}

const JSON_STRING_RE = /"(?:[^"\\]|\\.)*"/g
const parses = (text: string): boolean => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}
/** A JSON document, or one on every line. A note that only begins with a bracket is neither. */
const isJson = (text: string): boolean =>
  /^\s*[{["]/.test(text) &&
  (parses(text) || text.split('\n').every((line) => line.trim() === '' || parses(line)))

/** `onChange` hears every whole string of a JSON document that changed. */
export function dataMovePathMap(
  plan: DataMovePlan,
  onChange: (before: string, after: string) => void = () => {}
): DataMovePathMap {
  const parents = namedParents(plan)
  const relocations = plan.roots.flatMap((root) => {
    const named = root.name === 'home' ? plan.named.home : plan.named.data
    const known = root.name === 'home' ? PELAGO_HOME_DIR_NAMES : PELAGO_USER_DATA_DIR_NAMES
    if (!named) {
      return []
    }
    const from = `${parentOfNamed(named)}/${known[plan.direction]}`
    // A folder that never had one of the known names is only moved, not renamed.
    const hasKnownName = Object.values(known).some((name) => fold(name) === fold(nameOf(named)))
    const change = relocation(hasKnownName ? from : named, root.to)
    return change ? [change] : []
  })
  const path = (value: string): string =>
    relocations.reduce(
      (text, change) => change(text, true),
      pelagoPathInPair(value, plan.direction, parents)
    )
  const plain = (value: string): string =>
    relocations.reduce(
      (text, change) => change(text, false),
      pelagoPathsInTextToPair(value, plan.direction, parents)
    )
  // Only the strings that change are written anew; numbers, order and layout stay as they were.
  const inJson = (value: string): string =>
    value.replace(JSON_STRING_RE, (literal) => {
      let decoded: unknown
      try {
        decoded = JSON.parse(literal)
      } catch {
        return literal
      }
      if (typeof decoded !== 'string') {
        return literal
      }
      const changed = text(decoded)
      if (changed === decoded) {
        return literal
      }
      onChange(decoded, changed)
      return JSON.stringify(changed)
    })
  const needles = [
    ...new Set(
      [
        PELAGO_USER_DATA_DIR_NAMES[plan.direction === 'new' ? 'old' : 'new'],
        nameOf(plan.named.home),
        ...(plan.named.data ? [nameOf(plan.named.data)] : [])
      ].map((name) => name.toLowerCase())
    )
  ]
  const mayHold = new RegExp(needles.map(escapeRegex).join('|'), 'i')
  const text = (value: string): string => {
    if (!mayHold.test(value)) {
      return value
    }
    return isJson(value) ? inJson(value) : plain(value)
  }
  return { path, text, needles }
}
