// A command that gives files of a shared folder another, free name in the same folder takes nothing away. It is read
// here only when it does nothing else than that, besides deleting other files and looking around; whatever else could
// be in the way leaves it what it was, a file that is taken from the folder.
import { dirname, join, resolve } from 'node:path'
import { isPathWithinFolderCaseAware as isInside } from '../bots/pelago-registered-project-filter'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { hasWildcard, kindOf } from './pelago-direct-shared-folder-listing'
import { DELETES, ENTERS, MOVES, namedPaths, RENAMES } from './pelago-direct-shared-shell-files'

export type SharedRename = { from: string; to: string }
type Read = { renames: SharedRename[]; deletes: string[] }
const NOTHING: Read = { renames: [], deletes: [] }

const LOOKS = new Set(
  'ls dir gci get-childitem pwd get-location gl test-path echo printf write-output write-host true'.split(' ')
)
const NOWHERE_RE = /^(?:\/dev\/null|\$null|nul)$/i

/** Null when it does anything else, `NOTHING` when a name does not fit. */
function readOne(commands: readonly ShellCommand[], home: string, cwd: string | undefined): Read | null {
  let folder = resolve(home, cwd ?? '.')
  const renames: SharedRename[] = []
  const deletes: string[] = []
  const placeOf = (word: string): string | null =>
    /[$%\x60]|^~/.test(word) || hasWildcard(word) ? null : resolve(folder, word)
  for (const command of commands) {
    const { program, args, targets, code } = command
    if (code.length > 0 || !targets.every((target) => NOWHERE_RE.test(target))) {
      return null
    }
    if (ENTERS.has(program)) {
      const next = placeOf(args.find((arg) => !/^(?:-\w+|\/d)$/i.test(arg)) ?? '.')
      if (next === null) {
        return null
      }
      folder = next
      continue
    }
    if (LOOKS.has(program)) {
      continue
    }
    const isRename = RENAMES.has(program)
    if (!isRename && !MOVES.has(program) && !DELETES.has(program)) {
      return null
    }
    const { from, to } = namedPaths(command)
    const places = from.map(placeOf)
    if (places.length === 0 || places.includes(null)) {
      return null
    }
    if (DELETES.has(program)) {
      deletes.push(...places.flatMap((place) => place ?? []))
      continue
    }
    const [source] = places
    const target =
      to === null || !source || (isRename && /[\\/]/.test(to))
        ? null
        : isRename
          ? join(dirname(source), to)
          : placeOf(to)
    if (
      places.length !== 1 ||
      !source ||
      !target ||
      /[\\/]$/.test(to!) ||
      dirname(target) !== dirname(source) ||
      kindOf(source) !== 'file' ||
      kindOf(target) !== 'none'
    ) {
      return NOTHING
    }
    renames.push({ from: source, to: target })
  }
  const names = renames.flatMap(({ from, to }) => [from, to])
  const isClear = names.every(
    (name, at) =>
      !deletes.some((place) => isInside(name, place)) &&
      !names.some((other, index) => index !== at && other.toLowerCase() === name.toLowerCase())
  )
  return isClear ? { renames, deletes } : NOTHING
}

/** Null when the command does anything else, or when nothing in it is such a rename. */
export function sharedRenames(command: string, cwd: string | undefined, scope: DirectReadScope): Read | null {
  const home = scope.launchDirectory ?? ''
  const folders = scope.writableAllowedDirs ?? []
  const isShared = (path: string): boolean =>
    !isInside(path, home) && folders.some((folder) => isInside(path, folder))
  // `D:\a` is another name for a shell that takes the backslash for a sign of its own; there nothing is found.
  const found = commandReadings(command.trim()).map(({ commands }) => readOne(commands, home, cwd))
  return found.includes(null)
    ? null
    : (found.find((read) => read?.renames.some(({ from }) => isShared(from))) ?? null)
}
