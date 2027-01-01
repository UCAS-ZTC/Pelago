// Whether a shell command names a protected place: a secret file, Pelago's own files or another employee's
// folder, also when it gets there by `cd` and relative paths.
import { statSync } from 'node:fs'
import { posix } from 'node:path'
import { fileArguments } from './pelago-direct-command-data'
import type { ShellCommand } from './pelago-direct-command-words'
import {
  type DirectReadScope,
  hasShortNameSegment,
  isEmployeeHome,
  isProtectedPlace,
  sharedReadFolders
} from './pelago-direct-plain-read'
import { isOwnOrdinarySqliteDbArg } from './pelago-direct-program-classes'

const CHANGE_FOLDER = new Set(['cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location'])
const GO_BACK = new Set(['popd', 'pop-location'])
const CREATE_FOLDER = new Set(['mkdir', 'md'])
/** `~/x`, `$HOME`, `$dir/x`, `%USERPROFILE%\x`: where they point is known only when the command runs. */
const UNKNOWN_PLACE_RE =
  /^(?:~(?:$|\/)|\$[a-z_][\w:]*\/|%\w+%(?:$|\/)|\$(?:home|env:(?:userprofile|(?:local)?appdata))$)/i
const CURRENT_FOLDER_RE = /(?:\$pwd|%cd%)(?=$|\/)/gi
/** What separates names inside one argument, such as `--out=x` or `file=@x`. */
const NAME_SEPARATORS = /[\s"'`=,;@()<>]+/
const MAX_FOLDERS = 16

const PLAIN_SEARCH_KINDS = new Set(
  'md mdx markdown rst adoc txt csv tsv html htm css scss less vue svelte ts tsx mts cts js jsx mjs cjs typescript javascript py python go rs rust java kt kotlin swift c h cc cpp hpp cs csharp rb ruby php sql'.split(
    ' '
  )
)
const PLAIN_SEARCH_GLOB_RE = /^(!?)(?:\*\*\/)?(?:[\w-]+\/)*\*\.(?:\{([a-z0-9,]+)\}|([a-z0-9]+))$/i
const UNSAFE_SHARED_SEARCH_FLAG_RE =
  /^-(?:[a-z]*[uLfvf]|-unrestricted|-hidden|-no-ignore|-follow|-pre|-file|-invert-match)/i
const NAMES_ONLY_SEARCH_FLAG_RE = /^-[a-z]*[lc][a-z]*$|^--(?:files|files-with-matches|count|count-matches)$/i
const PY_RAW_DRIVE_PREFIX_RE = /^[rRbBuUfF]{1,2}\/([a-z]:\/.+)$/i
const PS_ESCAPED_QUOTE_VAR_RE = /^\$[a-z_][\w:]*\\$/i

/** True when `rg`/`grep` restricts output to plain doc/code kinds or file names, never reading `.sqlite`/`.env`. */
function isPlainSharedSearch(command: ShellCommand): boolean {
  if (command.program !== 'rg' && command.program !== 'grep') {
    return false
  }
  let safeScope = false
  for (let i = 0; i < command.args.length; i += 1) {
    const arg = command.args[i]!
    if (!arg.startsWith('-')) {
      continue
    }
    if (UNSAFE_SHARED_SEARCH_FLAG_RE.test(arg)) {
      return false
    }
    if (NAMES_ONLY_SEARCH_FLAG_RE.test(arg)) {
      safeScope = true
      continue
    }
    if (arg === '-g' || arg === '--glob' || arg === '-t' || arg === '--type') {
      const val = command.args[i + 1] ?? ''
      i += 1
      if (arg === '-t' || arg === '--type') {
        if (!PLAIN_SEARCH_KINDS.has(val.toLowerCase())) {
          return false
        }
        safeScope = true
        continue
      }
      const m = PLAIN_SEARCH_GLOB_RE.exec(val)
      if (!m) {
        return false
      }
      if (!m[1]) {
        const kinds = (m[2] ?? m[3] ?? '').split(',')
        if (!kinds.every((k) => PLAIN_SEARCH_KINDS.has(k.toLowerCase()))) {
          return false
        }
        safeScope = true
      }
    }
  }
  return safeScope
}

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
function solidFolders(scope: DirectReadScope): {
  scope: DirectReadScope
  solid: (text: string) => string
  original: (path: string) => string
} {
  const odd = /[\s"'`=,;@()<>~]+/g
  const folders = [
    scope.launchDirectory ?? '',
    ...(scope.readonlyAllowedDirs ?? []),
    ...(scope.writableAllowedDirs ?? []),
    ...(scope.sessionTempDirs ?? [])
  ]
    .map(trimmedFolder)
    .filter((folder) => isAbsolutePath(folder) && folder.search(odd) !== -1)
    .map((folder) => ({
      pattern: new RegExp(
        `${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('/', '[\\\\/]')}(?=$|[\\\\/"'\`\\s;,)])`,
        'gi'
      ),
      folder,
      name: folder.replace(odd, '_')
    }))
  const solid = (text: string): string =>
    folders.reduce((result, { pattern, name }) => result.replace(pattern, () => name), text)
  const original = (path: string): string => {
    const found = folders.find(({ name }) => path.toLowerCase().startsWith(name.toLowerCase()))
    return found ? found.folder + path.slice(found.name.length) : path
  }
  return {
    solid,
    original,
    scope: {
      ...scope,
      launchDirectory: scope.launchDirectory && solid(scope.launchDirectory),
      readonlyAllowedDirs: scope.readonlyAllowedDirs?.map(solid),
      writableAllowedDirs: scope.writableAllowedDirs?.map(solid),
      sessionTempDirs: scope.sessionTempDirs?.map(solid)
    }
  }
}

function isExistingFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export function reachesProtectedPlace(
  commands: readonly ShellCommand[],
  givenScope: DirectReadScope,
  cwd?: string,
  folderExists: (path: string) => boolean = isExistingFolder
): boolean {
  const { scope, solid, original } = solidFolders(givenScope)
  const inEmployeeHome = isEmployeeHome(scope.launchDirectory)
  const home = scope.launchDirectory ? trimmedFolder(scope.launchDirectory) : ''
  const scratch = scope.actsForOwner === false ? [] : (scope.sessionTempDirs ?? []).map(trimmedFolder)
  const ownFolders = [home, ...sharedReadFolders(scope), ...scratch].map((folder) => folder.toLowerCase())
  const sharedRootLower =
    scope.actsForOwner !== false && inEmployeeHome
      ? `${posix.dirname(home)}/_shared`.toLowerCase()
      : ''

  const isUnknown = (place: string): boolean => UNKNOWN_PLACE_RE.test(place)
  const isInHome = (place: string): boolean =>
    home !== '' && `${place.toLowerCase()}/`.startsWith(`${home.toLowerCase()}/`)
  const isProtected = (path: string, allowSharedRoot = false): boolean => {
    const place = trimmedFolder(path)
    if (place === '' || ownFolders.includes(place.toLowerCase())) {
      return false
    }
    if (allowSharedRoot && sharedRootLower && place.toLowerCase() === sharedRootLower) {
      return false
    }
    return isProtectedPlace(isInHome(place) ? place.slice(home.length + 1) : place, scope)
  }
  const isProtectedFolder = (folder: string): boolean =>
    hasShortNameSegment(folder) || (isUnknown(folder) ? inEmployeeHome : isProtected(folder))
  const namesProtectedPlace = (
    name: string,
    folders: readonly string[],
    options: { allowSharedRoot: boolean; isPowerShellCmd: boolean }
  ): boolean => {
    if (options.isPowerShellCmd && PS_ESCAPED_QUOTE_VAR_RE.test(name.trim())) {
      return false
    }
    const rawPosix = toPosix(name).replace(CURRENT_FOLDER_RE, '.')
    // Under backtick-escape reading, `open(r\"D:\...\file\")` fuses `r\` onto the drive path.
    const path = PY_RAW_DRIVE_PREFIX_RE.exec(rawPosix)?.[1] ?? rawPosix
    return (
      isProtected(path, options.allowSharedRoot) ||
      isProtected(path.replace(/[*?]+/g, ''), options.allowSharedRoot) ||
      (inEmployeeHome && isUnknown(path)) ||
      (!isAbsolutePath(path) &&
        path.split('/').includes('..') &&
        folders.some(
          (folder) => isAbsolutePath(folder) && isProtected(posix.join(folder, path), options.allowSharedRoot)
        ))
    )
  }

  const start = solid(toPosix(cwd ?? ''))
  let folders = [isAbsolutePath(start) ? start : posix.join(home, start)]
  const seen = new Set(folders)
  const created = new Set<string>()
  /** Where the next command also may run, because the last `cd` may have failed. */
  let otherwise: string[] = []
  for (const command of commands) {
    const { before, program, args, values, targets, code } = command
    if (/[)}]/.test(before)) {
      folders = [...seen]
    } else if (!before.endsWith('&&')) {
      folders = [...new Set([...folders, ...otherwise])]
      otherwise = []
    }
    // PowerShell and cmd also accept `cd..`.
    const attached = /^(?:cd|chdir)(\.\..*)$/.exec(program)?.[1]
    const given = attached ?? args.find((arg) => !/^(?:-\w+|\/d)$/i.test(arg)) ?? '~'
    const entered = (folder: string): string => {
      const target = solid(toPosix(given)).replace(CURRENT_FOLDER_RE, '.')
      if (/^[~%]|\$/.test(target)) {
        return '~'
      }
      return isAbsolutePath(target) ? target : folder === '~' ? folder : posix.join(folder, target)
    }
    if (GO_BACK.has(program) || (CHANGE_FOLDER.has(program) && given === '-')) {
      folders = [...seen]
    } else if (attached || CHANGE_FOLDER.has(program)) {
      // Entering a folder is harmless; what runs there is judged below.
      const isCertain = !/&&|\|\||[({]/.test(before)
      for (const folder of folders) {
        const target = entered(folder)
        // Only a look into the employee's own folder; asking for another place could already reach a network.
        const exists =
          created.has(trimmedFolder(target)) || (isInHome(target) && folderExists(original(target)))
        if (!isCertain || !exists) {
          otherwise.push(folder)
        }
        seen.add(target)
      }
      folders = [...new Set(folders.map(entered))]
      if (seen.size > MAX_FOLDERS) {
        return true
      }
    } else {
      if (CREATE_FOLDER.has(program) && !/&&|\|\||[({]/.test(before)) {
        args.forEach((arg) => created.add(trimmedFolder(posix.join(folders[0]!, toPosix(arg)))))
      }
      const names = [...values, ...fileArguments(command), ...targets, ...code]
        .flatMap((arg) => solid(arg).split(NAME_SEPARATORS))
        // `git show HEAD:.env`
        .flatMap((name) => (program === 'git' ? [name, name.replace(/^[^:\\/]{2,}:/, '')] : [name]))
        .filter((name) => name !== '' && !/^\$_\.\w+$/.test(name))
      // `dev~1` is a git revision.
      const isRevision = (name: string): boolean =>
        program === 'git' && !args.includes('--no-index') && !name.includes('\\')
      const allowSharedRoot = isPlainSharedSearch(command)
      const isPowerShellCmd = program === 'powershell' || program === 'pwsh'
      if (
        folders.some(isProtectedFolder) ||
        names.some((name) => !isRevision(name) && hasShortNameSegment(toPosix(name))) ||
        names.some(
          (name) =>
            !(
              program === 'sqlite3' &&
              folders.every((folder) => isOwnOrdinarySqliteDbArg('sqlite3', original(name), original(folder), givenScope))
            ) && namesProtectedPlace(name, folders, { allowSharedRoot, isPowerShellCmd })
        )
      ) {
        return true
      }
    }
  }
  return false
}
