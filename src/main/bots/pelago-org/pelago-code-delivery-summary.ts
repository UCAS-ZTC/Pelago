// Server-side collector for bounded, secret-scrubbed PelagoCodeDeliverySummary from isolated git worktrees.
import { realpath } from 'node:fs/promises'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type {
  PelagoCodeDeliveryFileStat,
  PelagoCodeDeliveryPullRequest,
  PelagoCodeDeliverySummary
} from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoPrTrackRecord } from '../pelago-pr-ci/pelago-pr-ci-types'
import { MAX_CODE_DELIVERY_FILES } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { getDefaultBaseRefAsync } from '../../git/refs/resolution/repo-default-base-ref'
import { getBranchCompare } from '../../git/source-control/comparisons/branch-compare'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { readJournalRunShellChecks } from './pelago-code-delivery-checks'
import {
  countUntrackedFileLinesSafe,
  parseNulNameStatus,
  parseNulNumstat,
  parseNulUntrackedPaths,
  resolveCurrentBranch,
  runGitSafe
} from './pelago-code-delivery-git'

const PROMPT_UNSAFE_INLINE_RE =
  /[\p{Cc}\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff`]/gu

function cleanInlineLabel(raw: string): string {
  return raw.replace(PROMPT_UNSAFE_INLINE_RE, ' ').replace(/\s+/g, ' ').trim()
}

/** Collects a real, server-verified net git diff + check summary for one git worktree directory. */
export async function collectWorktreeCodeDeliverySummary(input: {
  worktreeId: string
  worktreePath: string
  repoId?: string
  repoName?: string
  baseRef?: string | null
  dispatchId?: string
  workerSessionId?: string | null
  vaultSecrets?: readonly string[]
}): Promise<PelagoCodeDeliverySummary | null> {
  const worktreePath = input.worktreePath.trim()
  if (!input.worktreeId.trim() || !worktreePath) {
    return null
  }
  const vaultSecrets = input.vaultSecrets ?? []
  try {
    const realWorktreeRoot = await realpath(windowsFsPath(worktreePath)).catch(() => null)
    if (!realWorktreeRoot) {
      return null
    }
    const resolvedBaseRef =
      input.baseRef?.trim() || (await getDefaultBaseRefAsync(worktreePath).catch(() => null)) || null
    const compare =
      resolvedBaseRef && resolvedBaseRef !== 'HEAD'
        ? await getBranchCompare(worktreePath, resolvedBaseRef).catch(() => null)
        : null
    const mergeBase =
      compare?.summary.status === 'ready' && compare.summary.mergeBase
        ? compare.summary.mergeBase
        : undefined
    const [branch, hasHeadOut, porcelainOut] = await Promise.all([
      resolveCurrentBranch(worktreePath, compare?.summary.compareRef),
      runGitSafe(worktreePath, ['rev-parse', '--verify', 'HEAD']),
      runGitSafe(worktreePath, ['status', '--porcelain=v1', '-z', '-uall'])
    ])
    if (!branch) {
      return null
    }

    const headExists = Boolean(hasHeadOut?.trim())
    const diffTargetArgs = mergeBase ? [mergeBase, '--'] : headExists ? ['HEAD', '--'] : ['--cached', '--']
    const [numstatOut, nameStatusOut] = await Promise.all([
      runGitSafe(worktreePath, ['diff', '-z', '--numstat', '-M', ...diffTargetArgs]),
      runGitSafe(worktreePath, ['diff', '-z', '--name-status', '-M', ...diffTargetArgs])
    ])

    const numstatByPath = numstatOut ? parseNulNumstat(numstatOut) : new Map()
    const statusByPath = nameStatusOut ? parseNulNameStatus(nameStatusOut) : new Map()
    const fileMap = new Map<string, PelagoCodeDeliveryFileStat>()

    for (const [rel, status] of statusByPath) {
      const stat = numstatByPath.get(rel)
      fileMap.set(rel, {
        path: scrubDirectToolText(rel, vaultSecrets),
        status,
        ...(stat ? { addedLines: stat.added, removedLines: stat.removed } : {})
      })
    }
    for (const [rel, stat] of numstatByPath) {
      if (!fileMap.has(rel)) {
        fileMap.set(rel, {
          path: scrubDirectToolText(rel, vaultSecrets),
          status: 'modified',
          addedLines: stat.added,
          removedLines: stat.removed
        })
      }
    }
    for (const rel of porcelainOut ? parseNulUntrackedPaths(porcelainOut) : []) {
      if (fileMap.has(rel)) {
        continue
      }
      const lineCount = await countUntrackedFileLinesSafe(realWorktreeRoot, rel)
      fileMap.set(rel, {
        path: scrubDirectToolText(rel, vaultSecrets),
        status: 'untracked',
        ...(typeof lineCount === 'number' ? { addedLines: lineCount, removedLines: 0 } : {})
      })
    }

    const allFiles = [...fileMap.values()]
    let addedLines = 0
    let removedLines = 0
    for (const file of allFiles) {
      addedLines += file.addedLines ?? 0
      removedLines += file.removedLines ?? 0
    }

    const checks = await readJournalRunShellChecks(input.workerSessionId, vaultSecrets)
    const baseCommit = compare?.summary.mergeBase ?? compare?.summary.baseOid ?? undefined
    const headCommit = compare?.summary.headOid ?? (hasHeadOut?.trim() || undefined)

    return {
      worktreeId: input.worktreeId.trim(),
      ...(input.repoId ? { repoId: input.repoId } : {}),
      ...(input.repoName ? { repoName: scrubDirectToolText(input.repoName, vaultSecrets) } : {}),
      branch: scrubDirectToolText(branch, vaultSecrets),
      ...(resolvedBaseRef ? { baseRef: scrubDirectToolText(resolvedBaseRef, vaultSecrets) } : {}),
      ...(baseCommit ? { baseCommit } : {}),
      ...(headCommit ? { headCommit } : {}),
      changedFileCount: allFiles.length,
      addedLines,
      removedLines,
      files: allFiles.slice(0, MAX_CODE_DELIVERY_FILES),
      checks,
      ...(input.dispatchId ? { dispatchId: input.dispatchId } : {}),
      collectedAt: new Date().toISOString()
    }
  } catch {
    return null
  }
}

/** Collects server-verified `PelagoCodeDeliverySummary` records for ALL completed isolated workers of `sessionId`. */
export async function collectCodeDeliveriesForSession(
  runtime: Pick<OrcaRuntimeService, 'getExistingOrchestrationDb' | 'showManagedWorktree'> & {
    requireStore?: OrcaRuntimeService['requireStore']
    bots?: { list?: () => readonly { folderWorkspaceId?: string }[] }
  },
  sessionId: string | null | undefined,
  vaultSecrets: readonly string[] = [],
  options?: { sinceAt?: number; maxDeliveries?: number }
): Promise<PelagoCodeDeliverySummary[]> {
  if (!sessionId?.trim()) {
    return []
  }
  const db = runtime.getExistingOrchestrationDb?.()
  if (!db) {
    return []
  }
  const canonical = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  const sessionIds = canonical !== sessionId ? [sessionId, canonical] : [sessionId]
  const sinceAt = options?.sinceAt
  const maxDeliveries = Math.max(1, Math.min(6, options?.maxDeliveries ?? 6))
  const links = db
    .listDispatchLinksCreatedByAny({ orcaSessionIds: sessionIds, paneKeys: [] })
    .filter(
      (link) =>
        link.status === 'completed' &&
        !link.lastFailure &&
        (sinceAt === undefined || link.at >= sinceAt)
    )
    .slice()
    .sort((a, b) => b.at - a.at)
    .slice(0, 20)
  if (links.length === 0) {
    return []
  }
  const botHomeIds = new Set(
    (runtime.bots?.list?.() ?? [])
      .map((b) => b.folderWorkspaceId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  )
  const repos = runtime.requireStore?.().getRepos?.() ?? []
  const seenWorktrees = new Set<string>()
  const collected: PelagoCodeDeliverySummary[] = []
  for (const link of links) {
    if (collected.length >= maxDeliveries) {
      break
    }
    const worktreeId = link.worktreeId?.trim()
    if (!worktreeId || botHomeIds.has(worktreeId) || seenWorktrees.has(worktreeId)) {
      continue
    }
    const worktree = await runtime.showManagedWorktree(`id:${worktreeId}`).catch(() => null)
    if (!worktree || !worktree.path || worktree.isMainWorktree) {
      continue
    }
    const repo = worktree.repoId ? repos.find((r) => r.id === worktree.repoId) : undefined
    const summary = await collectWorktreeCodeDeliverySummary({
      worktreeId: worktree.id,
      worktreePath: worktree.path,
      repoId: worktree.repoId,
      repoName: repo?.displayName,
      baseRef: worktree.baseRef ?? repo?.worktreeBaseRef ?? null,
      dispatchId: link.id,
      workerSessionId: link.assigneeOrcaSessionId,
      vaultSecrets
    })
    if (summary && (summary.changedFileCount > 0 || summary.checks.length > 0)) {
      seenWorktrees.add(worktree.id)
      collected.push(summary)
    }
  }
  return collected
}

/** Collects a server-verified `PelagoCodeDeliverySummary` for the newest completed isolated worker of `sessionId`. */
export async function collectCodeDeliveryForSession(
  runtime: Pick<OrcaRuntimeService, 'getExistingOrchestrationDb' | 'showManagedWorktree'> & {
    requireStore?: OrcaRuntimeService['requireStore']
    bots?: { list?: () => readonly { folderWorkspaceId?: string }[] }
  },
  sessionId: string | null | undefined,
  vaultSecrets: readonly string[] = [],
  options?: { sinceAt?: number }
): Promise<PelagoCodeDeliverySummary | null> {
  const all = await collectCodeDeliveriesForSession(runtime, sessionId, vaultSecrets, {
    ...options,
    maxDeliveries: 1
  })
  return all[0] ?? null
}

/** Attaches deterministic PR/CI lifecycle state from PelagoPrCiSupervisor onto a code delivery summary. */
export function attachPullRequestStateToDelivery(
  codeDelivery: PelagoCodeDeliverySummary,
  record: Pick<
    PelagoPrTrackRecord,
    'prUrl' | 'prNumber' | 'lifecycleState' | 'fixAttempts' | 'escalationReason'
  >
): PelagoCodeDeliverySummary {
  const pullRequest: PelagoCodeDeliveryPullRequest = {
    url: record.prUrl,
    ...(record.prNumber !== undefined && record.prNumber > 0 ? { number: record.prNumber } : {}),
    state: record.lifecycleState,
    ...(record.fixAttempts > 0 ? { fixAttempts: record.fixAttempts } : {}),
    ...(record.escalationReason ? { escalationReason: record.escalationReason } : {})
  }
  return { ...codeDelivery, pullRequest }
}

/** Formats a fenced, prompt-injection-safe summary of `codeDelivery` for superior / coordinator wakeups. */
export function formatCodeDeliveryPromptLines(
  codeDelivery: PelagoCodeDeliverySummary,
  indent = ''
): string[] {
  const safeRepo = codeDelivery.repoName ? cleanInlineLabel(codeDelivery.repoName) : ''
  const repoPrefix = safeRepo ? `${safeRepo} · ` : ''
  const safeBranch = cleanInlineLabel(codeDelivery.branch)
  const safeBaseRef = codeDelivery.baseRef ? cleanInlineLabel(codeDelivery.baseRef) : ''
  const safeWorktreeId = cleanInlineLabel(codeDelivery.worktreeId)
  const statText = `${codeDelivery.changedFileCount} file(s), +${codeDelivery.addedLines}/-${codeDelivery.removedLines}`
  const header = `${indent}Code Delivery (${repoPrefix}branch \`${safeBranch}\`${safeBaseRef ? ` vs \`${safeBaseRef}\`` : ''} · worktree \`${safeWorktreeId}\` · ${statText}):`
  const detailLines: string[] = []
  if (codeDelivery.pullRequest) {
    const pr = codeDelivery.pullRequest
    const prRef = pr.number ? `PR #${pr.number}` : 'PR'
    const attemptsPart = pr.fixAttempts ? ` · auto-fix=${pr.fixAttempts}` : ''
    const escalationPart = pr.escalationReason ? ` · escalated=${cleanInlineLabel(pr.escalationReason)}` : ''
    detailLines.push(
      `${prRef} [${pr.state}] ${cleanInlineLabel(pr.url)}${attemptsPart}${escalationPart}`
    )
  }
  for (const f of codeDelivery.files.slice(0, 10)) {
    const statSuffix =
      typeof f.addedLines === 'number' || typeof f.removedLines === 'number'
        ? ` (+${f.addedLines ?? 0}/-${f.removedLines ?? 0})`
        : ''
    detailLines.push(`- [${f.status}] ${cleanInlineLabel(f.path)}${statSuffix}`)
  }
  if (codeDelivery.changedFileCount > 10) {
    detailLines.push(`- ...and ${codeDelivery.changedFileCount - 10} more file(s)`)
  }
  for (const c of codeDelivery.checks) {
    detailLines.push(
      `check: ${cleanInlineLabel(c.command)} (exit=${c.exitCode ?? 'null'}${c.timedOut ? ', timeout' : ''})`
    )
  }
  if (detailLines.length === 0) {
    return [header]
  }
  return [
    header,
    ...fenceQuotedText(detailLines.join('\n'))
      .split('\n')
      .map((line) => `${indent}${line}`)
  ]
}
