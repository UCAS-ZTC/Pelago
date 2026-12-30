// Strict positive allowlist for single read-only shell commands under Pelago Direct governance.
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import {
  isAllowedExternalGitLogArgs,
  isUnsafeGitArg,
  READONLY_GIT_NEGATIVE_PATHSPECS
} from './pelago-direct-readonly-git-rules'

export { READONLY_GIT_NEGATIVE_PATHSPECS }

const ZERO_ARG_READONLY_CMDS = new Set(['pwd', 'whoami', 'hostname'])
/** Only print the words behind them; the splitter takes no variable, no redirect and no second command. */
export const PRINTING_CMDS: ReadonlySet<string> = new Set(['echo', 'write-output', 'write-host'])
/** Looking at the clock. More than a format after `date` could set it, and the strict word splitter takes no
 *  `%` in quotes, so the whole command is matched. */
const CLOCK_READ_RE =
  /^(?:date(?: -u)?(?: (?:(?:\+"|"\+)[\w%:./ +-]+"|(?:\+'|'\+)[\w%:./ +-]+'|\+[\w%:./+-]+))?|get-date(?: -format (?:"[\w:./ +-]+"|'[\w:./ +-]+'|[\w:./+-]+))?)$/i
const SAFE_GIT_READONLY_SUBCMDS = new Set([
  'status',
  'log',
  'diff',
  'show',
  'rev-parse',
  'branch',
  'ls-files',
  'worktree',
  'remote',
  'config'
])
/** Subcommands that change something as soon as a word follows; only these forms list. */
const GIT_LISTINGS: Readonly<Record<string, ReadonlySet<string>>> = {
  worktree: new Set(['list', 'list --porcelain']),
  // Not `-v`: an address may carry a password.
  remote: new Set([''])
}
const GIT_CONFIG_LOOK_FLAGS = new Set(['--get', '--show-origin', '--show-scope', '--local', '--global', '--system'])
const GIT_CONFIG_PLAIN_KEY_RE =
  /^(?:core|init|user|merge|pull|push|rebase|diff|branch|fetch|commit|tag|apply|status|log)\.[\w./-]+$/i

/** One plain setting of git is looked up, never written; not where an address or a password may stand. */
function isGitConfigLook(args: readonly string[]): boolean {
  const key = args.at(-1) ?? ''
  return (
    args.slice(0, -1).every((arg) => GIT_CONFIG_LOOK_FLAGS.has(arg)) &&
    args.includes('--get') &&
    GIT_CONFIG_PLAIN_KEY_RE.test(key) &&
    !/pass|token|secret|credential|header|url|key$/i.test(key)
  )
}

const CLOCK_CMD_ENV_RE = /%[A-Za-z_][A-Za-z0-9_]{2,}%/
const HEX_OBJECT_ID_RE = /^[0-9a-f]{4,64}$/i

const EXTERNAL_TRIGGER_SAFE_GIT_SUBCMDS = new Set(['status', 'rev-parse', 'branch', 'log'])

/**
 * Strict positive allowlist for single read-only shell commands (no file-reading binaries like `cat`/`ls`
 * that bypass `resolveSandboxedReadPath`, no chaining, no redirects/subshells, no sensitive git object paths).
 */
export function isStrictReadOnlyShellCommand(
  command: string,
  options?: { actsForOwner?: boolean }
): boolean {
  const trimmed = command.trim()
  if (!trimmed) {
    return false
  }
  if (CLOCK_READ_RE.test(trimmed)) {
    return !CLOCK_CMD_ENV_RE.test(trimmed)
  }
  const tokens = tokenizeStrictSingleCommand(trimmed)
  if (!tokens || tokens.length === 0) {
    return false
  }
  const cmd = tokens[0]?.text.toLowerCase() ?? ''
  if (ZERO_ARG_READONLY_CMDS.has(cmd)) {
    return tokens.length === 1
  }
  if (PRINTING_CMDS.has(cmd)) {
    return options?.actsForOwner !== false
  }
  if (cmd !== 'git' && cmd !== 'git.exe') {
    return false
  }
  const sub = tokens[1]?.text ?? ''
  if (!SAFE_GIT_READONLY_SUBCMDS.has(sub)) {
    return false
  }
  const rest = tokens.slice(2).map((t) => t.text)
  if (options?.actsForOwner === false) {
    if (!EXTERNAL_TRIGGER_SAFE_GIT_SUBCMDS.has(sub)) {
      return false
    }
    if (sub === 'log') {
      return isAllowedExternalGitLogArgs(rest)
    }
  }
  if (Object.hasOwn(GIT_LISTINGS, sub)) {
    return GIT_LISTINGS[sub]!.has(rest.join(' '))
  }
  if (sub === 'config') {
    return isGitConfigLook(rest)
  }
  if (sub === 'branch') {
    return rest.every(
      (arg) => arg === '--show-current' || arg === '--list' || arg === '-a' || arg === '--all'
    )
  }
  if (!rest.every((arg) => !isUnsafeGitArg(arg))) {
    return false
  }
  if (sub === 'show') {
    // Never allow mixing `<rev>:<path>` blob specs with other positional revs or `--` pathspecs in `git show`.
    const colonArgs = rest.filter((a) => !a.startsWith('-') && a.includes(':'))
    if (colonArgs.length > 0) {
      const nonFlagArgs = rest.filter((a) => !a.startsWith('-'))
      if (colonArgs.length !== 1 || nonFlagArgs.length !== 1 || rest.includes('--')) {
        return false
      }
    }
  }
  return true
}

/**
 * Builds direct `git` argv with recursive case-insensitive negative exclusion pathspecs appended
 * for allowed read-only `git diff`, `git log`, and `git show <rev>` commands so tracked sensitive
 * files (root or nested `.env`, `.ENV`, `.orca`, `.git/config`, keys, DBs) never leak.
 */
export function buildSafeReadOnlyGitArgv(
  command: string,
  options?: { actsForOwner?: boolean }
): string[] | null {
  if (!isStrictReadOnlyShellCommand(command, options)) {
    return null
  }
  const tokens = tokenizeStrictSingleCommand(command.trim())
  if (!tokens || tokens.length < 2) {
    return null
  }
  const cmd = tokens[0]!.text.toLowerCase()
  const sub = tokens[1]!.text
  if ((cmd !== 'git' && cmd !== 'git.exe') || (sub !== 'diff' && sub !== 'log' && sub !== 'show')) {
    return null
  }
  const args = tokens.slice(1).map((t) => t.text)
  if (sub === 'show') {
    const rest = args.slice(1)
    if (rest.some((a) => a.includes(':'))) {
      // Single vetted non-sensitive `<rev>:<path>` blob spec (Git forbids pathspecs on blob specs).
      return args
    }
    // Peel raw hex object IDs to `^{commit}` so a raw blob SHA (e.g. from `git ls-files -s`) cannot bypass negative pathspecs.
    const ddIdx = args.indexOf('--')
    const peeled = args.map((arg, idx) =>
      idx > 0 && (ddIdx === -1 || idx < ddIdx) && !arg.startsWith('-') && HEX_OBJECT_ID_RE.test(arg)
        ? `${arg}^{commit}`
        : arg
    )
    if (ddIdx !== -1) {
      return [...peeled, ...READONLY_GIT_NEGATIVE_PATHSPECS]
    }
    return [...peeled, '--', '.', ...READONLY_GIT_NEGATIVE_PATHSPECS]
  }
  if (args.includes('--')) {
    return [...args, ...READONLY_GIT_NEGATIVE_PATHSPECS]
  }
  if (sub === 'log') {
    return [...args, '--', '.', ...READONLY_GIT_NEGATIVE_PATHSPECS]
  }
  const hasExplicitPathArg = args.slice(1).some((a) => !a.startsWith('-'))
  if (hasExplicitPathArg) {
    return [...args, '--', ...READONLY_GIT_NEGATIVE_PATHSPECS]
  }
  return [...args, '--', '.', ...READONLY_GIT_NEGATIVE_PATHSPECS]
}
