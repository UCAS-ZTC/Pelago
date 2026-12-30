// Strict positive allowlist for single read-only shell commands under Pelago Direct governance.
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import type { DirectReadScope } from './pelago-direct-plain-read'
import {
  allReadableGitFolders,
  inspectReadOnlyGitRepoSync,
  resolveReadOnlyGitTargetDir
} from './pelago-direct-readonly-git-repo'
import { isReadOnlyGitBranchArgs } from './pelago-direct-readonly-git-config'
import {
  isAllowedExternalGitLogArgs,
  isUnsafeGitArg,
  READONLY_GIT_NEGATIVE_PATHSPECS
} from './pelago-direct-readonly-git-rules'

export { READONLY_GIT_NEGATIVE_PATHSPECS }

export type ReadOnlyShellOptions = DirectReadScope & {
  cwd?: string
  platform?: NodeJS.Platform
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
const TRAILING_STDERR_MERGE_RE = /[ \t]+2>&1$/
const WIN_DRIVE_ROOT_RE = /^[a-z]:[\\/]/i
const EXTERNAL_TRIGGER_SAFE_GIT_SUBCMDS = new Set(['status', 'rev-parse', 'branch', 'log'])
const SAFE_FILTER_NAME_RE = /^[A-Za-z0-9._-]+$/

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
  return tokenizeStrictSingleCommand(isWinScope ? withReadableDrivePaths(raw) : raw)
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
  const second = tokens[1]!
  if (!second.wasQuoted && second.text === '-C') {
    if (options?.allowGitDashC === false || options?.actsForOwner === false) {
      return null
    }
    const dirTok = tokens[2]
    if (!dirTok || tokens.length < 4) {
      return null
    }
    const resolved = resolveReadOnlyGitTargetDir(dirTok.text, options ?? {}, options?.cwd)
    if (!resolved) {
      return null
    }
    if (!options?.skipRepoConfigCheck) {
      const repo = inspectReadOnlyGitRepoSync(
        resolved.targetDir,
        resolved.matchedRoot,
        resolved.allowedRoots,
        { isExplicitC: true }
      )
      if (!repo.safe) {
        return null
      }
    }
    targetDir = resolved.targetDir
    matchedRoot = resolved.matchedRoot
    allowedRoots = resolved.allowedRoots
    subIdx = 3
  } else if (!options?.skipRepoConfigCheck && options?.launchDirectory) {
    const resolved = resolveReadOnlyGitTargetDir(undefined, options, options.cwd)
    if (resolved) {
      const repo = inspectReadOnlyGitRepoSync(
        resolved.targetDir,
        resolved.matchedRoot,
        resolved.allowedRoots,
        { isExplicitC: false }
      )
      if (!repo.safe) {
        return null
      }
      matchedRoot = resolved.matchedRoot
      allowedRoots = resolved.allowedRoots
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
  if (!restTokens.every((t) => !isUnsafeGitArg(t.text, t.wasQuoted))) {
    return null
  }
  if (Object.hasOwn(GIT_LISTINGS, sub)) {
    return GIT_LISTINGS[sub]!.has(rest.join(' '))
      ? { ...(targetDir ? { targetDir } : {}), ...(matchedRoot ? { matchedRoot, allowedRoots } : {}), sub, rest }
      : null
  }
  if (sub === 'config') {
    return isGitConfigLook(rest)
      ? { ...(targetDir ? { targetDir } : {}), ...(matchedRoot ? { matchedRoot, allowedRoots } : {}), sub, rest }
      : null
  }
  if (sub === 'branch') {
    return isReadOnlyGitBranchArgs(rest, actsForOwner)
      ? { ...(targetDir ? { targetDir } : {}), ...(matchedRoot ? { matchedRoot, allowedRoots } : {}), sub, rest }
      : null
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
  return { ...(targetDir ? { targetDir } : {}), ...(matchedRoot ? { matchedRoot, allowedRoots } : {}), sub, rest }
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
  return parseStrictReadOnlyGitCommand(trimmed, options) !== null
}

/** Hardened `-c` overrides neutralizing repo-configured fsmonitor, hooks, pager, external diff, SSH, and submodule execution. */
export function safeReadOnlyGitConfigPrefix(
  platform: NodeJS.Platform = process.platform,
  disableFilters: readonly string[] = []
): string[] {
  const nullHooksPath = platform === 'win32' ? 'NUL' : '/dev/null'
  const base = [
    '--no-pager',
    '-c', 'core.fsmonitor=false',
    '-c', `core.hooksPath=${nullHooksPath}`,
    '-c', 'core.pager=cat',
    '-c', 'core.sshCommand=false',
    '-c', 'core.attributesFile=',
    '-c', 'diff.external=',
    '-c', 'protocol.ext.allow=never',
    '-c', 'submodule.recurse=false',
    '-c', 'status.submoduleSummary=false',
    '--no-optional-locks'
  ]
  for (const name of disableFilters) {
    if (SAFE_FILTER_NAME_RE.test(name)) {
      base.push(
        '-c', `filter.${name}.clean=`,
        '-c', `filter.${name}.smudge=`,
        '-c', `filter.${name}.process=`
      )
    }
  }
  return base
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
  }
): string[] | null {
  const parsed = parseStrictReadOnlyGitCommand(command, { ...options, skipRepoConfigCheck: true })
  if (!parsed) {
    return null
  }
  const prefix = safeReadOnlyGitConfigPrefix(options?.platform ?? process.platform, options?.disableFilters)
  const targetDir = parsed.targetDir ? (options?.resolvedTargetDir ?? parsed.targetDir) : undefined
  const dirArgs = targetDir ? ['-C', targetDir] : []
  const { sub, rest } = parsed

  if (sub !== 'diff' && sub !== 'log' && sub !== 'show') {
    return [...prefix, ...dirArgs, sub, ...rest]
  }
  const safeSubArgs = [sub, '--no-ext-diff', '--no-textconv', ...rest]
  if (sub === 'show') {
    if (rest.some((a) => a.includes(':'))) {
      // Single vetted non-sensitive `<rev>:<path>` blob spec (Git forbids pathspecs on blob specs).
      return [...prefix, ...dirArgs, ...safeSubArgs]
    }
    // Peel raw hex object IDs to `^{commit}` so a raw blob SHA (e.g. from `git ls-files -s`) cannot bypass negative pathspecs.
    const ddIdx = rest.indexOf('--')
    const peeled = rest.map((arg, idx) =>
      (ddIdx === -1 || idx < ddIdx) && !arg.startsWith('-') && HEX_OBJECT_ID_RE.test(arg)
        ? `${arg}^{commit}`
        : arg
    )
    const showBase = [...prefix, ...dirArgs, sub, '--no-ext-diff', '--no-textconv', ...peeled]
    if (ddIdx !== -1) {
      return [...showBase, ...READONLY_GIT_NEGATIVE_PATHSPECS]
    }
    return [...showBase, '--', '.', ...READONLY_GIT_NEGATIVE_PATHSPECS]
  }
  if (rest.includes('--')) {
    return [...prefix, ...dirArgs, ...safeSubArgs, ...READONLY_GIT_NEGATIVE_PATHSPECS]
  }
  if (sub === 'log') {
    return [...prefix, ...dirArgs, ...safeSubArgs, '--', '.', ...READONLY_GIT_NEGATIVE_PATHSPECS]
  }
  const hasExplicitPathArg = rest.some((a) => !a.startsWith('-'))
  if (hasExplicitPathArg) {
    return [...prefix, ...dirArgs, ...safeSubArgs, '--', ...READONLY_GIT_NEGATIVE_PATHSPECS]
  }
  return [...prefix, ...dirArgs, ...safeSubArgs, '--', '.', ...READONLY_GIT_NEGATIVE_PATHSPECS]
}
