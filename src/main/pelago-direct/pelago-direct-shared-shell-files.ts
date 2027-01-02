// Which files in the company's shared folders a shell command puts there, replaces or takes away: `cp a.txt S/`,
// `Move-Item S/a.txt S/old/`, `rm S/a.txt`, `echo x > S/a.txt`. Read from the disk as it is before the command runs.
import { basename, dirname, join, resolve } from 'node:path'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import { isNameList } from './pelago-direct-boundary-delete'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import { type OwnFolderLoss, OwnLosses } from './pelago-direct-own-folder-delete'
import { ownFilesReplacedBy } from './pelago-direct-own-folder-work'
import { isPlainOwnHomeFile } from './pelago-direct-own-delete-parse'
import { type DirectReadScope, isEmployeeHome } from './pelago-direct-plain-read'
import {
  filesBelow,
  hasWildcard,
  isFolderInUse,
  kindOf,
  namesLike
} from './pelago-direct-shared-folder-listing'
import { outputsOf } from './pelago-direct-shared-shell-outputs'

export type SharedShellFiles = {
  /** Files that will stand in a shared folder afterwards. */
  puts: string[]
  /** Files that will be gone from a shared folder afterwards. */
  takes: string[]
  /** Files there that are changed in place or added to, as an editing tool does. */
  edits: string[]
  /** The employee's own working files that it deletes in its own folder, or puts back to an earlier state. */
  ownDeletes: string[]
  /** Folders of its own that it deletes, and names that are gone already, with every file in them. */
  ownFolders: OwnFolderLoss[]
  /** Something of its own goes that cannot be saved, or that is more than ordinary work. */
  losesOwn: boolean
  /** A folder with too many files or one that cannot be read, or a name that is known only while it runs. */
  hasUnknown: boolean
}

const COPIES = new Set(['cp', 'copy', 'copy-item', 'cpi', 'xcopy', 'robocopy', 'install'])
export const MOVES = new Set(['mv', 'move', 'move-item', 'mi'])
export const RENAMES = new Set(['ren', 'rename-item', 'rni'])
export const DELETES = new Set(['rm', 'del', 'erase', 'unlink', 'remove-item', 'ri', 'rmdir', 'rd'])
/** These put the content of a folder straight into the target, never the folder itself; so does `cp -r x/.`. */
const COPIES_CONTENT = new Set(['xcopy', 'robocopy'])
export const ENTERS = new Set(['cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location'])
const TARGET_FLAG_RE = /^(?:-des[a-z]*|-newn[a-z]*|-t|--target-directory)$/i
const PATH_FLAG_RE = /^-(?:path|literalpath|filepath)$/i
const VALUE_FLAG_RE = /^-(?:filter|include|exclude|erroraction|ea|encoding|value|width)$/i

type Named = { from: string[]; to: string | null }

/** `'a','b'` reaches here as `a,b` or as `a,` and `b`. */
const splitList = (word: string, isDelete: boolean): string[] =>
  (isDelete ? isNameList(word) : word.includes(',') && (word.endsWith(',') || /[\\/]/.test(word)))
    ? word.split(',').filter(Boolean)
    : [word]

export function namedPaths({ program, args }: ShellCommand): Named {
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
      from.push(...splitList(arg, DELETES.has(program)))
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
  const ownFolders = new Map<string, OwnFolderLoss>()
  let losesOwn = false
  let hasUnknown = false
  const isInside = isPathWithinFolderCaseAware
  const isShared = (path: string): boolean =>
    !isInside(path, home) && folders.some((folder) => isInside(path, folder))
  /** Whether the names in this folder can be files of the employee's own or lead to a shared one. */
  const isNear = (folder: string): boolean =>
    isInside(folder, home) || folders.some((one) => isInside(folder, one) || isInside(one, folder))

  for (const { commands } of commandReadings(command)) {
    let folder = resolve(home, cwd ?? '.')
    const losses = new OwnLosses(scope)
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
        } else if (place) {
          losses.writes(place)
        }
      }
      const outputs = outputsOf(part)
      const sharedOf = (words: readonly string[]): string[] =>
        words.flatMap((word) => placeOf(word) ?? []).filter(isShared)
      sharedOf(outputs.writes).forEach((place) => puts.add(place))
      sharedOf(outputs.edits).forEach((place) => edits.add(place))
      const { unpacksInto } = outputs
      hasUnknown ||= sharedOf(unpacksInto === null ? [] : [unpacksInto]).some(isFolderInUse)
      ownFilesReplacedBy(part, folder, scope).forEach((file) => ownDeletes.add(file))
      const isMove = MOVES.has(program) || RENAMES.has(program)
      const { from, to } = namedPaths(part)
      if (!COPIES.has(program) && !isMove && !DELETES.has(program)) {
        continue
      }
      const target = to === null ? null : placeOf(to)
      const targetIsFolder =
        target !== null && (kindOf(target) === 'folder' || /[\\/]$/.test(to!))
      const takesAway = isMove || DELETES.has(program)
      // A file whose own name has a comma in it is not the files that the name was taken for.
      losesOwn ||=
        DELETES.has(program) &&
        part.args.some((word) => isNameList(word) && !word.endsWith(',') && kindOf(placeOf(word) ?? '') !== 'none')
      for (const word of from) {
        const place = placeOf(word)
        if (place === null) {
          hasUnknown ||= target !== null && isShared(target)
          if (isMove) {
            losses.movesUnknown()
          }
          continue
        }
        const goesToShared = target !== null && isShared(target)
        // Nothing else is read: `rm -rf /` is no reason to walk through the whole disk.
        const matters = goesToShared || RENAMES.has(program) || (takesAway && isNear(dirname(place)))
        const sources = !hasWildcard(place) ? [place] : matters ? namesLike(place) : []
        hasUnknown ||= sources === null
        for (const source of sources ?? []) {
          const kind = kindOf(source)
          const isFolder = kind === 'folder'
          const isTaken = takesAway && isShared(source)
          const base = RENAMES.has(program) ? join(dirname(source), basename(to ?? '')) : target
          const isPut = base !== null && !DELETES.has(program) && isShared(base)
          if (DELETES.has(program)) {
            losses.deletes(source)
            if (kind === 'file' && isPlainOwnHomeFile(source, scope)) {
              ownDeletes.add(source)
            }
          } else if (base !== null) {
            losses.puts(source, targetIsFolder && !RENAMES.has(program) ? join(base, basename(source)) : base, isMove)
          } else if (isMove) {
            losses.movesUnknown()
          }
          if (!isTaken && !isPut) {
            continue
          }
          const files = isFolder ? filesBelow(source) : ['']
          if (isTaken) {
            hasUnknown ||= files === null
            files?.forEach((file) => takes.add(join(source, file)))
          }
          if (isPut) {
            const into =
              targetIsFolder &&
              !RENAMES.has(program) &&
              !(isFolder && (COPIES_CONTENT.has(program) || /(?:^|[\\/])\.$/.test(word)))
            const put = into ? join(base, basename(source)) : base
            // Nothing can be in the way in a folder that is not there yet.
            hasUnknown ||= files === null && kindOf(put) !== 'none'
            ;(files ?? ['']).forEach((file) => puts.add(join(put, file)))
          }
        }
      }
    }
    const own = losses.result(commands)
    own.folders.forEach((loss) => ownFolders.set(loss.path, loss))
    own.replaced.forEach((file) => ownDeletes.add(file))
    losesOwn ||= own.isLasting
  }
  const ownFolderList = [...ownFolders.values()]
  ownFolderList.forEach(({ files }) => files.forEach((file) => ownDeletes.add(file)))
  const changedInPlace = [...edits].filter((place) => kindOf(place) === 'file' && !puts.has(place))
  return puts.size + takes.size + ownDeletes.size + ownFolders.size + changedInPlace.length > 0 || losesOwn || hasUnknown
    ? {
        puts: [...puts],
        takes: [...takes],
        edits: changedInPlace,
        ownDeletes: [...ownDeletes],
        ownFolders: ownFolderList,
        losesOwn,
        hasUnknown
      }
    : null
}
