// Which files in the company's shared folders a shell command puts there, replaces or takes away: `cp a.txt S/`,
// `Move-Item S/a.txt S/old/`, `rm S/a.txt`, `echo x > S/a.txt`. Read from the disk as it is before the command runs.
import { lstatSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import { isPlainOwnHomeFile } from './pelago-direct-own-delete-parse'
import { type DirectReadScope, isEmployeeHome } from './pelago-direct-plain-read'
import { outputsOf } from './pelago-direct-shared-shell-outputs'

export type SharedShellFiles = {
  /** Files that will stand in a shared folder afterwards. */
  puts: string[]
  /** Files that will be gone from a shared folder afterwards. */
  takes: string[]
  /** Files there that are changed in place or added to, as an editing tool does. */
  edits: string[]
  /** The employee's own working files that it deletes in its own folder. */
  ownDeletes: string[]
  /** A folder with too many files, or a name that is known only while it runs. */
  hasUnknown: boolean
}

const COPIES = new Set(['cp', 'copy', 'copy-item', 'cpi', 'xcopy', 'robocopy', 'install'])
const MOVES = new Set(['mv', 'move', 'move-item', 'mi'])
const RENAMES = new Set(['ren', 'rename-item', 'rni'])
const DELETES = new Set(['rm', 'del', 'erase', 'unlink', 'remove-item', 'ri', 'rmdir', 'rd'])
/** These put the content of a folder straight into the target, never the folder itself. */
const COPIES_CONTENT = new Set(['xcopy', 'robocopy'])
const ENTERS = new Set(['cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location'])
const TARGET_FLAG_RE = /^(?:-des[a-z]*|-newn[a-z]*|-t|--target-directory)$/i
const PATH_FLAG_RE = /^-(?:path|literalpath|filepath)$/i
const VALUE_FLAG_RE = /^-(?:filter|include|exclude|erroraction|ea|encoding|value|width)$/i
const MAX_FILES = 200

type Named = { from: string[]; to: string | null }

/** `'a','b'` reaches here as `a,b` or as `a,` and `b`. */
const splitList = (word: string): string[] =>
  word.includes(',') && (word.endsWith(',') || /[\\/]/.test(word))
    ? word.split(',').filter(Boolean)
    : [word]

function namedPaths({ program, args }: ShellCommand): Named {
  const isWindows = /^(?:copy|move|ren|del|erase|rd|rmdir|xcopy|robocopy)$/.test(program)
  const from: string[] = []
  let to: string | null = null
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!
    if (TARGET_FLAG_RE.test(arg)) {
      to = args[(i += 1)] ?? null
    } else if (arg.startsWith('--target-directory=')) {
      to = arg.slice('--target-directory='.length)
    } else if (VALUE_FLAG_RE.test(arg) || (program === 'install' && /^-[mog]$/.test(arg))) {
      i += 1
    } else if (
      !PATH_FLAG_RE.test(arg) &&
      !arg.startsWith('-') &&
      !(isWindows && /^\/[a-z+:\d-]+$/i.test(arg))
    ) {
      from.push(...splitList(arg))
    }
  }
  const takesTarget = COPIES.has(program) || MOVES.has(program) || RENAMES.has(program)
  // Of robocopy's names the second is the target, and those behind it only narrow it down.
  return {
    from:
      program === 'robocopy'
        ? from.slice(0, 1)
        : takesTarget && to === null
          ? from.slice(0, -1)
          : from,
    to: to ?? (takesTarget ? (from[program === 'robocopy' ? 1 : from.length - 1] ?? null) : null)
  }
}

function kindOf(path: string): 'file' | 'folder' | 'none' {
  try {
    return lstatSync(windowsFsPath(path)).isDirectory() ? 'folder' : 'file'
  } catch {
    return 'none'
  }
}

/** `> x` puts a new file in its place; `>> x` and `< x` do not. A name that was filled in counts when any `>` does. */
function replaces(command: string, target: string): boolean {
  const before = command.split(target).slice(0, -1)
  return (
    before.some((text) => /(?:^|[^>])>\s*["']?$/.test(text)) ||
    (before.length > 0 ? /(?:^|[^>])>\s*["']?[^\s"'>&]*[$%]/ : /(?:^|[^>])>(?![>&])/).test(command)
  )
}

export function sharedShellFiles(
  written: string,
  cwd: string | undefined,
  scope: DirectReadScope
): SharedShellFiles | null {
  // `>|` is `>` for a file that is already there.
  const command = written.trim().replaceAll('>|', '>')
  const home = scope.launchDirectory ?? ''
  const folders = scope.writableAllowedDirs ?? []
  if (!isEmployeeHome(home) || folders.length === 0) {
    return null
  }
  const puts = new Set<string>()
  const takes = new Set<string>()
  const edits = new Set<string>()
  const ownDeletes = new Set<string>()
  let hasUnknown = false
  const isShared = (path: string): boolean =>
    !isPathWithinFolderCaseAware(path, home) &&
    folders.some((folder) => isPathWithinFolderCaseAware(path, folder))

  /** Every file in a folder, by its place below it. */
  const filesBelow = (folder: string, below = ''): string[] => {
    const found: string[] = []
    for (const entry of readdirSync(windowsFsPath(join(folder, below)), { withFileTypes: true })) {
      const place = join(below, entry.name)
      found.push(...(entry.isDirectory() ? filesBelow(folder, place) : [place]))
      if (found.length > MAX_FILES) {
        break
      }
    }
    return found
  }
  const expanded = (path: string): string[] => {
    const name = basename(path)
    if (!/[*?]/.test(name) || kindOf(dirname(path)) !== 'folder') {
      return [path]
    }
    const pattern = new RegExp(
      `^${name
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.')}$`,
      'i'
    )
    return readdirSync(windowsFsPath(dirname(path)))
      .filter((entry) => pattern.test(entry))
      .map((entry) => join(dirname(path), entry))
  }

  for (const { commands } of commandReadings(command)) {
    let folder = resolve(home, cwd ?? '.')
    const placeOf = (word: string): string | null =>
      /[$%\x60]|^~/.test(word) ? null : resolve(folder, word)
    for (const part of commands) {
      const { program, args, targets } = part
      if (ENTERS.has(program)) {
        folder = placeOf(args.find((arg) => !/^(?:-\w+|\/d)$/i.test(arg)) ?? '.') ?? folder
        continue
      }
      for (const target of targets) {
        const place = placeOf(target)
        if (place && isShared(place)) {
          ;(replaces(command, target) ? puts : edits).add(place)
        }
      }
      const outputs = outputsOf(part)
      const sharedOf = (words: readonly string[]): string[] =>
        words.flatMap((word) => placeOf(word) ?? []).filter(isShared)
      sharedOf(outputs.writes).forEach((place) => puts.add(place))
      sharedOf(outputs.edits).forEach((place) => edits.add(place))
      hasUnknown ||= sharedOf(outputs.unpacksInto === null ? [] : [outputs.unpacksInto]).some(
        (place) => kindOf(place) === 'folder' && readdirSync(windowsFsPath(place)).length > 0
      )
      const isMove = MOVES.has(program) || RENAMES.has(program)
      const { from, to } = namedPaths(part)
      if (!COPIES.has(program) && !isMove && !DELETES.has(program)) {
        continue
      }
      const target = to === null ? null : placeOf(to)
      const targetIsFolder = target !== null && (kindOf(target) === 'folder' || /[\\/]$/.test(to!))
      for (const word of from) {
        const place = placeOf(word)
        if (place === null) {
          hasUnknown ||= target !== null && isShared(target)
          continue
        }
        for (const source of expanded(place)) {
          const isFolder = kindOf(source) === 'folder'
          const files = isFolder ? filesBelow(source) : ['']
          const isTooMany = files.length > MAX_FILES
          if (
            DELETES.has(program) &&
            kindOf(source) === 'file' &&
            isPlainOwnHomeFile(source, scope)
          ) {
            ownDeletes.add(source)
          }
          if ((isMove || DELETES.has(program)) && isShared(source)) {
            hasUnknown ||= isTooMany
            files.forEach((file) => takes.add(join(source, file)))
          }
          const base = RENAMES.has(program) ? join(dirname(source), basename(to ?? '')) : target
          if (base !== null && !DELETES.has(program) && isShared(base)) {
            const into =
              targetIsFolder && !RENAMES.has(program) && !(isFolder && COPIES_CONTENT.has(program))
            const place = into ? join(base, basename(source)) : base
            // Nothing can be in the way in a folder that is not there yet.
            hasUnknown ||= isTooMany && kindOf(place) !== 'none'
            files.slice(0, MAX_FILES).forEach((file) => puts.add(join(place, file)))
          }
        }
      }
    }
  }
  const changedInPlace = [...edits].filter((place) => kindOf(place) === 'file' && !puts.has(place))
  return puts.size + takes.size + ownDeletes.size + changedInPlace.length > 0 || hasUnknown
    ? {
        puts: [...puts],
        takes: [...takes],
        edits: changedInPlace,
        ownDeletes: [...ownDeletes],
        hasUnknown
      }
    : null
}
