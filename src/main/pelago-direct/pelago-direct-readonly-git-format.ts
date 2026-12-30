// Strict validators for `git log` custom format strings, safe rev/range tokens, and remote URL credentials.
import { isUnsafeGitArg } from './pelago-direct-readonly-git-rules'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

const SAFE_LOG_PLACEHOLDER_RE =
  /^(?:H|h|T|t|P|p|an|ae|ad|ar|at|ai|aI|as|ah|cn|ce|cd|cr|ct|ci|cI|cs|ch|d|D|S|e|s|f|b|B|N|n)(?![A-Za-z0-9_%])/
const CMD_ENV_VAR_RE = /%[A-Za-z0-9_]+%/
const UNSAFE_FORMAT_CHARS_RE = /[|&;<>`$(){}\r\n\\^!]/
const SAFE_REV_OR_RANGE_RE =
  /^[A-Za-z0-9._/~^-]+(?:\.{2,3}[A-Za-z0-9._/~^-]+)?$/

const SAFE_LOG_PRESET_FORMATS = new Set([
  'oneline',
  'short',
  'medium',
  'full',
  'fuller',
  'reference'
])

/** True when a `git log` `--format=` / `--pretty=format:` value emits commit metadata only and is cmd/shell safe. */
export function isSafeGitLogFormatValue(raw: string): boolean {
  if (!raw || raw.length > 128 || UNSAFE_FORMAT_CHARS_RE.test(raw) || CMD_ENV_VAR_RE.test(raw)) {
    return false
  }
  if (SAFE_LOG_PRESET_FORMATS.has(raw)) {
    return true
  }
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== '%') {
      continue
    }
    const rest = raw.slice(i + 1)
    const match = SAFE_LOG_PLACEHOLDER_RE.exec(rest)
    if (!match) {
      return false
    }
    i += match[0].length
  }
  return true
}

/** Extracts the format body when `arg` is a `git log` custom format switch; null otherwise. */
export function extractGitLogFormatBody(arg: string): string | null {
  if (arg.startsWith('--format=')) {
    return arg.slice('--format='.length)
  }
  if (arg.startsWith('--pretty=format:')) {
    return arg.slice('--pretty=format:'.length)
  }
  if (arg.startsWith('--pretty=tformat:')) {
    return arg.slice('--pretty=tformat:'.length)
  }
  return null
}

/** True when a positional Git rev or rev range is syntactically clean and carries no path/blob syntax. */
export function isSafeGitRevOrRange(arg: string): boolean {
  if (
    !arg ||
    arg.startsWith('-') ||
    arg.startsWith('/') ||
    arg.includes(':') ||
    arg === '..' ||
    arg === '...' ||
    arg.includes('/..') ||
    arg.includes('../') ||
    !SAFE_REV_OR_RANGE_RE.test(arg)
  ) {
    return false
  }
  return !isUnsafeGitArg(arg)
}

const SCHEME_URL_RE = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i
const SCP_SSH_RE = /^([^/\s:@][^/\s@]*?)@([A-Za-z0-9._-]+):/

/** True when a Git remote or `url.<base>.insteadOf` URL carries embedded credentials or tokens. */
export function gitUrlHasCredentials(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return false
  }
  if (containsOutboundSecret(trimmed)) {
    return true
  }
  const schemeMatch = SCHEME_URL_RE.exec(trimmed)
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase()
    const authority = schemeMatch[2] ?? ''
    if (!authority.includes('@')) {
      return false
    }
    if (scheme === 'ssh') {
      const atIdx = authority.lastIndexOf('@')
      const userInfo = authority.slice(0, atIdx)
      return userInfo.toLowerCase() !== 'git'
    }
    // For http(s)/ftp(s)/git/etc., ANY `@` in the authority can embed a username, password, or PAT.
    return true
  }
  if (trimmed.includes('@')) {
    const scp = SCP_SSH_RE.exec(trimmed)
    if (!scp) {
      return true
    }
    const user = scp[1]!
    if (user.length > 24 || /token|oauth|pass|secret|key|auth/i.test(user)) {
      return true
    }
  }
  return false
}
