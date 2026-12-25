// Strict per-tool allowlist for non-destructive local verification & local-branch git commands inside isolated workers.
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import type { GovernedParsedToken } from './pelago-direct-worker-command'
import { matchSafeGitAddArgs, matchSafeGitCommitArgs } from './pelago-direct-git-commit-command'
export { isSensitiveWorkerBuildScriptPath } from './pelago-direct-worker-build-paths'

/** Returns true when a validated worker check command executes repository/project code (vs pure read/local git). */
export function isIsolatedWorkerTestExecutionCommand(rawCommand: string): boolean {
  const tokens = tokenizeStrictSingleCommand(rawCommand.trim())
  return Boolean(tokens && tokens.length > 0 && tokens[0]!.text !== 'git' && matchIsolatedWorkerCheckTokens(tokens))
}

const SAFE_NPM_SCRIPTS = new Set(['test', 'lint', 'typecheck', 'type-check', 'check', 'build', 'verify'])
const SAFE_GIT_STATUS_FLAGS = new Set(['--short', '-s', '--porcelain', '--branch', '-b'])
const SAFE_GIT_DIFF_FLAGS = new Set(['--stat', '--numstat', '--name-only', '--name-status', '--cached', '--staged', '--'])
const SAFE_GIT_LOG_FLAGS = new Set(['--oneline', '--stat', '--name-only'])
const SAFE_PYTEST_BOOL_FLAGS = new Set(['-q', '-v', '-vv', '-x', '--tb=short', '--tb=line'])
const FORBIDDEN_TRAVERSAL_RE = /(?:^|\/|\\)\.\.(?:$|\/|\\)/
const SAFE_REL_PATH_RE = /^[A-Za-z0-9._/\\-]+$/
const SAFE_IDENT_RE = /^[A-Za-z0-9._:-]{1,128}$/
const SAFE_GO_PKG_RE = /^\.(?:\/[A-Za-z0-9._-]+)*(?:\/\.\.\.)?$/
const SAFE_POS_INT_RE = /^[1-9]\d{0,2}$/

function isExternalOrUriPath(text: string): boolean {
  if (!text) {
    return true
  }
  const lower = text.toLowerCase()
  return (
    text.startsWith('/') ||
    text.startsWith('\\') ||
    text.startsWith('~') ||
    /^[A-Za-z]:/.test(text) ||
    lower.startsWith('file:') ||
    lower.startsWith('data:') ||
    FORBIDDEN_TRAVERSAL_RE.test(text)
  )
}

function hasUnsafeCheckToken(tok: GovernedParsedToken): boolean {
  const t = tok.text
  if (!t || (!tok.wasQuoted && (t.startsWith('@') || t === '--%')) || isExternalOrUriPath(t)) {
    return true
  }
  const eq = t.indexOf('=')
  return eq > 0 && isExternalOrUriPath(t.slice(eq + 1))
}

function isSafeRelativeFileArg(tok: GovernedParsedToken): boolean {
  return (
    !hasUnsafeCheckToken(tok) &&
    !tok.text.startsWith('-') &&
    SAFE_REL_PATH_RE.test(tok.text) &&
    tok.text.length <= 260
  )
}

function matchSafeGitTokens(rest: readonly GovernedParsedToken[]): boolean {
  const sub = rest[0]
  if (!sub || sub.wasQuoted) {
    return false
  }
  const args = rest.slice(1)
  if (sub.text === 'status') {
    return args.every((a) => !a.wasQuoted && SAFE_GIT_STATUS_FLAGS.has(a.text))
  }
  if (sub.text === 'rev-parse') {
    if (args.length === 1 && args[0]!.text === 'HEAD') {
      return true
    }
    return (
      args.length === 2 &&
      !args[0]!.wasQuoted &&
      (args[0]!.text === '--abbrev-ref' || args[0]!.text === '--short') &&
      args[1]!.text === 'HEAD'
    )
  }
  if (sub.text === 'branch') {
    return (
      args.length === 0 ||
      (args.length === 1 &&
        !args[0]!.wasQuoted &&
        (args[0]!.text === '--show-current' || args[0]!.text === '--list'))
    )
  }
  if (sub.text === 'diff') {
    let seenDoubleDash = false
    for (const a of args) {
      if (seenDoubleDash) {
        if (!isSafeRelativeFileArg(a)) {
          return false
        }
        continue
      }
      if (!a.wasQuoted && a.text === '--') {
        seenDoubleDash = true
        continue
      }
      if ((!a.wasQuoted && SAFE_GIT_DIFF_FLAGS.has(a.text)) || isSafeRelativeFileArg(a)) {
        continue
      }
      return false
    }
    return true
  }
  if (sub.text === 'log') {
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!
      if (!a.wasQuoted && (SAFE_GIT_LOG_FLAGS.has(a.text) || /^-[1-9]\d{0,2}$/.test(a.text))) {
        continue
      }
      if (!a.wasQuoted && a.text === '-n') {
        const count = args[i + 1]
        if (!count || count.wasQuoted || !SAFE_POS_INT_RE.test(count.text)) {
          return false
        }
        i += 1
        continue
      }
      return false
    }
    return true
  }
  if (sub.text === 'add') {
    return matchSafeGitAddArgs(args)
  }
  if (sub.text === 'commit') {
    return matchSafeGitCommitArgs(args)
  }
  return false
}

/**
 * Strict per-tool allowlist for non-destructive local verification & local-branch git commands
 * inside an active isolated git worktree worker (ZERO shell chaining, ZERO external paths, ZERO arbitrary flags).
 */
export function matchIsolatedWorkerCheckTokens(tokens: readonly GovernedParsedToken[]): boolean {
  if (tokens.length === 0) {
    return false
  }
  const bin = tokens[0]!
  if (bin.wasQuoted) {
    return false
  }
  const rest = tokens.slice(1)
  if (rest.some(hasUnsafeCheckToken)) {
    return false
  }
  if (bin.text === 'git') {
    return matchSafeGitTokens(rest)
  }
  if (bin.text === 'node') {
    if (rest.length === 0 || rest[0]!.wasQuoted || rest[0]!.text !== '--test') {
      return false
    }
    for (const a of rest.slice(1)) {
      if (a.text.startsWith('--test-name-pattern=')) {
        const val = a.text.slice('--test-name-pattern='.length)
        if (!val || val.length > 120 || val.includes('\\')) {
          return false
        }
        continue
      }
      if (!isSafeRelativeFileArg(a)) {
        return false
      }
    }
    return true
  }
  if (bin.text === 'npm' || bin.text === 'pnpm' || bin.text === 'yarn' || bin.text === 'bun') {
    if (rest.length === 1 && !rest[0]!.wasQuoted && SAFE_NPM_SCRIPTS.has(rest[0]!.text)) {
      return true
    }
    return (
      rest.length === 2 &&
      !rest[0]!.wasQuoted &&
      rest[0]!.text === 'run' &&
      !rest[1]!.wasQuoted &&
      SAFE_NPM_SCRIPTS.has(rest[1]!.text)
    )
  }
  if (bin.text === 'python' || bin.text === 'python3') {
    return (
      rest.length >= 2 &&
      !rest[0]!.wasQuoted &&
      rest[0]!.text === '-m' &&
      !rest[1]!.wasQuoted &&
      rest[1]!.text === 'unittest' &&
      rest
        .slice(2)
        .every(
          (a) =>
            (!a.wasQuoted && (a.text === 'discover' || a.text === '-s' || a.text === '-v' || a.text === '-f')) ||
            isSafeRelativeFileArg(a)
        )
    )
  }
  if (bin.text === 'mvn' || bin.text === 'gradle') {
    return rest.length === 1 && !rest[0]!.wasQuoted && rest[0]!.text === 'test'
  }
  if (bin.text === 'make') {
    return rest.length === 1 && !rest[0]!.wasQuoted && rest[0]!.text === 'test'
  }
  if (bin.text === 'vitest' || bin.text === 'jest') {
    const idx = bin.text === 'vitest' && rest[0] && !rest[0].wasQuoted && rest[0].text === 'run' ? 1 : 0
    return rest.slice(idx).every(isSafeRelativeFileArg)
  }
  if (bin.text === 'pytest') {
    for (let i = 0; i < rest.length; i += 1) {
      const a = rest[i]!
      if ((!a.wasQuoted && SAFE_PYTEST_BOOL_FLAGS.has(a.text)) || isSafeRelativeFileArg(a)) {
        continue
      }
      if (!a.wasQuoted && a.text === '-k') {
        const expr = rest[i + 1]
        if (
          !expr ||
          !expr.text.trim() ||
          expr.text.startsWith('-') ||
          expr.text.length > 120 ||
          expr.text.includes('\\')
        ) {
          return false
        }
        i += 1
        continue
      }
      return false
    }
    return true
  }
  if (bin.text === 'tsc') {
    if (rest.length === 1 && !rest[0]!.wasQuoted && rest[0]!.text === '--noEmit') {
      return true
    }
    return (
      rest.length === 3 &&
      !rest[0]!.wasQuoted &&
      rest[0]!.text === '--noEmit' &&
      !rest[1]!.wasQuoted &&
      (rest[1]!.text === '-p' || rest[1]!.text === '--project') &&
      isSafeRelativeFileArg(rest[2]!)
    )
  }
  if (bin.text === 'go') {
    if (!rest[0] || rest[0].wasQuoted || rest[0].text !== 'test') {
      return false
    }
    return rest.slice(1).every((a) => !a.wasQuoted && (a.text === '-v' || SAFE_GO_PKG_RE.test(a.text)))
  }
  if (bin.text === 'cargo') {
    if (!rest[0] || rest[0].wasQuoted || (rest[0].text !== 'test' && rest[0].text !== 'check')) {
      return false
    }
    for (let i = 1; i < rest.length; i += 1) {
      const a = rest[i]!
      if (!a.wasQuoted && (a.text === '--quiet' || a.text === '--lib' || a.text === '--bins')) {
        continue
      }
      if (!a.wasQuoted && a.text === '--test') {
        const target = rest[i + 1]
        if (!target || target.wasQuoted || !SAFE_IDENT_RE.test(target.text)) {
          return false
        }
        i += 1
        continue
      }
      return false
    }
    return true
  }
  return false
}
