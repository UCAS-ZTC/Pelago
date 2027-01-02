// Recursive case-insensitive Git negative pathspecs & strict external-trigger `git log` metadata allowlist (R2-02).
import { PELAGO_DATA_DIR_GLOBS } from '../../shared/app-lifecycle/pelago-data-places'
import { hasShortNameSegment, hasUnsafeWindowsSegment } from './pelago-direct-plain-read'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-path-sandbox'

const EXTERNAL_LOG_BOOL_FLAGS = new Set([
  '--oneline',
  '--stat',
  '--name-only',
  '--name-status',
  '--graph',
  '--decorate',
  '--no-decorate',
  '--abbrev-commit',
  '--all',
  '--branches',
  '--tags',
  '--first-parent',
  '--merges',
  '--no-merges',
  '--reverse'
])
const EXTERNAL_LOG_VALUE_FLAGS = new Set([
  '--since',
  '--after',
  '--until',
  '--before',
  '--author',
  '--committer',
  '--grep'
])
const EXTERNAL_LOG_SAFE_PRETTY = new Set(['oneline', 'short', 'medium', 'reference'])
const EXTERNAL_LOG_SAFE_DECORATE = new Set(['short', 'full', 'auto', 'no'])
const EXTERNAL_LOG_SAFE_DATE = new Set([
  'short',
  'iso',
  'iso-strict',
  'rfc',
  'relative',
  'local',
  'human',
  'unix',
  'default'
])
const SAFE_POS_COUNT_RE = /^[1-9]\d{0,3}$/
const SHORT_NUM_LIMIT_RE = /^-[1-9]\d{0,3}$/
const SHORT_N_ATTACHED_RE = /^-n[1-9]\d{0,3}$/

const FORBIDDEN_GIT_FLAGS = new Set([
  '-c',
  '-C',
  '--git-dir',
  '--work-tree',
  '--exec-path',
  '--upload-pack',
  '--receive-pack',
  '--namespace',
  '--config-env',
  '--attr-source',
  '--super-prefix',
  '--bare',
  '--paginate',
  '--open-files-in-pager',
  '--literal-pathspecs',
  '--glob-pathspecs',
  '--noglob-pathspecs',
  '--icase-pathspecs',
  '--submodule',
  '--no-index',
  '--ext-diff',
  '--textconv',
  '--output',
  '--orderfile',
  '-o',
  '-D',
  '-d',
  '-m',
  '-M',
  '-f',
  '--force',
  '--delete',
  '--move',
  '--copy',
  '--set-upstream-to',
  '--unset-upstream'
])

const FORBIDDEN_LONG_GIT_FLAGS = [...FORBIDDEN_GIT_FLAGS].filter((f) => f.startsWith('--'))

/** Recursive, case-insensitive Git negative pathspecs covering root and nested sensitive credential files. */
export const READONLY_GIT_NEGATIVE_PATHSPECS: readonly string[] = [
  ':(exclude,glob,icase)**/.env',
  ':(exclude,glob,icase)**/.env.*',
  ':(exclude,glob,icase)**/*.env',
  ':(exclude,glob,icase)**/.envrc',
  ':(exclude,glob,icase)**/.npmrc',
  ':(exclude,glob,icase)**/.pypirc',
  ':(exclude,glob,icase)**/.netrc',
  ':(exclude,glob,icase)**/.pgpass',
  ':(exclude,glob,icase)**/.gitconfig',
  ':(exclude,glob,icase)**/.git-credentials',
  ':(exclude,glob,icase)**/.git/config',
  ':(exclude,glob,icase)**/.git/FETCH_HEAD',
  ...PELAGO_DATA_DIR_GLOBS.map((name) => `:(exclude,glob,icase)**/${name}/**`),
  ':(exclude,glob,icase)**/.ssh/**',
  ':(exclude,glob,icase)**/.aws/**',
  ':(exclude,glob,icase)**/.kube/**',
  ':(exclude,glob,icase)**/.docker/**',
  ':(exclude,glob,icase)**/.gnupg/**',
  ':(exclude,glob,icase)**/id_rsa*',
  ':(exclude,glob,icase)**/id_ed25519*',
  ':(exclude,glob,icase)**/id_ecdsa*',
  ':(exclude,glob,icase)**/id_dsa*',
  ':(exclude,glob,icase)**/bot-tool-credentials*',
  ':(exclude,glob,icase)**/pelago-credential-vault*',
  ':(exclude,glob,icase)**/pelago-model-fabric-keys*',
  ':(exclude,glob,icase)**/pelago-web-search-keys*',
  ':(exclude,glob,icase)**/pelago-im-bridge-keys*',
  ':(exclude,glob,icase)**/pelago-a2a-keys*',
  ':(exclude,glob,icase)**/*.pem',
  ':(exclude,glob,icase)**/*.key',
  ':(exclude,glob,icase)**/*.p12',
  ':(exclude,glob,icase)**/*.pfx',
  ':(exclude,glob,icase)**/*.p8',
  ':(exclude,glob,icase)**/*.ppk',
  ':(exclude,glob,icase)**/*.jks',
  ':(exclude,glob,icase)**/*.keystore',
  ':(exclude,glob,icase)**/*.kdbx',
  ':(exclude,glob,icase)**/*.enc',
  ':(exclude,glob,icase)**/*.enc.bak',
  ':(exclude,glob,icase)**/*.db',
  ':(exclude,glob,icase)**/*.sqlite*'
]

function hasUnsafePathCandidate(candidate: string): boolean {
  if (!candidate) {
    return false
  }
  if (
    candidate === '..' ||
    candidate.startsWith('../') ||
    candidate.startsWith('..\\') ||
    candidate.includes('/..') ||
    candidate.includes('\\..') ||
    candidate.startsWith('/') ||
    candidate.startsWith('\\') ||
    candidate.startsWith('~') ||
    /^[a-zA-Z]:/.test(candidate)
  ) {
    return true
  }
  return isSensitiveWorkspaceSecretPath(candidate)
}

export function isUnsafeGitArg(arg: string, wasQuoted = false): boolean {
  if (/[|&;<>`$(){}\r\n]/.test(arg) || /:\(/.test(arg) || /\^\{/.test(arg)) {
    return true
  }
  // Reject PowerShell splatting (`@args`) and stop-parsing (`--%`) when unquoted.
  if (!wasQuoted && (/^@[A-Za-z_]/.test(arg) || arg === '--%')) {
    return true
  }
  const flagName = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg
  if (FORBIDDEN_GIT_FLAGS.has(flagName)) {
    return true
  }
  if (
    flagName.startsWith('--') &&
    flagName.length >= 4 &&
    FORBIDDEN_LONG_GIT_FLAGS.some((forbidden) => forbidden.startsWith(flagName))
  ) {
    return true
  }
  if (arg.startsWith('-C') || arg.startsWith('-c') || /^-[^-]*[oO]/.test(arg)) {
    return true
  }
  if (hasUnsafePathCandidate(arg)) {
    return true
  }
  for (let idx = arg.indexOf(':'); idx !== -1; idx = arg.indexOf(':', idx + 1)) {
    const afterColon = arg.slice(idx + 1)
    if (hasUnsafePathCandidate(afterColon) || hasShortNameSegment(afterColon.replaceAll('\\', '/'))) {
      return true
    }
  }
  return false
}

/** Rejects Windows 8.3 short names, trailing dots/spaces, and reserved device names on Git pathspecs after `--`. */
export function isUnsafeGitPathspec(arg: string): boolean {
  const slashed = arg.replaceAll('\\', '/')
  return hasShortNameSegment(slashed) || hasUnsafeWindowsSegment(slashed.replace(/\/+$/, ''))
}

/** Strict metadata-only allowlist for `git log` on external/untrusted triggers (`actsForOwner === false`). */
export function isAllowedExternalGitLogArgs(rest: readonly string[]): boolean {
  let afterDoubleDash = false
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    if (isUnsafeGitArg(arg)) {
      return false
    }
    if (afterDoubleDash) {
      if (arg.includes(':')) {
        return false
      }
      continue
    }
    if (arg === '--') {
      afterDoubleDash = true
      continue
    }
    if (!arg.startsWith('-')) {
      if (arg.includes(':')) {
        return false
      }
      continue
    }
    if (EXTERNAL_LOG_BOOL_FLAGS.has(arg) || SHORT_NUM_LIMIT_RE.test(arg) || SHORT_N_ATTACHED_RE.test(arg)) {
      continue
    }
    if (arg === '-n' || arg === '--max-count') {
      const next = rest[i + 1]
      if (!next || !SAFE_POS_COUNT_RE.test(next)) {
        return false
      }
      i += 1
      continue
    }
    if (arg.startsWith('--max-count=')) {
      if (!SAFE_POS_COUNT_RE.test(arg.slice('--max-count='.length))) {
        return false
      }
      continue
    }
    if (arg.startsWith('--pretty=')) {
      if (!EXTERNAL_LOG_SAFE_PRETTY.has(arg.slice('--pretty='.length))) {
        return false
      }
      continue
    }
    if (arg.startsWith('--decorate=')) {
      if (!EXTERNAL_LOG_SAFE_DECORATE.has(arg.slice('--decorate='.length))) {
        return false
      }
      continue
    }
    if (arg.startsWith('--date=')) {
      if (!EXTERNAL_LOG_SAFE_DATE.has(arg.slice('--date='.length))) {
        return false
      }
      continue
    }
    const eq = arg.indexOf('=')
    if (eq > 0) {
      const flag = arg.slice(0, eq)
      const val = arg.slice(eq + 1)
      if (EXTERNAL_LOG_VALUE_FLAGS.has(flag) && val.length > 0) {
        continue
      }
      return false
    }
    if (EXTERNAL_LOG_VALUE_FLAGS.has(arg)) {
      const next = rest[i + 1]
      if (!next || next.startsWith('-') || isUnsafeGitArg(next)) {
        return false
      }
      i += 1
      continue
    }
    return false
  }
  return true
}
