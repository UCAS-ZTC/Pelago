// Strict per-program switch allowlists for shell look commands and Git content-emission detection.
import { withReadableDrivePaths } from '../pelago-direct/pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from '../pelago-direct/pelago-direct-command-tokenizer'
import { splitReadOnlyChain } from '../pelago-direct/pelago-direct-readonly-chain'
import {
  extractGitLogFormatBody,
  isSafeGitLogFormatValue
} from '../pelago-direct/pelago-direct-readonly-git-subcommands'
import type { GovernedParsedToken } from '../pelago-direct/pelago-direct-worker-command'

const ERROR_ACTIONS = new Set(['silentlycontinue', 'ignore', 'stop', 'continue'])
const PATH_TYPES = new Set(['leaf', 'container', 'any'])
const HASH_ALGS = new Set(['sha1', 'sha256', 'sha384', 'sha512', 'md5'])
const ENCODINGS = new Set(['utf8', 'utf8nobom', 'ascii', 'unicode', 'utf32', 'bigendianunicode', 'default', 'oem'])
const SMALL_INT_RE = /^\d{1,5}$/
const DEPTH_INT_RE = /^(?:[0-9]|1[0-9]|20)$/
const PS_FILTER_FLAGS = new Set(['-filter', '-include', '-exclude'])
const SAFE_PS_FILTER_PATTERN_RE = /^[\p{L}\p{N}._*?, -]{1,120}$/u

function isSafePsFilterPattern(value: string): boolean {
  return (
    SAFE_PS_FILTER_PATTERN_RE.test(value) &&
    !value.includes('..') &&
    !value.startsWith('-')
  )
}

/** Quotes simple unquoted glob tokens right after PowerShell `-Filter`/`-Include`/`-Exclude` (e.g. `-Filter *.md`). */
export function withSafePsFilterPatterns(command: string): string {
  if (!/^(?:get-childitem|gci|dir)(?:\.exe)?(?:\s|$)/i.test(command.trim())) {
    return command
  }
  return command.replace(
    /(\s-(?:filter|include|exclude)\s+)([\p{L}\p{N}._*?, -]*[*?][\p{L}\p{N}._*?,-]*)(?=\s|$)/giu,
    (_match, flag: string, pat: string) =>
      pat.includes('..') ? `${flag}${pat}` : `${flag}"${pat}"`
  )
}

const LS_SHORT_RE = /^-[aAlh1trSFd]+$/
const LS_LONG = new Set(['--all', '--almost-all', '--human-readable', '--reverse', '--directory', '--color=never'])
const DIR_FLAGS = new Set(['/b', '/w', '/a', '/a-d', '/ad', '/o', '/on', '/od', '/os', '-force', '-file', '-directory', '-name'])
// `-Recurse` shows names and sizes only, and PowerShell does not go through links with it unless `-FollowSymlink` is there.
const GCI_FLAGS = new Set(['-force', '-file', '-directory', '-name', '-hidden', '-recurse'])
const TREE_FLAGS = new Set(['-a', '-d', '-f', '-F', '--noreport', '/f', '/a'])
const GI_FLAGS = new Set(['-force'])
const RESOLVE_FLAGS = new Set(['-relative'])
const STAT_FLAGS = new Set(['-t', '--terse', '-x'])
const CAT_SHORT_RE = /^-[nbEsTvA]+$/
const CAT_LONG = new Set(['--number', '--number-nonblank', '--squeeze-blank', '--show-ends', '--show-tabs'])
const GC_BOOL = new Set(['-raw'])
const GC_NUM = new Set(['-totalcount', '-head', '-first', '-tail'])
const HEAD_TAIL_SHORT_RE = /^-(?:\d{1,5}|[nc]\d{1,5}|[qv]+)$/
const HEAD_TAIL_BOOL = new Set(['--quiet', '--silent', '--verbose'])
const HEAD_TAIL_NUM = new Set(['-n', '-c', '--lines', '--bytes'])
const WC_SHORT_RE = /^-[lwcmL]+$/
const WC_LONG = new Set(['--lines', '--words', '--bytes', '--chars', '--max-line-length'])
const PS_PATH_FLAGS = new Set(['-path', '-literalpath'])
const PS_ERROR_FLAGS = new Set(['-erroraction', '-ea'])

const PS_PROGRAMS = new Set([
  'dir', 'gci', 'get-childitem', 'gi', 'get-item', 'test-path', 'resolve-path',
  'gc', 'get-content', 'get-filehash', 'format-hex',
  'cd', 'chdir', 'set-location', 'sl', 'pushd', 'push-location'
])

function isSafeSwitch(
  program: string,
  tok: GovernedParsedToken,
  next: GovernedParsedToken | undefined
): { matched: true; consumeNext: boolean } | { matched: false } | null {
  if (tok.wasQuoted) {
    return { matched: false }
  }
  const raw = tok.text
  const low = raw.toLowerCase()
  const isSwitch = raw.startsWith('-') || (raw.startsWith('/') && /^\/[a-z][a-z-]*$/i.test(raw))
  if (!isSwitch) {
    return { matched: false }
  }
  if (PS_PROGRAMS.has(program)) {
    if (PS_PATH_FLAGS.has(low)) {
      return next ? { matched: true, consumeNext: false } : null
    }
    if (PS_ERROR_FLAGS.has(low)) {
      return next && !next.wasQuoted && ERROR_ACTIONS.has(next.text.toLowerCase())
        ? { matched: true, consumeNext: true }
        : null
    }
  }
  switch (program) {
    case 'ls':
      return LS_SHORT_RE.test(raw) || LS_LONG.has(low) ? { matched: true, consumeNext: false } : null
    case 'dir':
      if (low === '-depth') {
        return next && !next.wasQuoted && DEPTH_INT_RE.test(next.text) ? { matched: true, consumeNext: true } : null
      }
      if (PS_FILTER_FLAGS.has(low)) {
        return next && isSafePsFilterPattern(next.text) ? { matched: true, consumeNext: true } : null
      }
      return DIR_FLAGS.has(low) ? { matched: true, consumeNext: false } : null
    case 'gci':
    case 'get-childitem':
      if (low === '-depth') {
        return next && !next.wasQuoted && DEPTH_INT_RE.test(next.text) ? { matched: true, consumeNext: true } : null
      }
      if (PS_FILTER_FLAGS.has(low)) {
        return next && isSafePsFilterPattern(next.text) ? { matched: true, consumeNext: true } : null
      }
      return GCI_FLAGS.has(low) ? { matched: true, consumeNext: false } : null
    case 'tree':
      if (raw === '-L') {
        return next && !next.wasQuoted && DEPTH_INT_RE.test(next.text) ? { matched: true, consumeNext: true } : null
      }
      return TREE_FLAGS.has(raw) || TREE_FLAGS.has(low) ? { matched: true, consumeNext: false } : null
    case 'gi':
    case 'get-item':
      return GI_FLAGS.has(low) ? { matched: true, consumeNext: false } : null
    case 'test-path':
      if (low === '-pathtype') {
        return next && !next.wasQuoted && PATH_TYPES.has(next.text.toLowerCase())
          ? { matched: true, consumeNext: true }
          : null
      }
      return null
    case 'resolve-path':
      return RESOLVE_FLAGS.has(low) ? { matched: true, consumeNext: false } : null
    case 'stat':
      return STAT_FLAGS.has(low) ? { matched: true, consumeNext: false } : null
    case 'cat':
      return CAT_SHORT_RE.test(raw) || CAT_LONG.has(low) ? { matched: true, consumeNext: false } : null
    case 'type':
      return null
    case 'gc':
    case 'get-content':
      if (GC_BOOL.has(low)) {
        return { matched: true, consumeNext: false }
      }
      if (GC_NUM.has(low)) {
        return next && !next.wasQuoted && SMALL_INT_RE.test(next.text) ? { matched: true, consumeNext: true } : null
      }
      if (low === '-encoding') {
        return next && !next.wasQuoted && ENCODINGS.has(next.text.toLowerCase())
          ? { matched: true, consumeNext: true }
          : null
      }
      return null
    case 'head':
    case 'tail':
      if (HEAD_TAIL_SHORT_RE.test(raw) || HEAD_TAIL_BOOL.has(low)) {
        return { matched: true, consumeNext: false }
      }
      if (HEAD_TAIL_NUM.has(low)) {
        return next && !next.wasQuoted && SMALL_INT_RE.test(next.text) ? { matched: true, consumeNext: true } : null
      }
      if (/^--(?:lines|bytes)=\d{1,5}$/i.test(raw)) {
        return { matched: true, consumeNext: false }
      }
      return null
    case 'format-hex':
      return (low === '-count' || low === '-offset') && next && !next.wasQuoted && SMALL_INT_RE.test(next.text)
        ? { matched: true, consumeNext: true }
        : null
    case 'get-filehash':
      if (low === '-algorithm') {
        return next && !next.wasQuoted && HASH_ALGS.has(next.text.toLowerCase())
          ? { matched: true, consumeNext: true }
          : null
      }
      return null
    case 'wc':
      return WC_SHORT_RE.test(raw) || WC_LONG.has(low) ? { matched: true, consumeNext: false } : null
    case 'cd':
    case 'chdir':
      return low === '/d' ? { matched: true, consumeNext: false } : null
    case 'set-location':
    case 'sl':
    case 'pushd':
    case 'push-location':
      return null
    default:
      return null
  }
}

/** Extracts file/folder path words after validating every switch against the program's safe allowlist. */
export function extractLookPathWords(
  program: string,
  rest: readonly GovernedParsedToken[]
): string[] | null {
  const words: string[] = []
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i]!
    const res = isSafeSwitch(program, tok, rest[i + 1])
    if (res === null) {
      return null
    }
    if (res.matched) {
      if (res.consumeNext) {
        i += 1
      }
      continue
    }
    // `a.png, b.md`: the comma stays with the first name.
    for (const piece of tok.text.replace(/,$/, '').split(',')) {
      if (!piece || piece.startsWith('-')) {
        return null
      }
      words.push(piece)
    }
  }
  return words
}

const GIT_METADATA_ONLY_FLAGS = new Set(['--stat', '--shortstat', '--numstat', '--name-only', '--name-status'])
const GIT_DIRSTAT_FLAG_RE = /^--dirstat(?:=[a-z0-9,]+)?$/
const GIT_CONTENT_FLAG_RE =
  /^(?:-[puUWcm]|--patch(?:-[a-z-]+)?|--unified(?:=.*)?|-U\d*|--word-diff(?:[-=].*)?|--raw|--cc|--function-context|-L|-S.*|-G.*|--pickaxe(?:-[a-z-]+)?(?:=.*)?|--ext-diff|--textconv|-O.*|--orderfile(?:=.*)?|--format(?:=.*)?|--pretty=(?:format|tformat):.*|-[a-z0-9]*[puUW][a-z0-9]*)$/
const GIT_LOG_EXTRA_CONTENT_RE = /^-[a-z0-9]*[cm][a-z0-9]*$/
const SAFE_COMMIT_HEAD_RE = /^HEAD(?:[~^]\d*)*$/

function isGitMetadataOnlyFlag(arg: string): boolean {
  return GIT_METADATA_ONLY_FLAGS.has(arg) || GIT_DIRSTAT_FLAG_RE.test(arg)
}

function isSafeLogFormatArg(arg: string, next: string | undefined): { safe: boolean; consumeNext: boolean } {
  const inline = extractGitLogFormatBody(arg)
  if (inline !== null) {
    return { safe: isSafeGitLogFormatValue(inline), consumeNext: false }
  }
  if (arg === '--format' && next !== undefined) {
    return { safe: isSafeGitLogFormatValue(next), consumeNext: true }
  }
  return { safe: false, consumeNext: false }
}

const GIT_GLOBAL_VALUE_FLAGS = new Set([
  '-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix'
])
const GIT_GLOBAL_BOOL_FLAGS = new Set([
  '--no-pager', '-p', '--paginate', '--bare', '--no-replace-objects', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs'
])

function gitSubcommandAndRest(args: readonly string[]): { sub: string; rest: string[] } {
  let i = 0
  while (i < args.length) {
    const arg = args[i]!
    if (GIT_GLOBAL_VALUE_FLAGS.has(arg)) {
      i += 2
      continue
    }
    if (
      GIT_GLOBAL_BOOL_FLAGS.has(arg) ||
      arg.startsWith('-C') ||
      arg.startsWith('-c') ||
      /^--(?:git-dir|work-tree|namespace|config-env|attr-source|super-prefix|exec-path)=/.test(arg)
    ) {
      i += 1
      continue
    }
    break
  }
  return { sub: (args[i] ?? '').toLowerCase(), rest: args.slice(i + 1) }
}

/** True when a shell command invokes `git diff`, `git show`, or `git log` in any mode that can emit file content. */
export function showsGitFileContents(command: string): boolean {
  const chain = splitReadOnlyChain(command) ?? command.split(/;|&&|\|\||\r?\n/)
  const segments = chain.flatMap((part) => part.split('|'))
  for (const rawPart of segments) {
    const part = rawPart.trim().replace(/[ \t]+2>\s?(?:&1|\/dev\/null|\$null|nul)$/i, '').trim()
    if (!/^git(?:\.exe)?\s/i.test(part)) {
      continue
    }
    const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(part), {
      allowGitFormatQuotes: true
    })
    const args = tokens ? tokens.slice(1).map((t) => t.text) : part.split(/\s+/).slice(1)
    const { sub, rest } = gitSubcommandAndRest(args)
    if (sub === 'diff' || sub === 'show') {
      const ddIdx = rest.indexOf('--')
      const beforeDd = ddIdx === -1 ? rest : rest.slice(0, ddIdx)
      const hasMetadataOnly = beforeDd.some(isGitMetadataOnlyFlag)
      const hasContentFlag = beforeDd.some((arg) => GIT_CONTENT_FLAG_RE.test(arg))
      const hasColonSpec = beforeDd.some((arg) => !arg.startsWith('-') && arg.includes(':'))
      const hasNonHeadPositional = beforeDd.some(
        (arg) => !arg.startsWith('-') && !SAFE_COMMIT_HEAD_RE.test(arg)
      )
      // `git show --stat <blob_sha|blob_tag>` ignores `--stat` and prints the full blob plaintext;
      // only plain `HEAD` refs are guaranteed commits without inspecting git objects.
      const blobRisk = sub === 'show' && hasNonHeadPositional
      if (!hasMetadataOnly || hasContentFlag || hasColonSpec || blobRisk) {
        return true
      }
    } else if (sub === 'log') {
      const ddIdx = rest.indexOf('--')
      const beforeDd = ddIdx === -1 ? rest : rest.slice(0, ddIdx)
      for (let i = 0; i < beforeDd.length; i += 1) {
        const arg = beforeDd[i]!
        const safeFmt = isSafeLogFormatArg(arg, beforeDd[i + 1])
        if (safeFmt.safe) {
          if (safeFmt.consumeNext) {
            i += 1
          }
          continue
        }
        if (GIT_CONTENT_FLAG_RE.test(arg) || GIT_LOG_EXTRA_CONTENT_RE.test(arg)) {
          return true
        }
      }
    }
  }
  return false
}
