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

type Relocation = (text: string, whole: boolean) => string

/** The same kind and number of slashes as the text has, so JSON stays JSON. */
const withSlashesOf = (to: string, separator: unknown): string => {
  const slashes = typeof separator === 'string' ? separator : '/'
  return to.replace(/[\\/]+/g, () => slashes)
}

/** Exchanges one folder; `folderFor` may look at the two names that follow it. */
function folderChange(from: string, folderFor: (rest: string) => string): Relocation {
  const source = from
    .split(/[\\/]+/)
    .filter(Boolean)
    .map(escapeRegex)
    .join('([\\\\/]+)')
  const lead = /^[\\/]/.test(from) ? '(?:[\\\\/]+)' : ''
  const after = '(?![a-z0-9_-]|\\.[a-z0-9])(?=((?:[\\\\/]+[^\\\\/\\r\\n"\'<>|*?:]+){0,2}))'
  const inText = new RegExp(`(?<![a-z0-9_.~-])${lead}${source}${after}`, 'gi')
  const atStart = new RegExp(`^${lead}${source}${after}`, 'i')
  return (text, whole) =>
    text.replace(whole ? atStart : inText, (...found: unknown[]) => {
      const groups = found.slice(
        1,
        found.findIndex((part) => typeof part === 'number')
      )
      return withSlashesOf(folderFor(String(groups.at(-1) ?? '')), groups[0])
    })
}

/** In a rehearsal the copied company named other folders than the ones that are being filled. */
const relocation = (from: string, to: string): Relocation | null =>
  fold(from) === fold(to) ? null : folderChange(from, () => to)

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

function jsonAware(
  plain: (value: string) => string,
  needles: readonly string[],
  onChange: (before: string, after: string) => void
): DataMovePathMap['text'] {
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
  const mayHold = new RegExp(needles.map(escapeRegex).join('|'), 'i')
  const text = (value: string): string => {
    if (!mayHold.test(value)) {
      return value
    }
    return isJson(value) ? inJson(value) : plain(value)
  }
  return text
}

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
  const needles = [
    ...new Set(
      [
        PELAGO_USER_DATA_DIR_NAMES[plan.direction === 'new' ? 'old' : 'new'],
        nameOf(plan.named.home),
        ...(plan.named.data ? [nameOf(plan.named.data)] : [])
      ].map((name) => name.toLowerCase())
    )
  ]
  return { path, text: jsonAware(plain, needles, onChange), needles }
}

/** One named folder, led to another one by what lies in it. */
export function createFolderMap(
  named: string,
  folderFor: (rest: string) => string
): DataMovePathMap {
  const change = folderChange(named, folderFor)
  const needles = [nameOf(named).toLowerCase()]
  return {
    path: (value) => change(value, true),
    text: jsonAware(
      (value) => change(value, false),
      needles,
      () => {}
    ),
    needles
  }
}
