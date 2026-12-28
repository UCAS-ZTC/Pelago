// Whether a shell command names a protected place: a secret file, Pelago's own files or another employee's
// folder, also when it gets there by `cd` and relative paths.
import { posix } from 'node:path'
import type { ShellCommand } from './pelago-direct-command-words'
import {
  type DirectReadScope,
  hasShortNameSegment,
  isEmployeeHome,
  isProtectedDirectRead,
  sharedReadFolders
} from './pelago-direct-plain-read'

const CHANGE_FOLDER = new Set(['cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location'])
const GO_BACK = new Set(['popd', 'pop-location'])
/** `~/x`, `$HOME`, `$dir/x`, `%USERPROFILE%\x`: where they point is known only when the command runs. */
const UNKNOWN_PLACE_RE = /^~(?:$|\/)|\$[a-z_][\w:]*\/|%\w+%(?:$|\/)|\$(?:home|env:(?:userprofile|(?:local)?appdata))$/i
const CURRENT_FOLDER_RE = /(?:\$pwd|%cd%)(?=$|\/)/gi
/** What separates names inside one argument, such as `--out=x` or `file=@x`. */
const NAME_SEPARATORS = /[\s"'`=,;@()<>]+/
const MAX_FOLDERS = 16

function toPosix(path: string): string {
  return path.trim().replaceAll('\\', '/')
}

function trimmedFolder(path: string): string {
  return posix.normalize(toPosix(path)).replace(/\/+$/, '')
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:/i.test(path)
}

/** Folder names with a space or `~1` would fall apart into names of their own: `C:/Users/Li Na/...`. */
function solidFolders(scope: DirectReadScope): { scope: DirectReadScope; solid: (text: string) => string } {
  const odd = /[\s"'`=,;@()<>~]+/g
  const folders = [
    scope.launchDirectory ?? '',
    ...(scope.readonlyAllowedDirs ?? []),
    ...(scope.writableAllowedDirs ?? [])
  ]
    .map(trimmedFolder)
    .filter((folder) => isAbsolutePath(folder) && folder.search(odd) !== -1)
    .map((folder) => ({
      pattern: new RegExp(
        `${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('/', '[\\\\/]')}(?=$|[\\\\/"'\`\\s;,)])`,
        'gi'
      ),
      name: folder.replace(odd, '_')
    }))
  const solid = (text: string): string =>
    folders.reduce((result, { pattern, name }) => result.replace(pattern, () => name), text)
  return {
    solid,
    scope: {
      ...scope,
      launchDirectory: scope.launchDirectory && solid(scope.launchDirectory),
      readonlyAllowedDirs: scope.readonlyAllowedDirs?.map(solid),
      writableAllowedDirs: scope.writableAllowedDirs?.map(solid)
    }
  }
}

export function reachesProtectedPlace(
  commands: readonly ShellCommand[],
  givenScope: DirectReadScope,
  cwd?: string
): boolean {
  const { scope, solid } = solidFolders(givenScope)
  const inEmployeeHome = isEmployeeHome(scope.launchDirectory)
  const home = scope.launchDirectory ? trimmedFolder(scope.launchDirectory) : ''
  const ownFolders = [home, ...sharedReadFolders(scope)].map((folder) => folder.toLowerCase())

  const isUnknown = (place: string): boolean => UNKNOWN_PLACE_RE.test(place)
  const isProtected = (path: string): boolean => {
    const place = trimmedFolder(path)
    if (place === '' || ownFolders.includes(place.toLowerCase())) {
      return false
    }
    const inHome = home !== '' && place.toLowerCase().startsWith(`${home.toLowerCase()}/`)
    return isProtectedDirectRead(inHome ? place.slice(home.length + 1) : place, scope)
  }
  const isProtectedFolder = (folder: string): boolean =>
    hasShortNameSegment(folder) ||
    (isUnknown(folder) ? inEmployeeHome : isProtected(folder))
  const namesProtectedPlace = (name: string, folders: readonly string[]): boolean => {
    const path = toPosix(name).replace(CURRENT_FOLDER_RE, '.')
    return (
      isProtected(path) ||
      isProtected(path.replace(/[*?]+/g, '')) ||
      (inEmployeeHome && isUnknown(path)) ||
      (!isAbsolutePath(path) &&
        path.split('/').includes('..') &&
        folders.some((folder) => isAbsolutePath(folder) && isProtected(posix.join(folder, path))))
    )
  }

  const start = solid(toPosix(cwd ?? ''))
  let folders = [isAbsolutePath(start) ? start : posix.join(home, start)]
  const seen = new Set(folders)
  for (const { before, program, args } of commands) {
    // Only `&&` makes sure that the folder before it was really entered, and `)` leaves it again.
    if (!before.endsWith('&&') || /[)}]/.test(before)) {
      folders = [...seen]
    }
    // PowerShell and cmd also accept `cd..`.
    const attached = /^(?:cd|chdir)(\.\..*)$/.exec(program)?.[1]
    const given = attached ?? args.find((arg) => !/^(?:-\w+|\/d)$/i.test(arg)) ?? '~'
    if (GO_BACK.has(program) || (CHANGE_FOLDER.has(program) && given === '-')) {
      folders = [...seen]
    } else if (attached || CHANGE_FOLDER.has(program)) {
      // Entering a folder is harmless; what runs there is judged below.
      const target = solid(toPosix(given)).replace(CURRENT_FOLDER_RE, '.')
      folders = folders.map((folder) => {
        if (isAbsolutePath(target) || /^[~$%]/.test(target)) {
          return target
        }
        return isAbsolutePath(folder) ? posix.join(folder, target) : `${folder}/${target}`
      })
      folders.forEach((folder) => seen.add(folder))
    } else {
      const names = [program, ...args]
        .flatMap((arg) => solid(arg).split(NAME_SEPARATORS))
        .filter((name) => name !== '')
      // `dev~1` is a git revision.
      const isRevision = (name: string): boolean =>
        program === 'git' && !args.includes('--no-index') && !name.includes('\\')
      if (
        folders.length > MAX_FOLDERS ||
        folders.some(isProtectedFolder) ||
        names.some((name) => !isRevision(name) && hasShortNameSegment(toPosix(name))) ||
        names.some((name) => namesProtectedPlace(name, folders))
      ) {
        return true
      }
    }
  }
  return false
}
