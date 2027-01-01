// Whether a file that a report names is on this computer, and whether it was touched since the task began. Names only:
// nothing is opened or read. Whatever could not be looked at fully counts as unknown, never as missing.
import type { Stats } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, sep } from 'node:path'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

/** new: there and touched since; old: there, not touched since; missing: looked everywhere, not there. */
export type FileState = 'new' | 'old' | 'missing' | 'unknown'

const MAX_ENTRIES = 30_000
const MAX_DEPTH = 8
/** Below a folder that the work named. */
const MAX_NAMED_DEPTH = 3
/** Nobody's work lies there. */
const SYSTEM_FOLDER = /^[A-Za-z]:\/(?:Windows|Program|ProgramData)(?:\/|$)|^\/(?:usr|bin|etc|dev|proc)(?:\/|$)/i
const SKIPPED = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', '$recycle.bin'])
/** The clock of a file system is coarser than the one of the record. */
const TOLERANCE_MS = 2_000

/** Models put spaces between Chinese and Latin letters, in names too. */
const keyOf = (name: string): string => name.normalize('NFC').toLowerCase().replace(/\s+/g, '')

const lastPart = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

/** `a.txt` is not `data.txt`, but the end of `report-a.txt` or of a name that stands in running text. */
function sameName(onDisk: string, named: string): boolean {
  if (onDisk === named) {
    return true
  }
  const [long, short] = onDisk.length > named.length ? [onDisk, named] : [named, onDisk]
  return short.lastIndexOf('.') > 0 && long.endsWith(short) && !/[a-z0-9]/.test(long.at(-short.length - 1)!)
}

const isThisMachines = (path: string): boolean =>
  process.platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(path) : isAbsolute(path)

const isSomewhereElse = (path: string): boolean => !isThisMachines(path) && (/^(?:[A-Za-z]:)?[\\/]/.test(path) || /^\w+:/.test(path))

const touchedSince = (info: Stats, since: number): boolean =>
  // A copy keeps the time of its source, a renamed file both: then only the time of the change tells.
  Math.max(info.mtimeMs, info.ctimeMs, info.birthtimeMs) >= since - TOLERANCE_MS

async function stateAt(path: string, since: number): Promise<FileState> {
  try {
    const info = await lstat(windowsFsPath(path))
    return touchedSince(info, since) ? 'new' : 'old'
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unknown'
  }
}

type Listing = { files: Map<string, string[]>; isWhole: boolean }

async function listFolders(homes: readonly string[], named: readonly string[]): Promise<Listing> {
  const listing: Listing = { files: new Map(), isWhole: true }
  const seen = new Set<string>()
  let entries = 0
  const walk = async (folder: string, depth: number, isHome: boolean): Promise<void> => {
    const key = windowsFsPath(folder).replace(/\\/g, '/').toLowerCase()
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    if (entries > MAX_ENTRIES || depth > (isHome ? MAX_DEPTH : MAX_NAMED_DEPTH)) {
      listing.isWhole = false
      return
    }
    let found
    try {
      found = await readdir(windowsFsPath(folder), { withFileTypes: true })
    } catch (error) {
      // A home that is not there yet holds nothing. Another folder may only have been read wrongly from a command.
      const code = error instanceof Error && 'code' in error ? error.code : null
      listing.isWhole &&= isHome && (code === 'ENOENT' || code === 'ENOTDIR')
      return
    }
    entries += found.length
    for (const entry of found) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name.toLowerCase())) {
          await walk(path, depth + 1, isHome)
        }
      } else {
        const name = keyOf(entry.name)
        listing.files.set(name, [...(listing.files.get(name) ?? []), path])
      }
    }
  }
  for (const home of homes) {
    await walk(home, 0, true)
  }
  for (const folder of named) {
    await walk(folder, 0, false)
  }
  return listing
}

/** Written by Pelago itself or by the employee for itself: no finished work. */
const OWN_NOTES = /^(?:memory|soul|agents|claude|gemini)\.md$|^bot\.json$/i
const OWN_FOLDERS = /[\\/](?:memory|skills|received|delegations|\.[^\\/]+)[\\/]/i
const FINISHED_WORK = /\.(?:docx?|xls[xm]?|pptx?|pdf|csv|tsv|txt|md|rtf|html?|png|jpe?g|svg|zip|json)$/i

/** Whether any file that could be the result was made or touched since; also when that cannot be seen for certain. */
export async function mayHoldNewFile(homes: readonly string[], since: number): Promise<boolean> {
  const { files, isWhole } = await listFolders(homes, [])
  if (!isWhole || homes.length === 0) {
    return true
  }
  // The homes themselves lie in a folder that begins with a dot.
  const insideHome = (path: string): string => {
    const home = homes.find((folder) => path.startsWith(join(folder, sep)))
    return home ? path.slice(home.length) : path
  }
  for (const [name, paths] of files) {
    if (!FINISHED_WORK.test(name) || OWN_NOTES.test(name)) {
      continue
    }
    for (const path of paths.filter((entry) => !OWN_FOLDERS.test(insideHome(entry)))) {
      const state = await stateAt(path, since)
      if (state === 'new' || state === 'unknown') {
        return true
      }
    }
  }
  return false
}

export async function lookForFiles(
  named: readonly { name: string; wide?: string }[],
  places: {
    /** Where the employee works and hands over: looked through to the bottom. */
    homes: readonly string[]
    /** Other folders the work named. */
    folders: readonly string[]
    /** Files may also lie where this computer cannot look. */
    elsewhere: boolean
  },
  since: number
): Promise<Map<string, FileState>> {
  const states = new Map<string, FileState>()
  const others = places.folders.filter((folder) => isThisMachines(folder) && !SYSTEM_FOLDER.test(folder))
  let listing: Promise<Listing> | null = null
  const listed = (): Promise<Listing> =>
    (listing ??= listFolders(places.homes, others))

  for (const { name: raw, wide } of named) {
    const name = raw.startsWith('~') ? join(homedir(), raw.slice(1)) : raw.replace(/^file:\/\/\/?/i, '')
    if (isSomewhereElse(name)) {
      states.set(raw, 'unknown')
      continue
    }
    const exact = isThisMachines(name)
      ? [await stateAt(name, since)]
      : await Promise.all([...places.homes, ...others].map((folder) => stateAt(join(folder, name), since)))
    const direct = (['new', 'old'] as const).find((state) => exact.includes(state))
    if (direct === 'new' || (direct && isThisMachines(name))) {
      states.set(raw, direct)
      continue
    }
    const { files, isWhole } = await listed()
    const wanted = keyOf(lastPart(name))
    const run = wide ? keyOf(wide) : ''
    const paths = [...files].flatMap(([known, where]) =>
      sameName(known, wanted) || (known.length > wanted.length && run.endsWith(known)) ? where : []
    )
    const found = await Promise.all(paths.slice(0, 40).map((path) => stateAt(path, since)))
    states.set(
      raw,
      found.includes('new')
        ? 'new'
        : found.includes('old') || direct
          ? 'old'
          : isWhole && !places.elsewhere && !exact.includes('unknown')
            ? 'missing'
            : 'unknown'
    )
  }
  return states
}
