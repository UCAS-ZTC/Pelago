// Strict positive-allowlist parser & direct zero-shell argv builder for safe local-branch `git commit` commands.
import { isPelagoDataDirName } from '../../shared/app-lifecycle/pelago-data-places'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import type { GovernedParsedToken } from './pelago-direct-worker-command'

// Rejects control/BiDi chars, wildcards, shell metacharacters, `:` (git pathspec/drive), `@` (PowerShell splat),
// while safely allowing Unicode (e.g. Chinese) relative file paths.
const UNSAFE_REL_PATH_CHAR_RE = /[\p{Cc}\p{Cf}<>|&;$`"'*?{}():@]/u
const PROTECTED_SEGMENT_RE = /^(?:\.git|\.env(?:\..+)?)$/i
const isProtectedSegment = (seg: string): boolean =>
  PROTECTED_SEGMENT_RE.test(seg) || isPelagoDataDirName(seg)
const SAFE_GIT_ADD_FLAGS = new Set(['-A', '--all', '-u', '--update'])
const SAFE_GIT_COMMIT_BOOL_FLAGS = new Set([
  '-a',
  '--all',
  '-s',
  '--signoff',
  '--allow-empty',
  '--no-gpg-sign',
  '-o',
  '--only',
  '-i',
  '--include',
  '-v',
  '--verbose',
  '-q',
  '--quiet'
])

function isUnsafeUnquotedShellToken(tok: GovernedParsedToken): boolean {
  if (tok.wasQuoted) {
    return false
  }
  return tok.text.startsWith('@') || tok.text === '--%'
}

export function isSafeGitRelativePathToken(tok: GovernedParsedToken): boolean {
  if (isUnsafeUnquotedShellToken(tok)) {
    return false
  }
  const raw = tok.text.replaceAll('\\', '/')
  if (!raw || raw.length > 260) {
    return false
  }
  if (
    raw.startsWith('-') ||
    raw.startsWith('/') ||
    raw.startsWith('~') ||
    UNSAFE_REL_PATH_CHAR_RE.test(raw)
  ) {
    return false
  }
  const segments = raw.split('/').filter((s) => s.length > 0)
  for (const seg of segments) {
    // Strip Windows NTFS trailing dots/spaces before checking reserved/protected names.
    const ntfsNorm = seg.replace(/[. ]+$/g, '')
    if (seg === '..' || ntfsNorm === '..' || isProtectedSegment(seg) || isProtectedSegment(ntfsNorm)) {
      return false
    }
  }
  return true
}

/** Validates `git add <safe-flags-and-relative-paths>` tokens (tokens start AFTER `git add`). */
export function matchSafeGitAddArgs(args: readonly GovernedParsedToken[]): boolean {
  if (args.length === 0) {
    return false
  }
  let seenDoubleDash = false
  let hasTargetOrAll = false
  for (const arg of args) {
    if (isUnsafeUnquotedShellToken(arg)) {
      return false
    }
    if (seenDoubleDash) {
      if (!isSafeGitRelativePathToken(arg)) {
        return false
      }
      hasTargetOrAll = true
      continue
    }
    if (!arg.wasQuoted && arg.text === '--') {
      seenDoubleDash = true
      continue
    }
    if (!arg.wasQuoted && SAFE_GIT_ADD_FLAGS.has(arg.text)) {
      hasTargetOrAll = true
      continue
    }
    if (isSafeGitRelativePathToken(arg)) {
      hasTargetOrAll = true
      continue
    }
    return false
  }
  return hasTargetOrAll
}

/**
 * Validates `git commit <safe-local-commit-args>` tokens (tokens start AFTER `git commit`).
 * Explicitly forbids `--amend`, `--fixup`, `--squash`, `-F`/`--file`, `-C`/`-c`, `-t`, `--no-verify`/`-n`,
 * `-S`/`--gpg-sign`, `-e`/`--edit`, `--no-edit`, `--interactive`, `-p`/`--patch`, `@splat`, `:/`, and protected paths.
 */
export function matchSafeGitCommitArgs(args: readonly GovernedParsedToken[]): boolean {
  if (args.length === 0) {
    return false
  }
  let hasMessage = false
  let seenDoubleDash = false
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!
    const tok = arg.text
    if (isUnsafeUnquotedShellToken(arg)) {
      return false
    }
    if (seenDoubleDash) {
      if (!isSafeGitRelativePathToken(arg)) {
        return false
      }
      continue
    }
    if (!arg.wasQuoted && tok === '--') {
      seenDoubleDash = true
      continue
    }
    if (!arg.wasQuoted && (tok === '-m' || tok === '--message' || tok === '-am')) {
      const next = args[i + 1]
      if (
        !next ||
        !next.text.trim() ||
        isUnsafeUnquotedShellToken(next) ||
        (!next.wasQuoted && next.text.startsWith('-'))
      ) {
        return false
      }
      hasMessage = true
      i += 1
      continue
    }
    if (
      tok.startsWith('--message=') &&
      (!arg.wasQuoted || (arg.firstQuoteOffset ?? 0) >= '--message='.length)
    ) {
      if (!tok.slice('--message='.length).trim()) {
        return false
      }
      hasMessage = true
      continue
    }
    if (!arg.wasQuoted && tok.startsWith('-m') && tok.length > 2) {
      if (!tok.slice(2).trim()) {
        return false
      }
      hasMessage = true
      continue
    }
    if (!arg.wasQuoted && tok.startsWith('-am') && tok.length > 3) {
      if (!tok.slice(3).trim()) {
        return false
      }
      hasMessage = true
      continue
    }
    if (!arg.wasQuoted && SAFE_GIT_COMMIT_BOOL_FLAGS.has(tok)) {
      continue
    }
    if (isSafeGitRelativePathToken(arg)) {
      continue
    }
    return false
  }
  return hasMessage
}

/**
 * Splits ONLY a single unquoted `&&` between two commands (rejecting single `&`, `||`, `;`, `|`, newlines, etc.).
 */
export function splitStrictTwoCommandAndChain(raw: string): [string, string] | null {
  if (!raw || /[\r\n]/.test(raw)) {
    return null
  }
  let quote: '"' | "'" | null = null
  let splitIndex = -1
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (quote === "'") {
      if (ch === "'") {
        quote = null
      }
      continue
    }
    if (quote === '"') {
      if (ch === '\\' && i + 1 < raw.length) {
        i += 1
        continue
      }
      if (ch === '"') {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '\\' && i + 1 < raw.length) {
      i += 1
      continue
    }
    if (ch === '&' && raw[i + 1] === '&') {
      if (splitIndex !== -1 || raw[i + 2] === '&') {
        return null
      }
      splitIndex = i
      i += 1
    }
  }
  if (quote !== null || splitIndex <= 0) {
    return null
  }
  const left = raw.slice(0, splitIndex).trim()
  const right = raw.slice(splitIndex + 2).trim()
  return left && right ? [left, right] : null
}

function isGitBinaryToken(tok: GovernedParsedToken | undefined): boolean {
  if (!tok || tok.wasQuoted) {
    return false
  }
  const lower = tok.text.toLowerCase()
  return lower === 'git' || lower === 'git.exe'
}

/**
 * Parses a validated safe local-branch commit command into direct `git` argv steps (zero-shell execution,
 * immune to PowerShell 5.1 `&&` incompatibilities and shell metacharacter/@splat expansion).
 */
export function parseSafeLocalGitCommitCommandSteps(command: string): string[][] | null {
  const single = tokenizeStrictSingleCommand(command)
  if (single) {
    if (!isGitBinaryToken(single[0]) || single[1]?.wasQuoted || single[1]?.text !== 'commit') {
      return null
    }
    const commitArgs = single.slice(2)
    return matchSafeGitCommitArgs(commitArgs) ? [['commit', ...commitArgs.map((t) => t.text)]] : null
  }
  const pair = splitStrictTwoCommandAndChain(command)
  if (!pair) {
    return null
  }
  const left = tokenizeStrictSingleCommand(pair[0])
  const right = tokenizeStrictSingleCommand(pair[1])
  if (!left || !right) {
    return null
  }
  if (!isGitBinaryToken(left[0]) || left[1]?.wasQuoted || left[1]?.text !== 'add') {
    return null
  }
  if (!isGitBinaryToken(right[0]) || right[1]?.wasQuoted || right[1]?.text !== 'commit') {
    return null
  }
  const addArgs = left.slice(2)
  const commitArgs = right.slice(2)
  if (!matchSafeGitAddArgs(addArgs) || !matchSafeGitCommitArgs(commitArgs)) {
    return null
  }
  return [
    ['add', ...addArgs.map((t) => t.text)],
    ['commit', ...commitArgs.map((t) => t.text)]
  ]
}

export function isSafeLocalGitCommitCommand(command: string): boolean {
  return parseSafeLocalGitCommitCommandSteps(command) !== null
}
