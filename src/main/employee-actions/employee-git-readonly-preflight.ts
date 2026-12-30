// Host-side read-only preflight for `git diff`/`show`/`log` on non-Direct engines (Antigravity, Codex).
// Runs `git --name-only -z` directly (no shell, hooks/ext-diff/textconv/pager disabled, timeout + cap)
// so clean commands pass, secret-touching ones are refused with pathspec guidance, and uncertain ones ask.
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { isSensitiveWorkspaceSecretPath } from '../pelago-direct/pelago-direct-path-sandbox'
import { type DirectReadScope, isProtectedDirectRead } from '../pelago-direct/pelago-direct-plain-read'
import { splitReadOnlyChain, splitTrailingPlainFilters } from '../pelago-direct/pelago-direct-readonly-chain'
import { safeReadOnlyGitConfigPrefix } from '../pelago-direct/pelago-direct-readonly-git-argv'
import { inspectReadOnlyGitRepoSync, resolveReadOnlyGitTargetDir } from '../pelago-direct/pelago-direct-readonly-git-repo'
import { isUnsafeGitArg } from '../pelago-direct/pelago-direct-readonly-git-rules'
import type { EmployeeActionVerdict } from './employee-action-rules'
import {
  buildExcludeGuidance,
  HEX_SHA_RE,
  isSafeGitExcludePathspec,
  parseLeadingDashCAndSub,
  tokenizeGitContentView,
  validateBeforeDdArgs
} from './employee-git-readonly-parse'
import { showsGitFileContents } from './employee-shell-look-switches'
import { shellLook } from './employee-shell-looks'

const execFileAsync = promisify(execFile)

const PREFLIGHT_TIMEOUT_MS = 3_000
const PREFLIGHT_MAX_BUFFER = 512 * 1024
const PREFLIGHT_MAX_FILES = 2_000

export type GitContentPreflightResult =
  | { kind: 'pass'; opens: string[] }
  | { kind: 'refuse'; reason: string }
  | { kind: 'ask' }

type PreflightScope = DirectReadScope & {
  platform?: NodeJS.Platform
}

/** Fast pure check used by `judgeCommand` to decide whether a command is eligible for async git content preflight. */
export function canPreflightReadOnlyGitContent(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope
): boolean {
  if (scope.actsForOwner !== true || !scope.launchDirectory) {
    return false
  }
  const parts = splitReadOnlyChain(command)
  if (!parts || parts.length === 0) {
    return false
  }
  let hasContentGit = false
  for (const part of parts) {
    const split = splitTrailingPlainFilters(part)
    if (!split) {
      return false
    }
    if (showsGitFileContents(split.view)) {
      const parsed = tokenizeGitContentView(split.view)
      if (!parsed || !parseLeadingDashCAndSub(parsed.beforeDd)) {
        return false
      }
      hasContentGit = true
    } else if (!shellLook(part, cwd, scope)) {
      return false
    }
  }
  return hasContentGit
}

async function execGitNoShell(argv: readonly string[], timeoutMs = PREFLIGHT_TIMEOUT_MS): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', [...argv], {
      timeout: timeoutMs,
      maxBuffer: PREFLIGHT_MAX_BUFFER,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_PAGER: 'cat',
        GIT_EXTERNAL_DIFF: ''
      }
    })
    return stdout
  } catch {
    return null
  }
}

async function verifyHexRefsAreCommits(
  beforeDd: readonly string[],
  prefix: readonly string[],
  targetDir: string
): Promise<boolean> {
  const candidates = new Set<string>()
  for (const arg of beforeDd) {
    if (arg.startsWith('-')) {
      continue
    }
    for (const part of arg.split(/\.{2,3}/)) {
      if (part && HEX_SHA_RE.test(part)) {
        candidates.add(part)
      }
    }
  }
  for (const sha of candidates) {
    const kind = await execGitNoShell([...prefix, '-C', targetDir, 'cat-file', '-t', sha], 2_000)
    if (kind?.trim() !== 'commit') {
      return false
    }
  }
  return true
}

async function preflightSingleGitView(
  rawView: string,
  cwd: string | undefined,
  scope: PreflightScope
): Promise<GitContentPreflightResult> {
  const tokenized = tokenizeGitContentView(rawView)
  if (!tokenized) {
    return { kind: 'ask' }
  }
  const head = parseLeadingDashCAndSub(tokenized.beforeDd)
  if (!head) {
    return { kind: 'ask' }
  }
  const { dashCDirs, sub, subArgs } = head
  let targetArg: string | undefined
  if (dashCDirs.length === 1) {
    targetArg = dashCDirs[0]
  } else if (dashCDirs.length > 1) {
    const base = cwd?.trim()
      ? resolve(scope.launchDirectory ?? '.', cwd.trim())
      : resolve(scope.launchDirectory ?? '.')
    targetArg = dashCDirs.reduce((acc, step) => resolve(acc, step), base)
  }
  const resolved = resolveReadOnlyGitTargetDir(targetArg, scope, cwd)
  if (!resolved) {
    return { kind: 'ask' }
  }
  const repoSafety = inspectReadOnlyGitRepoSync(
    resolved.targetDir,
    resolved.matchedRoot,
    resolved.allowedRoots,
    { isExplicitC: dashCDirs.length > 0 }
  )
  if (!repoSafety.safe || !repoSafety.hasCheckedConfig) {
    return { kind: 'ask' }
  }
  if (subArgs.some((tok) => !tok.text.startsWith('-') && tok.text.includes(':'))) {
    return { kind: 'ask' }
  }
  if (!validateBeforeDdArgs(sub, subArgs)) {
    return { kind: 'ask' }
  }
  for (const tok of tokenized.afterDd) {
    if (!isSafeGitExcludePathspec(tok.text) && isUnsafeGitArg(tok.text, tok.wasQuoted)) {
      return { kind: 'ask' }
    }
  }
  const prefix = safeReadOnlyGitConfigPrefix(scope.platform ?? process.platform, repoSafety.filterNames)
  const beforeTexts = subArgs.map((t) => t.text)
  if (!(await verifyHexRefsAreCommits(beforeTexts, prefix, resolved.targetDir))) {
    return { kind: 'ask' }
  }
  const fromDd = tokenized.hasDd ? ['--', ...tokenized.afterDd.map((t) => t.text)] : []
  const subSpecific =
    sub === 'diff'
      ? ['diff', '--no-ext-diff', '--no-textconv', ...beforeTexts, '--name-only', '-z', ...fromDd]
      : [sub, '--no-ext-diff', '--no-textconv', ...beforeTexts, '--format=', '-m', '--name-only', '-z', ...fromDd]
  const stdout = await execGitNoShell([...prefix, '-C', resolved.targetDir, ...subSpecific])
  if (stdout === null) {
    return { kind: 'ask' }
  }
  const files = stdout
    .split('\0')
    .map((entry) => entry.replace(/^\r?\n+|\r?\n+$/g, ''))
    .filter((entry) => entry.length > 0)
  if (files.length > PREFLIGHT_MAX_FILES) {
    return { kind: 'ask' }
  }
  const sensitive: string[] = []
  const seenSensitive = new Set<string>()
  for (const relPath of files) {
    const absPath = resolve(resolved.targetDir, relPath)
    if (isSensitiveWorkspaceSecretPath(relPath) || isProtectedDirectRead(absPath, scope)) {
      const key = relPath.toLowerCase()
      if (!seenSensitive.has(key)) {
        seenSensitive.add(key)
        sensitive.push(relPath)
      }
    }
  }
  if (sensitive.length > 0) {
    return { kind: 'refuse', reason: buildExcludeGuidance(rawView, tokenized.hasDd, sensitive) }
  }
  return { kind: 'pass', opens: [resolved.targetDir] }
}

/** Runs direct no-shell `--name-only -z` preflight across a read-only git content command (or chain). */
export async function preflightReadOnlyGitContent(
  command: string,
  cwd: string | undefined,
  scope: PreflightScope
): Promise<GitContentPreflightResult> {
  if (scope.actsForOwner !== true || !scope.launchDirectory) {
    return { kind: 'ask' }
  }
  const parts = splitReadOnlyChain(command)
  if (!parts || parts.length === 0) {
    return { kind: 'ask' }
  }
  const opens: string[] = []
  for (const part of parts) {
    const split = splitTrailingPlainFilters(part)
    if (!split) {
      return { kind: 'ask' }
    }
    if (showsGitFileContents(split.view)) {
      const res = await preflightSingleGitView(split.view, cwd, scope)
      if (res.kind !== 'pass') {
        return res
      }
      opens.push(...res.opens)
    } else {
      const looked = shellLook(part, cwd, scope)
      if (!looked) {
        return { kind: 'ask' }
      }
      opens.push(...looked)
    }
  }
  return { kind: 'pass', opens: [...new Set(opens)] }
}

/** Resolves any `git-content-check` verdicts in-place into `pass`, `refuse`, or `ask-as-is`. */
export async function resolveGitContentVerdicts(
  verdicts: readonly EmployeeActionVerdict[],
  scope: PreflightScope
): Promise<readonly EmployeeActionVerdict[]> {
  if (!verdicts.some((v) => v.answer === 'git-content-check')) {
    return verdicts
  }
  const out: EmployeeActionVerdict[] = []
  for (const verdict of verdicts) {
    if (verdict.answer !== 'git-content-check') {
      out.push(verdict)
      continue
    }
    const res = await preflightReadOnlyGitContent(verdict.command, verdict.cwd, scope)
    if (res.kind === 'pass') {
      out.push({ answer: 'pass', opens: res.opens })
    } else if (res.kind === 'refuse') {
      out.push({ answer: 'refuse', reason: res.reason })
    } else {
      out.push({
        answer: 'ask-as-is',
        label: verdict.command,
        detail: verdict.command,
        command: verdict.command,
        ...(verdict.purpose ? { purpose: verdict.purpose } : {})
      })
    }
  }
  return out
}
