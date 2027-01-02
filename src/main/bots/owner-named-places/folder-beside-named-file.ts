// A look at the folder around a file the owner named. The file itself is open; the folder is not, and is seldom needed.
//
// Asked about at once, it held up a whole order: the chief had read the draft already and listed its folder out of
// habit, while the owner was away. So the employee is told first, and the owner is asked when they look again.
import { basename, dirname } from 'node:path'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { normalizeComparablePath } from './owner-named-path-policy'

const told = new BoundedMap<string, true>({ maxEntries: 1_000 })

export function resetToldOfFoldersForTests(): void {
  told.clear()
}

/** What to tell the employee instead of asking the owner; null when the owner is the one to ask. */
export function handBackFolderOnce(
  sessionId: string | undefined,
  folder: string,
  openFiles: readonly string[],
  platform = process.platform
): string | null {
  const here = normalizeComparablePath(folder, platform)
  const inIt = openFiles.filter((file) => normalizeComparablePath(dirname(file), platform) === here)
  const key = `${sessionId}\0${here}`
  if (!sessionId || inIt.length === 0 || told.has(key)) {
    return null
  }
  told.set(key, true)
  const names = [...new Set(inIt.map((file) => basename(file)))].slice(0, 3).join(', ')
  return `Nothing is missing: ${names} is open to you and can be read by its path. The folder around it was not opened to you, and your owner was not asked. Go on without it. Only if the work cannot be done without it, look again; then they are asked.`
}
