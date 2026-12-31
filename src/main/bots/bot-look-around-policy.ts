// What a look-around run may do: read. Enforced where tools are called and where Orca's own
// commands are answered, never by asking the model. Anything not listed is refused.
import { CLI_BOOLEAN_FLAGS, CLI_GLOBAL_VALUE_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { isSensitiveWorkspaceSecretPath } from '../pelago-direct/pelago-direct-tool-registry'
import { asksForCliHelp, READ_COMMANDS, READS_ONLY_ALONE } from './bot-look-around-read-commands'
import {
  chainParts,
  characterRefusal,
  type LookAroundShell,
  powerShellWordRefusal,
  shellSyntaxRefusal,
  TRAILING_REDIRECT,
  trimBlanks,
  unwrapShell,
  windowsLauncherWordRefusal,
  withCanonicalCli,
  words
} from './bot-look-around-shell-syntax'

export {
  runsOnlyOwnCli,
  runsOnlyOwnCliOrGh,
  type LookAroundShell
} from './bot-look-around-shell-syntax'

export const LOOK_AROUND_REFUSAL =
  'Looking around can only read. Suggest this as a next step instead.'

/** How a read-only session is held: a look reads through the allow-list below; a reply-only run
 *  (a tidy-up, whose inputs are all in its prompt) gets no tools, hooks or Orca commands at all. */
export type ReadOnlySessionMode = 'look-around' | 'reply-only'

/** A reply-only run needs no tools at all, so every agent runs it tool-free: launches that can't
 *  turn tools off refuse every request and are stopped at their first tool call. */
export function toolFreeSession(mode: ReadOnlySessionMode | null): boolean {
  return mode === 'reply-only'
}

export const REPLY_ONLY_REFUSAL = 'A tidy-up only replies: everything it needs is in its prompt.'

const GIT_LOG_DATE_VALUE_FLAGS = new Set(['--since', '--after', '--until', '--before'])
const GIT_LOG_SEPARATE_COLON_VALUE_FLAGS = new Set([
  '--since',
  '--after',
  '--until',
  '--before',
  '--grep',
  '--author',
  '--committer'
])
const GIT_LOG_INLINE_COLON_VALUE_FLAG_RE =
  /^(--(?:since|after|until|before|grep|author|committer|format|pretty))=(.*)$/
const GIT_COPY_DETECT_FLAG_RE = /^-C(?:\d+%?)?$/

function separateLogFlagForArg(
  allArgs: readonly string[],
  targetIndex: number,
  subcommand: string | undefined
): string | null {
  if (subcommand !== 'log') {
    return null
  }
  for (let i = 0; i < targetIndex; i += 1) {
    const arg = allArgs[i]!
    if (arg === '--') {
      return null
    }
    if (GIT_LOG_SEPARATE_COLON_VALUE_FLAGS.has(arg)) {
      if (i + 1 === targetIndex) {
        return arg
      }
      i += 1
    }
  }
  return null
}

function allowsColonInGitLogValue(flag: string, value: string): boolean {
  if (GIT_LOG_DATE_VALUE_FLAGS.has(flag)) {
    // Date values only need colons inside clock/offset digits (e.g. 2026-12-01T00:00:00+08:00), never HEAD:x.
    return !value.replace(/\d:\d/g, '').includes(':')
  }
  return true
}

function isRefusedGitArgument(
  word: string,
  index: number,
  allArgs: readonly string[],
  subcommand: string | undefined
): boolean {
  const allowsCopyDetect =
    (subcommand === 'diff' || subcommand === 'log') && GIT_COPY_DETECT_FLAG_RE.test(word)
  if (
    word.startsWith('-c') ||
    (word.startsWith('-C') && !allowsCopyDetect) ||
    /^-[^-]*o/.test(word) ||
    /^--(output|exec|ext-diff|textconv|upload-pack|receive-pack|no-index|git-dir|work-tree)(?:=|$)/.test(
      word
    )
  ) {
    return true
  }
  const inlineMatch = subcommand === 'log' ? GIT_LOG_INLINE_COLON_VALUE_FLAG_RE.exec(word) : null
  const separateFlag = inlineMatch ? null : separateLogFlagForArg(allArgs, index, subcommand)
  const colonAllowed = inlineMatch
    ? allowsColonInGitLogValue(inlineMatch[1]!, inlineMatch[2]!)
    : separateFlag !== null && allowsColonInGitLogValue(separateFlag, word)
  if (!colonAllowed && word.includes(':')) {
    return true
  }
  return (
    word.startsWith('/') ||
    word.startsWith('\\\\') ||
    /^[A-Za-z]:/.test(word) ||
    word === '~' ||
    word.startsWith('~/') ||
    word.startsWith('~\\') ||
    /(?:^|[\\/]|:[\\/]?)\.\.(?:$|[\\/])/.test(word) ||
    isSensitiveWorkspaceSecretPath(word)
  )
}

/** Arguments that make an otherwise-read command write, run something, or send something. */
const REFUSED_ARGUMENTS: Record<
  string,
  (word: string, index: number, allArgs: readonly string[], subcommand: string | undefined) => boolean
> = {
  // Joining a channel, saving a downloaded file, showing a Connect card, and reaching another Orca.
  orca: (word) =>
    /^--(join|download|out|offer)/.test(word) ||
    CLI_GLOBAL_VALUE_FLAGS.some((flag) => word === `--${flag}` || word.startsWith(`--${flag}=`)),
  // Bundled short flags (`-iXPOST`, `-if`, `-ofile`) count: reject write/request/output/download/watch flags.
  gh: (word) =>
    /^--(method|input|field|raw-field|output|out|file|dir|clobber|download|archive|watch|hostname)(?:=|$)/.test(
      word
    ) || /^-[^-]*[XfFoD]/.test(word),
  // Output files, external programs, repo redirection, outside-workspace paths, object/pathspec colon syntax, and sensitive files.
  git: isRefusedGitArgument
}

const REFUSED_LOOK_AROUND_GIT_LOG_FLAG_RE =
  /^(?:-[^-]*[puUWmL]|--(?:patch|patch-with-stat|patch-with-raw|unified|word-diff|cc|function-context|raw|full-diff|pickaxe-all)(?:=|$)|-[SG])/

/** The only repo values gh may take: `owner/repo`, or `github.com/owner/repo`. */
const GITHUB_REPO = /^(?:github\.com\/)?[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
/** The only URLs gh may take. */
const GITHUB_URL = /^https:\/\/github\.com\//
const GH_REPO_VIEW_VALUE_FLAGS = new Set([
  '-b', '--branch', '-q', '--jq', '-t', '--template', '--json', '-R', '--repo'
])

/** gh reads only github.com, by allow-list: any other repo or URL is a host gh would contact. */
function ghStaysOnGitHub(args: readonly string[], subPath: readonly string[]): boolean {
  return args.every((word, index) => {
    const previous = args[index - 1]
    if ((word === '-R' || word === '--repo') && args[index + 1] === undefined) {
      return false
    }
    if (previous === '-R' || previous === '--repo') {
      return GITHUB_REPO.test(word)
    }
    if (word.startsWith('--repo=')) {
      return GITHUB_REPO.test(word.slice('--repo='.length))
    }
    // `--web`/`--web=<bool>` opens a browser on the owner's machine; `-Rhost/o/r` or a bundle hides a value.
    if (
      word === '--web' ||
      word.startsWith('--web=') ||
      (/^-[^-]*[Rw]/.test(word) && word !== '-R')
    ) {
      return false
    }
    // `gh repo view [HOST/]OWNER/REPO` accepts a positional host without `-R`, including after `--`.
    if (
      subPath[0] === 'repo' &&
      !word.startsWith('-') &&
      !GH_REPO_VIEW_VALUE_FLAGS.has(previous ?? '') &&
      (word.includes('/') || word.includes(':')) &&
      !word.includes('://') &&
      !GITHUB_REPO.test(word)
    ) {
      return false
    }
    return !word.includes('://') || GITHUB_URL.test(word)
  })
}

/** `git branch` only lists: with these, or none. */
const GIT_BRANCH_LISTING: ReadonlySet<string> = new Set(['-a', '-r', '--all', '--remotes'])

function notARead(what: string): string {
  return `Looking around can only read: ${what}. Suggest this as a next step instead.`
}

/** The words the CLI reads as the command path, as its parser does: a flag that isn't boolean takes
 *  the next word as its value, so `--bot open` names a bot while `--json open` is still `open`. */
function cliPositionalWords(args: readonly string[]): string[] {
  const positional: string[] = []
  for (let index = 0; index < args.length; index++) {
    const word = args[index]
    if (!word.startsWith('--')) {
      positional.push(word)
    } else if (
      !word.includes('=') &&
      !CLI_BOOLEAN_FLAGS.has(word.slice(2)) &&
      index + 1 < args.length &&
      !args[index + 1].startsWith('--')
    ) {
      index++
    }
  }
  return positional
}

/** Why one part of a chain is not a read the run may make, or null when it is. */
function partRefusal(part: string, shell: LookAroundShell): string | null {
  const inner = withCanonicalCli(part.replace(TRAILING_REDIRECT[shell], ''), shell)
  const parsed = words(inner)
  if (!parsed) {
    return shellSyntaxRefusal(inner)
  }
  const wordRefusal =
    (shell === 'powershell' ? powerShellWordRefusal(parsed) : null) ??
    (shell === 'powershell' || process.platform === 'win32'
      ? windowsLauncherWordRefusal(parsed)
      : null)
  if (wordRefusal !== null) {
    return wordRefusal
  }
  if (parsed.length === 0) {
    return notARead('an empty command runs nothing')
  }
  const [program, ...rest] = parsed.map((word) => word.text)
  if (program === 'orca' && asksForCliHelp(rest)) {
    return null
  }
  // A bare name, so PATH picks the real program, not `./gh` or `node_modules/.bin/git`; an
  // environment assignment (`FOO=1 gh`) is no name at all.
  const allowed = Object.hasOwn(READ_COMMANDS, program) ? READ_COMMANDS[program] : undefined
  const path = allowed?.find((candidate) => candidate.every((word, index) => rest[index] === word))
  if (!path) {
    const end = rest.findIndex((word) => !/^[a-z][a-z-]*$/.test(word))
    const subcommand = rest.slice(0, Math.min(3, end === -1 ? 3 : end))
    return notARead(`"${[program, ...subcommand].join(' ')}" isn't a read`)
  }
  const name = [program, ...path].join(' ')
  const args = rest.slice(path.length)
  const refused = args.find((word, index) => REFUSED_ARGUMENTS[program]?.(word, index, args, path[0]) === true)
  if (refused !== undefined) {
    return notARead(`"${refused}" makes "${name}" more than a read`)
  }
  if (READS_ONLY_ALONE.has(name) && cliPositionalWords(args).length > 0) {
    return notARead(`"${name}" only lists when it stands alone`)
  }
  if (name === 'orca bot chats' && cliPositionalWords(args).includes('open')) {
    return notARead('"orca bot chats open" changes which tabs are open')
  }
  if (program === 'gh' && !ghStaysOnGitHub(args, path)) {
    return notARead(`"${name}" may only read github.com, without --web`)
  }
  if (path[0] === 'branch' && !args.every((word) => GIT_BRANCH_LISTING.has(word))) {
    return notARead('"git branch" may only list branches')
  }
  if (program === 'git' && path[0] === 'log') {
    const contentFlag = args.find((word) => REFUSED_LOOK_AROUND_GIT_LOG_FLAG_RE.test(word))
    if (contentFlag !== undefined) {
      return notARead(`"${contentFlag}" makes "${name}" emit file content`)
    }
  }
  return null
}

/** Why a shell command is not reads the run may make, or null when it is: each part of a chain is
 *  held to the same rules, and one refused part refuses the whole command. */
export function lookAroundCommandRefusal(
  command: string,
  shell: LookAroundShell = 'bash'
): string | null {
  const unwrapped = shell === 'bash' ? unwrapShell(command) : trimBlanks(command)
  const characters = characterRefusal(unwrapped)
  if (characters !== null) {
    return characters
  }
  const parts = chainParts(unwrapped)
  for (const part of parts) {
    const refusal = partRefusal(part, shell)
    if (refusal !== null) {
      return parts.length > 1 ? `${refusal} Refused part: ${part || '(empty)'}` : refusal
    }
  }
  return null
}

/** Whether a shell command is reads the run may make. */
export function lookAroundCommandAllowed(
  command: string,
  shell: LookAroundShell = 'bash'
): boolean {
  return lookAroundCommandRefusal(command, shell) === null
}

export {
  codexCommandShells,
  LOOK_AROUND_DISALLOWED_TOOLS,
  lookAroundConnectorVerbAllowed,
  lookAroundShellDecision,
  lookAroundToolDecision,
  type LookAroundToolDecision
} from './bot-look-around-tool-decisions'
