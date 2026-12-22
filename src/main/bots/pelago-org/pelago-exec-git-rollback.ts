// Safe isolated-worktree git commit anchor capture & non-destructive `git revert` rollback.
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoExecGitAfterSnapshot,
  PelagoExecGitBeforeSnapshot,
  PelagoRollbackDetail
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { tokenizeStrictSingleCommand } from '../../pelago-direct/pelago-direct-command-tokenizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import {
  resolveCurrentBranch,
  runGitSafe,
  runGitSafeWithStderr,
  stripBranchPrefix
} from './pelago-code-delivery-git'

const PROTECTED_MAIN_BRANCHES = new Set(['main', 'master', 'HEAD', ''])
const GIT_OID_PATTERN = /^[a-f0-9]{7,64}$/i

function normalizeBaseBranch(baseRef: string | null | undefined): string | null {
  if (!baseRef) {
    return null
  }
  const stripped = stripBranchPrefix(baseRef).replace(/^refs\/remotes\/[^/]+\//, '').replace(/^origin\//, '').trim()
  return stripped || null
}

function isProtectedOrDetachedBranch(branch: string | null, baseRef?: string | null): boolean {
  if (!branch || PROTECTED_MAIN_BRANCHES.has(branch) || branch.startsWith('detached@')) {
    return true
  }
  const normBase = normalizeBaseBranch(baseRef)
  return Boolean(normBase && branch === normBase)
}

function normalizeWorktreeId(raw: string | null | undefined): string | null {
  if (!raw?.trim()) {
    return null
  }
  const parsed = parseWorkspaceKey(raw.trim())
  if (parsed?.type === 'folder') {
    return null
  }
  return parsed?.type === 'worktree' ? parsed.worktreeId : raw.trim()
}

/**
 * True ONLY for safe single local commit commands (`git commit -m <msg>` / `--message=<msg>`).
 * Explicitly excludes `--amend`, `-F`/`--file`, `-C`, `--reuse-message`, `--no-verify` (treated as irreversible `exec.shell`).
 */
export function isGitCommitShellCommand(command: string): boolean {
  const tokens = tokenizeStrictSingleCommand(command)
  if (!tokens || tokens.length < 3) {
    return false
  }
  const head = tokens[0]?.text.toLowerCase()
  if (head !== 'git' && head !== 'git.exe') {
    return false
  }
  if (tokens[1]?.text !== 'commit') {
    return false
  }
  let hasMessage = false
  for (let i = 2; i < tokens.length; i += 1) {
    const tok = tokens[i]!.text
    if (tok === '-m' || tok === '--message') {
      if (i + 1 >= tokens.length || !tokens[i + 1]!.text.trim()) {
        return false
      }
      hasMessage = true
      i += 1
      continue
    }
    if (tok.startsWith('--message=') && tok.length > '--message='.length) {
      hasMessage = true
      continue
    }
    return false
  }
  return hasMessage
}

/** Captures pre-commit branch and HEAD OID for a managed non-main worktree before executing `git commit`. */
export async function capturePreGitCommitAnchor(
  runtime: OrcaRuntimeService,
  rawWorktreeId: string | null | undefined
): Promise<PelagoExecGitBeforeSnapshot | null> {
  const worktreeId = normalizeWorktreeId(rawWorktreeId)
  if (!worktreeId) {
    return null
  }
  const wt = await runtime.showManagedWorktree(`id:${worktreeId}`).catch(() => null)
  if (!wt || wt.isArchived || wt.isMainWorktree) {
    return null
  }
  const branch = await resolveCurrentBranch(wt.path).catch(() => null)
  if (isProtectedOrDetachedBranch(branch, wt.baseRef)) {
    return null
  }
  const headOut = await runGitSafe(wt.path, ['rev-parse', 'HEAD'])
  const beforeHeadOid = headOut?.trim() ?? ''
  if (!GIT_OID_PATTERN.test(beforeHeadOid)) {
    return null
  }
  return {
    kind: 'exec_git_before',
    worktreeId: wt.id,
    worktreePath: wt.path,
    repoId: wt.repoId,
    branch: branch!,
    baseRef: wt.baseRef ?? null,
    beforeHeadOid
  }
}

/** Captures post-commit HEAD OID and commit subject; returns null if HEAD did not advance. */
export async function capturePostGitCommitAnchor(
  before: PelagoExecGitBeforeSnapshot,
  command?: string
): Promise<PelagoExecGitAfterSnapshot | null> {
  const headOut = await runGitSafe(before.worktreePath, ['rev-parse', 'HEAD'])
  const afterHeadOid = headOut?.trim() ?? ''
  if (!GIT_OID_PATTERN.test(afterHeadOid) || afterHeadOid === before.beforeHeadOid) {
    return null
  }
  const subjOut = await runGitSafe(before.worktreePath, ['log', '-1', '--format=%s', 'HEAD'])
  const commitSubject = subjOut ? subjOut.trim().slice(0, 160) : ''
  return {
    kind: 'exec_git_after',
    worktreeId: before.worktreeId,
    branch: before.branch,
    afterHeadOid,
    commitSubject: commitSubject || `commit ${afterHeadOid.slice(0, 7)}`,
    ...(command ? { command: command.slice(0, 240) } : {})
  }
}

/** Reverts an audited commit on an isolated non-main worktree via hardened non-destructive `git revert --no-edit`. */
export async function rollbackGitCommitAudit(
  runtime: OrcaRuntimeService,
  rawBefore: Record<string, unknown>,
  rawAfter: Record<string, unknown>
): Promise<PelagoRollbackDetail> {
  if (rawBefore.kind !== 'exec_git_before' || rawAfter.kind !== 'exec_git_after') {
    throw new InvalidArgumentError('Audit entry is missing valid git commit rollback metadata.')
  }
  const before = rawBefore as unknown as PelagoExecGitBeforeSnapshot
  const after = rawAfter as unknown as PelagoExecGitAfterSnapshot
  const worktreeId = normalizeWorktreeId(before.worktreeId)
  if (!worktreeId || !GIT_OID_PATTERN.test(after.afterHeadOid)) {
    throw new InvalidArgumentError('Invalid worktreeId or commit hash in git rollback snapshot.')
  }

  // Gate 1: Managed non-main worktree must still exist and be active.
  const wt = await runtime.showManagedWorktree(`id:${worktreeId}`).catch(() => null)
  if (!wt || wt.isArchived) {
    throw new InvalidArgumentError(
      'Isolated worktree is archived or missing; cannot roll back commit.'
    )
  }
  if (wt.isMainWorktree) {
    throw new InvalidArgumentError(
      'Refusing automatic git rollback on a main worktree (only isolated branches are eligible).'
    )
  }

  // Gate 2: Live branch must match recorded isolated branch and never be main/master/detached/baseRef.
  const liveBranch = await resolveCurrentBranch(wt.path).catch(() => null)
  if (
    !liveBranch ||
    liveBranch !== before.branch ||
    isProtectedOrDetachedBranch(liveBranch, before.baseRef ?? wt.baseRef)
  ) {
    throw new InvalidArgumentError(
      `Worktree branch changed or protected (expected "${before.branch}", found "${liveBranch ?? 'detached'}"); refusing git rollback.`
    )
  }

  // Gate 3: Working tree must be completely clean so rollback never destroys uncommitted edits.
  const statusOut = await runGitSafe(wt.path, ['status', '--porcelain=v1', '-z'])
  if (statusOut === null || statusOut.length > 0) {
    throw new InvalidArgumentError(
      `Worktree "${liveBranch}" has uncommitted changes; commit or discard them before rolling back.`
    )
  }

  // Gate 4: Target commit must be an ancestor of HEAD and a regular single-parent commit (not a merge commit).
  const ancestorOut = await runGitSafe(wt.path, [
    'merge-base',
    '--is-ancestor',
    after.afterHeadOid,
    'HEAD'
  ])
  if (ancestorOut === null) {
    throw new InvalidArgumentError(
      `Commit ${after.afterHeadOid.slice(0, 7)} is no longer in the history of branch "${liveBranch}".`
    )
  }
  const parentsOut = await runGitSafe(wt.path, ['rev-list', '--parents', '-n', '1', after.afterHeadOid])
  const parentParts = parentsOut?.trim().split(/\s+/).filter(Boolean) ?? []
  if (parentParts.length > 2) {
    throw new InvalidArgumentError(
      `Commit ${after.afterHeadOid.slice(0, 7)} is a merge commit and cannot be automatically reverted.`
    )
  }

  // Ensure non-interactive git identity if unset globally and disable GPG signing during rollback.
  const [nameOut, emailOut] = await Promise.all([
    runGitSafe(wt.path, ['config', '--get', 'user.name']),
    runGitSafe(wt.path, ['config', '--get', 'user.email'])
  ])
  const extraConfigArgs: string[] = ['-c', 'commit.gpgsign=false']
  if (!nameOut?.trim()) {
    extraConfigArgs.push('-c', 'user.name=Pelago Rollback')
  }
  if (!emailOut?.trim()) {
    extraConfigArgs.push('-c', 'user.email=rollback@pelago.local')
  }

  // Gate 5: Hardened non-destructive local `git revert --no-edit` (hooks disabled via GIT_SAFE_PREFIX; never pushes).
  const revertRes = await runGitSafeWithStderr(wt.path, [
    ...extraConfigArgs,
    'revert',
    '--no-edit',
    after.afterHeadOid
  ])
  if (!revertRes.ok) {
    await runGitSafe(wt.path, ['revert', '--abort']).catch(() => undefined)
    const detailMsg = revertRes.stderr
      ? revertRes.stderr.split(/\r?\n/).slice(0, 2).join(' ').slice(0, 200)
      : 'merge conflict'
    throw new InvalidArgumentError(
      `Could not cleanly revert commit ${after.afterHeadOid.slice(0, 7)} on branch "${liveBranch}" (${detailMsg}). Worktree restored to clean state.`
    )
  }

  const newHeadOut = await runGitSafe(wt.path, ['rev-parse', 'HEAD'])
  const revertCommit = newHeadOut ? newHeadOut.trim().slice(0, 12) : ''
  return {
    kind: 'git_reverted',
    branch: liveBranch,
    revertCommit,
    summary: `Reverted commit ${after.afterHeadOid.slice(0, 7)} on branch ${liveBranch}${revertCommit ? ` (revert ${revertCommit.slice(0, 7)})` : ''}`
  }
}
