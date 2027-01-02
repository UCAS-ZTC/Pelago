/** Names of the folders that hold a user's Pelago data, old and new, and the rules to recognise them.
 *  Pure: no Node imports, because the web build reads it too. Which pair is in force is decided by
 *  `src/main/data-places/`. No other file of the product spells these folder names. */

export type PelagoDataPair = 'old' | 'new'

/** The folder in the user's home. */
export const PELAGO_HOME_DIR_NAMES: Readonly<Record<PelagoDataPair, string>> = {
  old: '.orca',
  new: '.pelago'
}

/** The app's data folder under `%APPDATA%`. */
export const PELAGO_USER_DATA_DIR_NAMES: Readonly<Record<PelagoDataPair, string>> = {
  old: 'Orca',
  new: 'Pelago'
}

/** The data folder on SSH, WSL and server hosts. They keep the old name in 0.2.25. */
export const REMOTE_HOST_DATA_DIR_NAME = PELAGO_HOME_DIR_NAMES.old

/** Both names, for a list that closes the folder whichever pair is in force. */
export const PELAGO_DATA_DIR_NAMES: readonly string[] = [
  PELAGO_HOME_DIR_NAMES.old,
  PELAGO_HOME_DIR_NAMES.new
]

/** Regex source for either name, without slashes and without anchors. */
export const PELAGO_DATA_DIR_SOURCE = String.raw`\.(?:orca|pelago)`
/** The same for grep -E and other tools that know no `(?:`. */
export const PELAGO_DATA_DIR_NAME_ERE = String.raw`\.(orca|pelago)`

/** Put behind a folder name while it is being copied, set aside after a failed move, or put aside
 *  before a way back. All of them hold keys, so the closing rules cover them too. */
export const PELAGO_MOVING_SUFFIX = '.moving'
export const PELAGO_FAILED_SUFFIX = '.failed-'
export const PELAGO_BEFORE_SUFFIX = '.before-'

const ASIDE_SOURCE = String.raw`(?:\.moving|\.(?:failed|before)-[a-z0-9-]+)?`
const DATA_SEGMENT_RE = new RegExp(
  `^${PELAGO_DATA_DIR_SOURCE}(?:-[a-f0-9]{8})?${ASIDE_SOURCE}$`,
  'iu'
)
const MACHINE_DIR_RE = /^\.orca-[a-f0-9]{8}$/u
const DATA_DIR_RE = new RegExp(`^${PELAGO_DATA_DIR_SOURCE}${ASIDE_SOURCE}$`, 'iu')
const USER_DATA_SEGMENT_RE = new RegExp(`^(?:orca|pelago)${ASIDE_SOURCE}$`, 'iu')

/** True for one path part that is a data folder of the home, old or new, in any state of a move,
 *  including a shared-home server's `<name>-<machine key>`. */
export const isPelagoDataSegment = (segment: string): boolean => DATA_SEGMENT_RE.test(segment)

/** A shared-home server's data folder for one machine, `<old name>-<machine key prefix>`. */
export const isMachineDataDirName = (segment: string): boolean => MACHINE_DIR_RE.test(segment)

/** The same as `isPelagoDataSegment` without the folders of shared-home servers. */
export const isPelagoDataDirName = (segment: string): boolean => DATA_DIR_RE.test(segment)

/** True for one path part under `%APPDATA%` that is the app's data folder, old or new. */
export const isPelagoUserDataSegment = (segment: string): boolean =>
  USER_DATA_SEGMENT_RE.test(segment)

/** What every search leaves out, as glob names without slashes. */
export const PELAGO_DATA_DIR_GLOBS: readonly string[] = PELAGO_DATA_DIR_NAMES.flatMap((name) => [
  name,
  name + PELAGO_MOVING_SUFFIX,
  `${name}${PELAGO_FAILED_SUFFIX}*`,
  `${name}${PELAGO_BEFORE_SUFFIX}*`
])

const NAMES_DATA_DIR_RE = new RegExp(String.raw`[\\/]${PELAGO_DATA_DIR_SOURCE}(?:[\\/]|$)`, 'i')
const BELOW_DATA_DIR_RE = new RegExp(String.raw`[\\/]${PELAGO_DATA_DIR_SOURCE}[\\/]`, 'i')
const DATA_DIR_PARTS_RE = new RegExp(String.raw`(?:^|\/)${PELAGO_DATA_DIR_SOURCE}(?=\/|$)`, 'gi')

/** True when either folder is a part of this path, or only when the path goes on below it. */
export const namesPelagoDataDir = (path: string): boolean => NAMES_DATA_DIR_RE.test(path)
export const isBelowPelagoDataDir = (path: string): boolean => BELOW_DATA_DIR_RE.test(path)

/** The path without the folder's name, to judge the rest of it by its own names. Forward slashes only. */
export const withoutPelagoDataDir = (path: string): string => path.replace(DATA_DIR_PARTS_RE, '')

/** Lies in the new userData and, as a twin, in the new home folder. */
export const PELAGO_HOME_MARK_FILE = 'pelago-home.json'

export type PelagoHomeMark = {
  /** 1 today. A higher number comes from a later version and still means "the new pair". */
  format: number
  /** `moved`: filled by the mover. `fresh`: there was nothing to move. */
  origin: 'moved' | 'fresh'
  /** `switched` until the first start on the new pair has been checked. */
  state: 'switched' | 'confirmed'
  /** When the new pair came into force, ISO 8601. */
  since: string
}

/** Null when the text is not a mark. Further fields are allowed and left alone. */
export function parsePelagoHomeMark(text: string): PelagoHomeMark | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const { format, origin, state, since } = value as Partial<Record<keyof PelagoHomeMark, unknown>>
  if (
    typeof format !== 'number' ||
    !Number.isInteger(format) ||
    format < 1 ||
    (origin !== 'moved' && origin !== 'fresh') ||
    (state !== 'switched' && state !== 'confirmed') ||
    typeof since !== 'string'
  ) {
    return null
  }
  return { format, origin, state, since }
}

/** The two parents the data folders lie in. */
export type PelagoDataParents = {
  /** The user's home. */
  homeDir: string
  /** `%APPDATA%`; null where there is none. */
  appDataDir: string | null
}

export type PelagoDataPlaces = PelagoDataParents & { pair: PelagoDataPair }

const SEPARATOR_SOURCE = String.raw`[\\/]+(?:\.[\\/]+)*`
const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `C:\Users\me` also as `/c/Users/me`, `/mnt/c/Users/me`, `\\?\C:\Users\me` and `file:///C:/Users/me`. */
function parentSources(folder: string): string[] {
  const parts = folder.split(/[\\/]+/).filter(Boolean)
  const body = parts
    .slice(1)
    .map((part) => {
      const encoded = encodeURI(part)
      const raw = escapeRegex(part)
      return encoded === part ? raw : `(?:${raw}|${escapeRegex(encoded)})`
    })
    .map((part) => SEPARATOR_SOURCE + part)
    .join('')
  const drive = /^([a-z]):$/i.exec(parts[0] ?? '')?.[1]
  if (drive) {
    const letter = escapeRegex(drive)
    return [
      String.raw`file:\/{1,3}${letter}(?::|%3a)${body}`,
      String.raw`[\\/]{2}[?.][\\/]${letter}:${body}`,
      String.raw`\/(?:mnt\/|cygdrive\/)?${letter}${body}`,
      `${letter}:${body}`
    ]
  }
  if (parts.length === 0) {
    return []
  }
  const first = escapeRegex(parts[0])
  return [String.raw`file:\/\/\/${first}${body}`, String.raw`[\\/]+${first}${body}`]
}

const HOME_WORDS = [
  '~',
  '%userprofile%',
  '%homedrive%%homepath%',
  '$home',
  '${home}',
  '$env:userprofile',
  '$env:home',
  '${env:userprofile}',
  '$userprofile',
  '${userprofile}'
]
const APP_DATA_WORDS = ['%appdata%', '$env:appdata', '${env:appdata}', '$appdata', '${appdata}']

function rootSources(parents: PelagoDataParents): { home: string; appData: string | null } {
  const home = [...parentSources(parents.homeDir), ...HOME_WORDS.map(escapeRegex)]
  if (!parents.appDataDir) {
    return { home: home.join('|'), appData: null }
  }
  const appData = [...parentSources(parents.appDataDir), ...APP_DATA_WORDS.map(escapeRegex)]
  const fold = (path: string) => path.replace(/[\\/]+/g, '/').toLowerCase()
  if (fold(parents.appDataDir) === `${fold(parents.homeDir)}/appdata/roaming`) {
    const below = `${SEPARATOR_SOURCE}AppData${SEPARATOR_SOURCE}Roaming`
    appData.push(...HOME_WORDS.map((word) => escapeRegex(word) + below))
  }
  return { home: home.join('|'), appData: appData.join('|') }
}

// Below either folder: an employee's own folder of settings, and the one of the company's tool list.
const INNER_SOURCE =
  `(?:(${SEPARATOR_SOURCE}(?:bots${SEPARATOR_SOURCE}[^\\\\/\\r\\n"'<>|]+|mcp-servers)${SEPARATOR_SOURCE})` +
  `(${PELAGO_DATA_DIR_SOURCE})(?![a-z0-9_-]|\\.[a-z0-9]))?`

function buildPattern(parents: PelagoDataParents, whole: boolean): RegExp {
  const { home, appData } = rootSources(parents)
  const roots = [
    `(?:${home})${SEPARATOR_SOURCE}(?:${PELAGO_DATA_DIR_SOURCE})`,
    ...(appData ? [`(?:${appData})${SEPARATOR_SOURCE}(?:orca|pelago)`] : [])
  ].join('|')
  // In a text the path may follow `=`, a quote or `<id>::`, but never continue another word or path.
  const before = whole ? '^' : String.raw`(?<![a-z0-9_.~%$\\/-])`
  const after = whole ? String.raw`(?=[\\/]|$)` : String.raw`(?![a-z0-9_-]|\.[a-z0-9])`
  return new RegExp(`${before}(${roots})${after}${INNER_SOURCE}`, whole ? 'i' : 'gi')
}

const patterns = new Map<string, RegExp>()
function patternFor(parents: PelagoDataParents, whole: boolean): RegExp {
  const key = `${whole}\0${parents.homeDir}\0${parents.appDataDir ?? ''}`
  let pattern = patterns.get(key)
  if (!pattern) {
    pattern = buildPattern(parents, whole)
    patterns.set(key, pattern)
  }
  return pattern
}

const sameName = (left: string, right: string) => left.toLowerCase() === right.toLowerCase()

function repoint(pair: PelagoDataPair) {
  return (_match: string, root: string, middle?: string, inner?: string): string => {
    const at = Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\')) + 1
    const name = root.slice(at)
    const target = (name.startsWith('.') ? PELAGO_HOME_DIR_NAMES : PELAGO_USER_DATA_DIR_NAMES)[pair]
    const moved = root.slice(0, at) + (sameName(name, target) ? name : target)
    if (middle === undefined || inner === undefined) {
      return moved
    }
    return moved + middle + PELAGO_HOME_DIR_NAMES[pair]
  }
}

/** One path below either pair, as the same path below `pair`. Every other path comes back unchanged.
 *  Pure text: the form of the path (slashes, `~`, `%APPDATA%`, `file:///`, `/mnt/c/`) is kept. */
export const pelagoPathInPair = (
  path: string,
  pair: PelagoDataPair,
  parents: PelagoDataParents
): string => path.replace(patternFor(parents, true), repoint(pair))

/** The same for every such path inside a longer text, for example a command or a note. */
export const pelagoPathsInTextToPair = (
  text: string,
  pair: PelagoDataPair,
  parents: PelagoDataParents
): string => text.replace(patternFor(parents, false), repoint(pair))

/** A path below the old pair, as it is named today. Changes nothing while the old pair is in force. */
export const currentPelagoPath = (path: string, places: PelagoDataPlaces): string =>
  places.pair === 'old' ? path : pelagoPathInPair(path, 'new', places)

/** The old paths a text names, each with its present name; empty while the old pair is in force. */
export function oldPelagoPathsInText(
  text: string,
  places: PelagoDataPlaces
): { old: string; current: string }[] {
  const found = new Map<string, string>()
  if (places.pair === 'new') {
    for (const [old] of text.matchAll(patternFor(places, false))) {
      const current = pelagoPathInPair(old, 'new', places)
      if (current !== old) {
        found.set(old, current)
      }
    }
  }
  return [...found].map(([old, current]) => ({ old, current }))
}

/** The same for all paths inside a text. */
export const currentPelagoPathsInText = (text: string, places: PelagoDataPlaces): string =>
  places.pair === 'old' ? text : pelagoPathsInTextToPair(text, 'new', places)
