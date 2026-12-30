// Strict positive allowlist for single read-only shell commands under Pelago Direct governance.
import type { RegisteredProjectScope } from '../bots/pelago-registered-project-filter'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import {
  allReadableGitFolders,
  inspectReadOnlyGitRepoSync,
  resolveReadOnlyGitTargetDir,
  type RepoSafetyInspection
} from './pelago-direct-readonly-git-repo'
import { globalGitConfigMayShowPassword } from './pelago-direct-git-global-config'
import { isReadOnlyGitBranchArgs } from './pelago-direct-readonly-git-config'
import {
  isAllowedExternalGitLogArgs,
  isUnsafeGitArg,
  isUnsafeGitPathspec,
  READONLY_GIT_NEGATIVE_PATHSPECS
} from './pelago-direct-readonly-git-rules'
import {
  extractGitLogFormatBody,
  isReadOnlyGitDescribeArgs,
  isReadOnlyGitRevListArgs,
  isReadOnlyGitShortlogArgs,
  isReadOnlyGitTagArgs,
  isSafeGitLogFormatValue
} from './pelago-direct-readonly-git-subcommands'

import {
  buildSafeReadOnlyGitArgvFromParsed,
  safeReadOnlyGitConfigPrefix
} from './pelago-direct-readonly-git-argv'
import { isSafeReadOnlyGetCommand } from './pelago-direct-readonly-ps'

export { READONLY_GIT_NEGATIVE_PATHSPECS, safeReadOnlyGitConfigPrefix }

export type ReadOnlyShellOptions = RegisteredProjectScope & {
  cwd?: string
  /** Only set inside Pelago Direct execution (which neutralizes repo config via `-c` overrides). */
  skipRepoConfigCheck?: boolean
  /** Disable `git -C` (e.g. in look-around mode). */
  allowGitDashC?: boolean
}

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
  'rev-list',
  'branch',
  'ls-files',
  'worktree',
  'remote',
  'shortlog',
  'describe',
  'tag',
  'config'
])
/** Subcommands that change something as soon as a word follows; only these forms list. */
const GIT_LISTINGS: Readonly<Record<string, ReadonlySet<string>>> = {
  worktree: new Set(['list', 'list --porcelain'])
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
const TRAILING_STDERR_MERGE_RE = /[ \t]+2>&1$/
const WIN_DRIVE_ROOT_RE = /^[a-z]:[\\/]/i
const EXTERNAL_TRIGGER_SAFE_GIT_SUBCMDS = new Set(['status', 'rev-parse', 'branch', 'log'])

export type ParsedReadOnlyGitCommand = {
  /** Resolved target directory when `-C <dir>` was specified. */
  targetDir?: string
  /** Matched allowed root when a scope was available (for symlink/config inspection). */
  matchedRoot?: string
  allowedRoots?: string[]
  sub: string
  rest: string[]
}

function stripTrailingStderrMerge(raw: string): string {
  return raw.replace(TRAILING_STDERR_MERGE_RE, '')
}

function tokenizeMaybeWindowsPathCommand(raw: string, options?: ReadOnlyShellOptions) {
  const isWinScope =
    (options?.platform ?? process.platform) === 'win32' ||
    allReadableGitFolders(options ?? {}).some((r) => WIN_DRIVE_ROOT_RE.test(r))
  return tokenizeStrictSingleCommand(isWinScope ? withReadableDrivePaths(raw) : raw, {
    allowGitFormatQuotes: true
  })
}

/** Parses and validates a single read-only `git` command (optional single `-C <allowedDir>` and trailing `2>&1`). */
export function parseStrictReadOnlyGitCommand(
  command: string,
  options?: ReadOnlyShellOptions
): ParsedReadOnlyGitCommand | null {
  const trimmed = stripTrailingStderrMerge(command.trim())
  if (!trimmed) {
    return null
  }
  const tokens = tokenizeMaybeWindowsPathCommand(trimmed, options)
  if (!tokens || tokens.length < 2) {
    return null
  }
  const binTok = tokens[0]!
  const cmd = binTok.text.toLowerCase()
  if (binTok.wasQuoted || (cmd !== 'git' && cmd !== 'git.exe')) {
    return null
  }

  let subIdx = 1
  let targetDir: string | undefined
  let matchedRoot: string | undefined
  let allowedRoots: string[] | undefined
  let repoSafety: RepoSafetyInspection | null = null
  if (!tokens[subIdx]!.wasQuoted && tokens[subIdx]!.text === '--no-pager') {
    subIdx += 1
  }
  const second = tokens[subIdx]
  if (second && !second.wasQuoted && second.text === '-C') {
    if (options?.allowGitDashC === false || options?.actsForOwner === false) {
      return null
    }
    const dirTok = tokens[subIdx + 1]
    if (!dirTok || tokens.length < subIdx + 3) {
      return null
    }
    const resolved = resolveReadOnlyGitTargetDir(dirTok.text, options ?? {}, options?.cwd)
    if (!resolved) {
      return null
    }
    if (!options?.skipRepoConfigCheck) {
      repoSafety = inspectReadOnlyGitRepoSync(
        resolved.targetDir,
        resolved.matchedRoot,
        resolved.allowedRoots,
        { isExplicitC: true }
      )
      if (!repoSafety.safe) {
        return null
      }
    }
    targetDir = resolved.targetDir
    matchedRoot = resolved.matchedRoot
    allowedRoots = resolved.allowedRoots
    subIdx += 2
    if (tokens[subIdx] && !tokens[subIdx]!.wasQuoted && tokens[subIdx]!.text === '--no-pager') {
      subIdx += 1
    }
  } else if (!options?.skipRepoConfigCheck && options?.launchDirectory) {
    const resolved = resolveReadOnlyGitTargetDir(undefined, options, options.cwd)
    if (resolved) {
      repoSafety = inspectReadOnlyGitRepoSync(
        resolved.targetDir,
        resolved.matchedRoot,
        resolved.allowedRoots,
        { isExplicitC: false }
      )
      if (!repoSafety.safe) {
        return null
      }
      matchedRoot = resolved.matchedRoot
      allowedRoots = resolved.allowedRoots
    } else if (options.cwd) {
      return null
    }
  }

  const subTok = tokens[subIdx]
  if (!subTok || subTok.wasQuoted || !SAFE_GIT_READONLY_SUBCMDS.has(subTok.text)) {
    return null
  }
  const sub = subTok.text
  const restTokens = tokens.slice(subIdx + 1)
  const rest = restTokens.map((t) => t.text)
  const actsForOwner = options?.actsForOwner !== false

  if (!actsForOwner) {
    if (!EXTERNAL_TRIGGER_SAFE_GIT_SUBCMDS.has(sub)) {
      return null
    }
    if (sub === 'log') {
      return isAllowedExternalGitLogArgs(rest)
        ? { ...(targetDir ? { targetDir } : {}), ...(matchedRoot ? { matchedRoot, allowedRoots } : {}), sub, rest }
        : null
    }
  }
  const out = {
    ...(targetDir ? { targetDir } : {}),
    ...(matchedRoot ? { matchedRoot, allowedRoots } : {}),
    sub,
    rest
  }
  if (!restTokens.every((t) => !isUnsafeGitArg(t.text, t.wasQuoted))) {
    return null
  }
  const ddIndex = rest.indexOf('--')
  if (ddIndex !== -1 && rest.slice(ddIndex + 1).some((arg) => isUnsafeGitPathspec(arg))) {
    return null
  }
  if (sub === 'remote') {
    const joined = rest.join(' ')
    if (joined === '') {
      return out
    }
    const verboseOk =
      (joined === '-v' || joined === '--verbose') &&
      actsForOwner &&
      // Without a look at the settings it is no plain look: whoever was asked and agreed gets it run as it stands.
      ((repoSafety !== null &&
          repoSafety.safe &&
          repoSafety.hasCheckedConfig &&
          !repoSafety.hasRemoteCredentials &&
          !repoSafety.hasInclude &&
          !globalGitConfigMayShowPassword()))
    return verboseOk ? out : null
  }
  if (Object.hasOwn(GIT_LISTINGS, sub)) {
    return GIT_LISTINGS[sub]!.has(rest.join(' ')) ? out : null
  }
  if (sub === 'config') { return isGitConfigLook(rest) ? out : null }
  if (sub === 'branch') { return isReadOnlyGitBranchArgs(rest, actsForOwner) ? out : null }
  if (sub === 'rev-list') { return isReadOnlyGitRevListArgs(rest) ? out : null }
  if (sub === 'shortlog') { return isReadOnlyGitShortlogArgs(rest) ? out : null }
  if (sub === 'describe') { return isReadOnlyGitDescribeArgs(rest) ? out : null }
  if (sub === 'tag') { return isReadOnlyGitTagArgs(rest) ? out : null }
  // Custom format strings are validated strictly and permitted only on `git log`.
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    const fmt = extractGitLogFormatBody(arg)
    if (fmt !== null) {
      if (sub !== 'log' || !isSafeGitLogFormatValue(fmt)) { return null }
    } else if (arg === '--format' || arg === '--pretty') {
      const next = rest[i + 1]
      if (sub !== 'log' || !next || !isSafeGitLogFormatValue(next.replace(/^t?format:/, ''))) {
        return null
      }
      i += 1
    }
  }
  if (sub === 'show') {
    // Never allow mixing `<rev>:<path>` blob specs with other positional revs or `--` pathspecs in `git show`.
    const colonArgs = rest.filter((a) => !a.startsWith('-') && a.includes(':'))
    if (colonArgs.length > 0) {
      const nonFlagArgs = rest.filter((a) => !a.startsWith('-'))
      if (colonArgs.length !== 1 || nonFlagArgs.length !== 1 || rest.includes('--')) {
        return null
      }
    }
  }
  return out
}

/**
 * Strict positive allowlist for single read-only shell commands (no file-reading binaries like `cat`/`ls`
 * that bypass `resolveSandboxedReadPath`, no chaining, no redirects/subshells, no sensitive git object paths).
 */
export function isStrictReadOnlyShellCommand(
  command: string,
  options?: ReadOnlyShellOptions
): boolean {
  const trimmed = command.trim()
  if (!trimmed) {
    return false
  }
  if (CLOCK_READ_RE.test(trimmed)) {
    return !CLOCK_CMD_ENV_RE.test(trimmed)
  }
  const withoutStderr = stripTrailingStderrMerge(trimmed)
  const tokens = tokenizeStrictSingleCommand(withoutStderr)
  if (tokens && tokens.length > 0) {
    const first = tokens[0]!
    const cmd = first.text.toLowerCase()
    if (!first.wasQuoted && ZERO_ARG_READONLY_CMDS.has(cmd)) {
      return tokens.length === 1 && withoutStderr === trimmed
    }
    if (!first.wasQuoted && PRINTING_CMDS.has(cmd)) {
      return (
        options?.actsForOwner !== false &&
        withoutStderr === trimmed &&
        tokens.slice(1).every((t) => t.wasQuoted || (!/^@[A-Za-z_]/.test(t.text) && t.text !== '--%'))
      )
    }
  }
  if (isSafeReadOnlyGetCommand(trimmed, options?.actsForOwner !== false)) {
    return true
  }
  return parseStrictReadOnlyGitCommand(trimmed, options) !== null
}

/**
 * Builds hardened direct `git` argv for ALL allowed read-only `git` commands (with or without `-C <dir>`),
 * neutralizing repo-configured execution hooks (`fsmonitor`, `hooksPath`, `pager`, `diff.external`, `textconv`,
 * `ext-diff`, custom filters) and appending case-insensitive negative exclusion pathspecs for `diff`/`log`/`show`.
 */
export function buildSafeReadOnlyGitArgv(
  command: string,
  options?: ReadOnlyShellOptions & {
    /** Canonical symlink-verified `-C` directory resolved by the caller. */
    resolvedTargetDir?: string
    /** Custom `[filter "<name>"]` drivers discovered in the repo config to neutralize via `-c`. */
    disableFilters?: readonly string[]
    /** Additional negative pathspecs (e.g. files renamed from protected secrets). */
    extraNegativePathspecs?: readonly string[]
  }
): string[] | null {
  const parsed = parseStrictReadOnlyGitCommand(command, { ...options, skipRepoConfigCheck: true })
  return parsed ? buildSafeReadOnlyGitArgvFromParsed(parsed, options) : null
}
