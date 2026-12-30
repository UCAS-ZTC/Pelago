// Strict per-subcommand validators for read-only git queries (`rev-list`, `shortlog`, `describe`, `tag`).
import { isUnsafeGitArg } from './pelago-direct-readonly-git-rules'
import {
  extractGitLogFormatBody,
  gitUrlHasCredentials,
  isSafeGitLogFormatValue,
  isSafeGitRevOrRange
} from './pelago-direct-readonly-git-format'

export { extractGitLogFormatBody, gitUrlHasCredentials, isSafeGitLogFormatValue }

const SAFE_POS_INT_RE = /^[1-9]\d{0,4}$/

const REV_LIST_BOOL_FLAGS = new Set([
  '--count',
  '--no-merges',
  '--merges',
  '--first-parent',
  '--all',
  '--branches',
  '--tags',
  '--left-right',
  '--reverse',
  '--ancestry-path'
])
const REV_LIST_VALUE_FLAGS = new Set([
  '--since',
  '--after',
  '--until',
  '--before',
  '--author',
  '--committer',
  '--grep'
])

/** Strict validator for `git rev-list --count ...` queries. */
export function isReadOnlyGitRevListArgs(rest: readonly string[]): boolean {
  if (!rest.includes('--count')) {
    return false
  }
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
      if (!isSafeGitRevOrRange(arg)) {
        return false
      }
      continue
    }
    if (REV_LIST_BOOL_FLAGS.has(arg)) {
      continue
    }
    if (arg === '-n' || arg === '--max-count') {
      const next = rest[i + 1]
      if (!next || !SAFE_POS_INT_RE.test(next)) {
        return false
      }
      i += 1
      continue
    }
    if (arg.startsWith('--max-count=')) {
      if (!SAFE_POS_INT_RE.test(arg.slice('--max-count='.length))) {
        return false
      }
      continue
    }
    const eq = arg.indexOf('=')
    if (eq > 0) {
      const flag = arg.slice(0, eq)
      const val = arg.slice(eq + 1)
      if (REV_LIST_VALUE_FLAGS.has(flag) && val.length > 0) {
        continue
      }
      return false
    }
    if (REV_LIST_VALUE_FLAGS.has(arg)) {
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

const SHORTLOG_BOOL_FLAGS = new Set([
  '-s',
  '--summary',
  '-n',
  '--numbered',
  '-e',
  '--email',
  '-c',
  '--committer',
  '--no-merges',
  '--merges',
  '--first-parent',
  '--all',
  '--branches',
  '--tags'
])
const SHORTLOG_SHORT_BUNDLE_RE = /^-[snec]{1,4}$/

/** Strict validator for `git shortlog -s/-sn ...` summary queries. */
export function isReadOnlyGitShortlogArgs(rest: readonly string[]): boolean {
  let hasSummary = false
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
      if (!isSafeGitRevOrRange(arg)) {
        return false
      }
      continue
    }
    if (arg === '-s' || arg === '--summary' || (SHORTLOG_SHORT_BUNDLE_RE.test(arg) && arg.includes('s'))) {
      hasSummary = true
      continue
    }
    if (SHORTLOG_BOOL_FLAGS.has(arg) || SHORTLOG_SHORT_BUNDLE_RE.test(arg)) {
      continue
    }
    const eq = arg.indexOf('=')
    if (eq > 0) {
      const flag = arg.slice(0, eq)
      const val = arg.slice(eq + 1)
      if (REV_LIST_VALUE_FLAGS.has(flag) && val.length > 0) {
        continue
      }
      return false
    }
    if (REV_LIST_VALUE_FLAGS.has(arg)) {
      const next = rest[i + 1]
      if (!next || next.startsWith('-') || isUnsafeGitArg(next)) {
        return false
      }
      i += 1
      continue
    }
    return false
  }
  return hasSummary
}

const DESCRIBE_BOOL_FLAGS = new Set([
  '--tags',
  '--always',
  '--long',
  '--exact-match',
  '--first-parent',
  '--all',
  '--contains',
  '--dirty'
])
const SAFE_DESCRIBE_MATCH_RE = /^[A-Za-z0-9._*?/-]{1,64}$/

/** Strict validator for read-only `git describe` queries. */
export function isReadOnlyGitDescribeArgs(rest: readonly string[]): boolean {
  let revCount = 0
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    if (isUnsafeGitArg(arg)) {
      return false
    }
    if (!arg.startsWith('-')) {
      if (revCount > 0 || !isSafeGitRevOrRange(arg)) {
        return false
      }
      revCount += 1
      continue
    }
    if (DESCRIBE_BOOL_FLAGS.has(arg)) {
      continue
    }
    if (arg === '--abbrev' || arg === '--candidates') {
      const next = rest[i + 1]
      if (!next || !/^\d{1,3}$/.test(next)) {
        return false
      }
      i += 1
      continue
    }
    if (/^--(?:abbrev|candidates)=\d{1,3}$/.test(arg)) {
      continue
    }
    if (arg === '--match') {
      const next = rest[i + 1]
      if (!next || !SAFE_DESCRIBE_MATCH_RE.test(next)) {
        return false
      }
      i += 1
      continue
    }
    if (arg.startsWith('--match=') && SAFE_DESCRIBE_MATCH_RE.test(arg.slice('--match='.length))) {
      continue
    }
    if (arg.startsWith('--dirty=') && /^[A-Za-z0-9._-]{1,24}$/.test(arg.slice('--dirty='.length))) {
      continue
    }
    return false
  }
  return true
}

const TAG_LIST_BOOL_FLAGS = new Set(['-l', '--list', '-n', '-i', '--ignore-case'])
const TAG_LIST_FILTER_FLAGS = new Set(['--merged', '--no-merged', '--contains', '--no-contains', '--points-at'])
const SAFE_TAG_SORT_RE = /^-?[A-Za-z0-9.:_-]{1,40}$/
const SAFE_TAG_PATTERN_RE = /^[A-Za-z0-9._*?/-]{1,80}$/

/** Strict validator for read-only `git tag -l` / `git tag --list` queries (never creates/deletes tags). */
export function isReadOnlyGitTagArgs(rest: readonly string[]): boolean {
  let hasList = false
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    if (isUnsafeGitArg(arg)) {
      return false
    }
    if (!arg.startsWith('-')) {
      if (!SAFE_TAG_PATTERN_RE.test(arg) || arg.includes('..')) {
        return false
      }
      continue
    }
    if (arg === '-l' || arg === '--list') {
      hasList = true
      continue
    }
    if (TAG_LIST_BOOL_FLAGS.has(arg) || /^-n\d{1,3}$/.test(arg)) {
      continue
    }
    if (arg === '--sort') {
      const next = rest[i + 1]
      if (!next || !SAFE_TAG_SORT_RE.test(next)) {
        return false
      }
      i += 1
      continue
    }
    if (arg.startsWith('--sort=') && SAFE_TAG_SORT_RE.test(arg.slice('--sort='.length))) {
      continue
    }
    if (TAG_LIST_FILTER_FLAGS.has(arg)) {
      const next = rest[i + 1]
      if (next && !next.startsWith('-')) {
        if (!isSafeGitRevOrRange(next)) {
          return false
        }
        i += 1
      }
      continue
    }
    const eq = arg.indexOf('=')
    if (eq > 0 && TAG_LIST_FILTER_FLAGS.has(arg.slice(0, eq)) && isSafeGitRevOrRange(arg.slice(eq + 1))) {
      continue
    }
    return false
  }
  return hasList
}
