// Words in a command that are only content: a search pattern, a printed line, the text written into a file.
import type { ShellCommand } from './pelago-direct-command-words'

const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'findstr', 'select-string', 'sls'])
export const PRINTERS = new Set(['echo', 'printf', 'write-output', 'write-host', 'write-warning', 'write-verbose'])
const WRITERS = new Set(['cat', 'tee', 'set-content', 'add-content', 'out-file', 'tee-object', 'out-null'])
/** Search options followed by the pattern itself. */
const PATTERN_OPTION_RE = /^(?:-e|--regexp|-pattern|\/c)$/i
/** What follows is left out of the search. */
const EXCLUDING_OPTION_RE = /^(?:--?exclude(?:-dir)?|--?ignore(?:-dir|-path)?|-notlike|-notmatch|-ne)$/i

export function isSearcher({ program, args }: ShellCommand): boolean {
  return SEARCHERS.has(program) || (program === 'git' && args[0] === 'grep')
}

export function isPrinter({ program }: ShellCommand): boolean {
  return PRINTERS.has(program)
}

/** Programs that do not run the files they are given. */
const PASSIVE = new Set([
  'git', 'type', 'get-content', 'gc', 'ls', 'dir', 'get-childitem', 'gci', 'wc', 'head', 'tail', 'cp', 'mv',
  'copy', 'move', 'copy-item', 'move-item', 'test-path', 'chmod', 'diff', 'less', 'more', 'stat'
])
const SCRIPT_FILE_RE = /\.(?:sh|bash|ps1|cmd|bat)$/

const isPassive = (command: ShellCommand): boolean =>
  PASSIVE.has(command.program) || WRITERS.has(command.program) || isPrinter(command) || isSearcher(command)

/**
 * What the words of a command are: `all` content, content only in the text it is `given`, a `script` that is
 * started later in the same line, or `code` like any other command.
 */
export function contentOf(
  command: ShellCommand,
  later: readonly ShellCommand[]
): 'all' | 'given' | 'script' | 'code' {
  if (isSearcher(command)) {
    // `rg --pre x` and `git grep -O x` start a program.
    return command.args.some((arg) => /^(?:--pre\b|-O|--open-files)/.test(arg)) ? 'code' : 'all'
  }
  const { program, code, isText } = command
  const next = later[0]
  const receiver = next && /^\|&?$/.test(next.before) ? next : null
  if (
    !(isText || WRITERS.has(program) || (program === 'git' && code.length > 0)) ||
    (receiver && !isPassive(receiver))
  ) {
    return 'code'
  }
  const files = [command, ...(receiver ? [receiver] : [])]
    .flatMap(({ targets, args }) => [...targets, ...(isPrinter(command) ? [] : args), ...(receiver?.args ?? [])])
    .map((file) => file.replace(/^.*[\\/]/s, '').toLowerCase())
    .filter((file) => /^[^\s-]\S*\.\w+$/.test(file))
  const started = files.filter((file) =>
    later.some(
      (other) =>
        !isPassive(other) &&
        [...other.values, ...other.args].some((word) => word.toLowerCase().includes(file))
    )
  )
  if (started.length > 0) {
    return started.some((file) => SCRIPT_FILE_RE.test(file)) ? 'script' : 'code'
  }
  return isText ? 'all' : 'given'
}

/** Arguments that can name a file: no search patterns, printed words, or places that are left out. */
export function fileArguments(command: ShellCommand): string[] {
  const { program, args } = command
  if (isPrinter(command)) {
    return []
  }
  const kept: string[] = []
  let isListLeftOut = false
  const hasOption = args.some((arg) => PATTERN_OPTION_RE.test(arg) || arg === '--files')
  let patterns = (isSearcher(command) && !hasOption) || program === 'jq' || program === 'yq' ? 1 : 0
  for (let index = program === 'git' && isSearcher(command) ? 1 : 0; index < args.length; index += 1) {
    const arg = args[index]!
    const previous = args[index - 1] ?? ''
    const isLeftOut =
      /^(?:--?exclude\S*|--?ignore\S*)=/i.test(arg) ||
      (arg.startsWith('!') && arg.length > 1) ||
      EXCLUDING_OPTION_RE.test(previous) ||
      (isSearcher(command) && PATTERN_OPTION_RE.test(previous)) ||
      (program === 'find' &&
        /^-i?(?:path|name|wholename)$/.test(previous) &&
        (/^(?:!|-not)$/.test(args[index - 2] ?? '') || args[index + 1] === '-prune')) ||
      isListLeftOut
    // PowerShell lists go on after a comma: `-Exclude dist, .git`.
    isListLeftOut = isLeftOut && arg.endsWith(',')
    if (isLeftOut) {
      continue
    }
    if (patterns > 0 && !arg.startsWith('-')) {
      patterns -= 1
      continue
    }
    kept.push(arg)
  }
  return kept
}
