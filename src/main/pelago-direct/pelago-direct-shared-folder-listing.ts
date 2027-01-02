// Reads folders for the check of the shared files. It never throws and never reads without end: a folder that cannot be
// read, or a tree that is too big, is null, and whoever asks has to say so.
import { type Dirent, lstatSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

export const MAX_SHARED_FILES = 200
/** What a command changes or takes away is saved before it runs, up to this much. */
export const MAX_SAVED = 1000
export const MAX_SAVED_BYTES = 128 * 1024 * 1024
/** Empty folders hold no files, yet each of them takes time. */
const MAX_FOLDERS = 400

export function kindOf(path: string): 'file' | 'folder' | 'none' {
  try {
    return lstatSync(windowsFsPath(path)).isDirectory() ? 'folder' : 'file'
  } catch {
    return 'none'
  }
}

function entriesOf(folder: string): Dirent[] | null {
  try {
    return readdirSync(windowsFsPath(folder), { withFileTypes: true })
  } catch {
    return null
  }
}

/** Every file in a folder, by its place below it. */
export function filesBelow(folder: string): string[] | null {
  const found: string[] = []
  const open = ['']
  for (let visited = 0; visited < open.length; visited += 1) {
    const below = open[visited]!
    const entries = visited < MAX_FOLDERS ? entriesOf(join(folder, below)) : null
    if (entries === null) {
      return null
    }
    for (const entry of entries) {
      const place = join(below, entry.name)
      ;(entry.isDirectory() ? open : found).push(place)
    }
    if (found.length > MAX_SHARED_FILES) {
      return null
    }
  }
  return found
}

export const isFolderInUse = (folder: string): boolean =>
  kindOf(folder) === 'folder' && entriesOf(folder)?.length !== 0

export const hasWildcard = (path: string): boolean => /[*?]/.test(basename(path))

/** The files a name with `*` or `?` in its last part stands for. */
export function namesLike(path: string): string[] | null {
  const folder = dirname(path)
  const entries = entriesOf(folder)
  const pattern = new RegExp(
    `^${basename(path)
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
    'i'
  )
  return (
    entries?.filter(({ name }) => pattern.test(name)).map(({ name }) => join(folder, name)) ?? null
  )
}
