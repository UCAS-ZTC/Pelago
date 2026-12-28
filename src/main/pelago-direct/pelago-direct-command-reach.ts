// What a shell command reaches beyond its own words: folders outside the employee's home, and programs whose
// real subcommand hides behind quotes and options. Used to decide what one approval of a matter may cover.
import { posix } from 'node:path'
import {
  type DirectReadScope,
  hasShortNameSegment,
  isEmployeeHome,
  isPlainEmployeeFile,
  sharedReadFolders
} from './pelago-direct-plain-read'

const TOKEN_SPLIT_RE = /[\s"'`=;|&<>()@,]+/
/** `HEAD~1` is a revision, `ENV~1` is the short name of a file. */
const GIT_REVISION_RE = /\bHEAD(?:[~^]\d*)+/g
/** `~/x`, `$HOME/x`, `$env:X\x`, `%USERPROFILE%\x`: where they point is known only when they run. */
const UNRESOLVED_FOLDER_RE =
  /^~(?:$|[\\/])|\$\{?[\w:]+\}?[\\/]|%\w+%(?:$|[\\/])|\$\{?(?:home|env:(?:userprofile|(?:local)?appdata))\}?$/i

function toPosix(path: string): string {
  return path.trim().replaceAll('\\', '/')
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:/i.test(path)
}

/**
 * True when the command names a place that cannot be told apart from another employee's folder or Pelago's own
 * files: a short file name anywhere, or, in an employee home, a folder outside it.
 */
export function reachesBeyondOwnFolder(
  command: string,
  scope: DirectReadScope,
  cwd?: string
): boolean {
  const tokens = command
    .replace(GIT_REVISION_RE, 'HEAD')
    .split(TOKEN_SPLIT_RE)
    .filter((token) => token !== '')
  if (tokens.some((token) => hasShortNameSegment(toPosix(token)))) {
    return true
  }
  if (!scope.launchDirectory || !isEmployeeHome(scope.launchDirectory)) {
    return false
  }
  const home = posix.normalize(toPosix(scope.launchDirectory)).replace(/\/+$/, '')
  const folder = cwd ? toPosix(cwd) : ''
  const base = isAbsolutePath(folder) ? posix.normalize(folder) : posix.join(home, folder)
  const ownFolders = [home, ...sharedReadFolders(scope)].map((path) => path.toLowerCase())
  const isOwn = (path: string): boolean =>
    ownFolders.includes(path.replace(/\/+$/, '').toLowerCase()) || isPlainEmployeeFile(path, scope)
  if (!isOwn(base)) {
    return true
  }
  return tokens.some((token) => {
    const path = toPosix(token)
    if (UNRESOLVED_FOLDER_RE.test(token)) {
      return true
    }
    if (!path.split('/').includes('..')) {
      return false
    }
    return isAbsolutePath(path) || !isOwn(posix.join(base, path))
  })
}

const MAX_NESTED_COMMANDS = 3

/** The words of a command line with quotes removed; an empty word ends a command. A quoted text may be a command
 *  line itself (`cmd /c "git push"`), so its words follow at the end. */
function commandWords(command: string, depth = 0): string[] {
  const words: string[] = []
  const nested: string[] = []
  let word = ''
  let quoted = false
  let quote = ''
  const flush = (): void => {
    if (word !== '' || quoted) {
      words.push(word)
      if (/\s/.test(word) && depth < MAX_NESTED_COMMANDS) {
        nested.push('', ...commandWords(word, depth + 1))
      }
    }
    word = ''
    quoted = false
  }
  for (const char of command) {
    if (quote) {
      if (char === quote) {
        quote = ''
      } else {
        word += char
      }
    } else if (char === '"' || char === "'") {
      quote = char
      quoted = true
    } else if (/[\s;&|(){}`]/.test(char)) {
      flush()
      if (!/[ \t]/.test(char)) {
        words.push('')
      }
    } else {
      word += char
    }
  }
  flush()
  return [...words, ...nested]
}

const GIT_OPTIONS_WITH_VALUE = new Set([
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
  '--attr-source',
  '--super-prefix'
])
const GIT_SINGLE_APPROVAL = new Set([
  'push',
  'clean',
  'config',
  'remote',
  'filter-branch',
  'filter-repo',
  'update-ref',
  'stash',
  'restore',
  'send-email',
  // These take an address of the employee's choice.
  'clone',
  'ls-remote',
  'submodule'
])

/** `git push` and other git commands that publish or drop work, however quoted: `& "C:\...\git.exe" "push"`. */
export function runsSingleApprovalGitCommand(command: string): boolean {
  const words = commandWords(command)
  return words.some((word, start) => {
    if (!/(?:^|[\\/])git(?:\.exe|\.cmd)?$/i.test(word)) {
      return false
    }
    let index = start + 1
    while (words[index]?.startsWith('-')) {
      // `-C` and `-c` both take a value.
      index += GIT_OPTIONS_WITH_VALUE.has(words[index]!.toLowerCase()) ? 2 : 1
    }
    const end = words.indexOf('', index)
    const rest = words.slice(index + 1, end === -1 ? undefined : end)
    const name = (words[index] ?? '').toLowerCase()
    return (
      GIT_SINGLE_APPROVAL.has(name) ||
      rest.some((option) =>
        /^(?:--force\S*|-f|--hard|--discard-changes|-d|--delete|\S+:\/\/\S+)$/i.test(option)
      ) ||
      (name === 'checkout' && rest.some((option) => option === '--' || option === '.'))
    )
  })
}
