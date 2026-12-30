// Host-side read-only preflight for `git diff`/`show`/`log` on non-Direct engines (Antigravity, Codex).
// Uses direct no-shell `--name-status -z` inspection + commit-only object verification so clean commands
// pass, secret/renamed-secret ones are refused with pathspec guidance, and uncertain ones ask the owner.
import { resolve } from 'node:path'
import type { RegisteredProjectScope } from '../bots/pelago-registered-project-filter'
import { splitReadOnlyChain, splitTrailingPlainFilters } from '../pelago-direct/pelago-direct-readonly-chain'
import { inspectReadOnlyGitContentFiles } from '../pelago-direct/pelago-direct-readonly-git-inspect'
import { inspectReadOnlyGitRepoSync, resolveReadOnlyGitTargetDir } from '../pelago-direct/pelago-direct-readonly-git-repo'
import { isUnsafeGitArg, isUnsafeGitPathspec } from '../pelago-direct/pelago-direct-readonly-git-rules'
import { isDirSafeOnDisk, parseSafeCdStep } from '../pelago-direct/pelago-direct-registered-git'
import type { EmployeeActionVerdict } from './employee-action-rules'
import {
  buildExcludeGuidance,
  isSafeGitExcludePathspec,
  parseLeadingDashCAndSub,
  tokenizeGitContentView,
  validateBeforeDdArgs
} from './employee-git-readonly-parse'
import { showsGitFileContents } from './employee-shell-look-switches'
import { shellLook } from './employee-shell-looks'

export type GitContentPreflightResult =
  | { kind: 'pass'; opens: string[] }
  | { kind: 'refuse'; reason: string }
  | { kind: 'ask' }

type PreflightScope = RegisteredProjectScope

/** Fast pure check used by `judgeCommand` to decide whether a command is eligible for async git content preflight. */
export function canPreflightReadOnlyGitContent(
  command: string,
  cwd: string | undefined,
  scope: PreflightScope
): boolean {
  if (scope.actsForOwner !== true || !scope.launchDirectory) {
    return false
  }
  const parts = splitReadOnlyChain(command)
  if (!parts || parts.length === 0) {
    return false
  }
  let currentCwd = cwd
  let hasContentGit = false
  for (const part of parts) {
    const split = splitTrailingPlainFilters(part)
    if (!split) {
      return false
    }
    if (!split.hadPipe) {
      const cd = parseSafeCdStep(split.view)
      if (cd) {
        const resolved = resolveReadOnlyGitTargetDir(cd.dir, scope, currentCwd)
        if (!resolved || !isDirSafeOnDisk(resolved.targetDir, resolved.matchedRoot)) {
          return false
        }
        currentCwd = resolved.targetDir
        continue
      }
    }
    if (showsGitFileContents(split.view)) {
      const parsed = tokenizeGitContentView(split.view)
      if (!parsed || !parseLeadingDashCAndSub(parsed.beforeDd)) {
        return false
      }
      hasContentGit = true
    } else if (!shellLook(part, currentCwd, scope)) {
      return false
    }
  }
  return hasContentGit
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
  if (!repoSafety.safe || !repoSafety.hasCheckedConfig || !repoSafety.repoRoot) {
    return { kind: 'ask' }
  }
  if (subArgs.some((tok) => !tok.text.startsWith('-') && tok.text.includes(':'))) {
    return { kind: 'ask' }
  }
  if (!validateBeforeDdArgs(sub, subArgs)) {
    return { kind: 'ask' }
  }
  for (const tok of tokenized.afterDd) {
    if (isUnsafeGitPathspec(tok.text) || (!isSafeGitExcludePathspec(tok.text) && isUnsafeGitArg(tok.text, tok.wasQuoted))) {
      return { kind: 'ask' }
    }
  }
  const inspection = await inspectReadOnlyGitContentFiles({
    sub,
    beforeDd: subArgs.map((t) => t.text),
    afterDd: tokenized.afterDd.map((t) => t.text),
    hasDd: tokenized.hasDd,
    targetDir: resolved.targetDir,
    repoRoot: repoSafety.repoRoot,
    filterNames: repoSafety.filterNames,
    scope
  })
  if (inspection.kind === 'uncertain') {
    return { kind: 'ask' }
  }
  if (inspection.sensitiveFiles.length > 0) {
    const useTopPrefix = inspection.baseDir === repoSafety.repoRoot && resolved.targetDir !== repoSafety.repoRoot
    return {
      kind: 'refuse',
      reason: buildExcludeGuidance(rawView, tokenized.hasDd, inspection.sensitiveFiles, useTopPrefix)
    }
  }
  return { kind: 'pass', opens: [resolved.targetDir] }
}

/** Runs direct no-shell `--name-status -z` preflight across a read-only git content command (or chain). */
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
  let currentCwd = cwd
  for (const part of parts) {
    const split = splitTrailingPlainFilters(part)
    if (!split) {
      return { kind: 'ask' }
    }
    if (!split.hadPipe) {
      const cd = parseSafeCdStep(split.view)
      if (cd) {
        const resolved = resolveReadOnlyGitTargetDir(cd.dir, scope, currentCwd)
        if (!resolved || !isDirSafeOnDisk(resolved.targetDir, resolved.matchedRoot)) {
          return { kind: 'ask' }
        }
        currentCwd = resolved.targetDir
        opens.push(resolved.targetDir)
        continue
      }
    }
    if (showsGitFileContents(split.view)) {
      const res = await preflightSingleGitView(split.view, currentCwd, scope)
      if (res.kind !== 'pass') {
        return res
      }
      opens.push(...res.opens)
    } else {
      const looked = shellLook(part, currentCwd, scope)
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
