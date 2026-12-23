// Host-side implementations for native `workspace_list` and `code_task_start` tools (strict local-Git isolation).
import { resolve } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../shared/bot-types'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import type { Repo } from '../../shared/repository/repo-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { isOrgAncestor } from '../../shared/ztc-bots/pelago-org-tree'
import { botsRootFolder } from '../bots/bot-home'
import { parseDelegationDeliverables } from '../bots/pelago-org/pelago-delegation-deliverables'
import { collectRuntimeRegisteredNonBotWorkspaces } from '../bots/pelago-registered-workspaces-prompt'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { getDefaultBaseRefAsync } from '../git/refs/resolution/repo-default-base-ref'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { OrchestrationSessionCaller } from '../runtime/orchestration/addressing/orchestration-caller-identity'
import { canonicalOrcaSessionId } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { startWorker } from '../runtime/rpc/methods/orchestration/worker/worker-start-method'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export { inspectCollabCodeBranch } from './pelago-direct-collab-dev-inspect'

const UNSAFE_BRANCH_TOKEN_RE = /\p{Cc}|\.\./u

function safeBotsRoot(): string | null {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    return resolve(windowsFsPath(botsRootFolder()))
  } catch {
    return null
  }
}

function overlapsBotsRoot(repoPath: string, botsRoot: string | null): boolean {
  if (!botsRoot) {
    return false
  }
  const normalized = resolve(windowsFsPath(repoPath))
  return isDescendantOrEqual(normalized, botsRoot) || isDescendantOrEqual(botsRoot, normalized)
}

function listVettedLocalGitRepos(runtime: OrcaRuntimeService): Repo[] {
  const botsRoot = safeBotsRoot()
  const repos = runtime.listVisibleRepos?.() ?? runtime.listRepos?.() ?? []
  return repos.filter(
    (repo) =>
      !repo.connectionId &&
      getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID &&
      !repo.orcadRetained &&
      typeof repo.hiddenAt !== 'number' &&
      repo.kind !== 'folder' &&
      !overlapsBotsRoot(repo.path, botsRoot)
  )
}

async function resolveRepoDefaultBaseRef(repo: Pick<Repo, 'path' | 'worktreeBaseRef'>): Promise<string | undefined> {
  const configured = repo.worktreeBaseRef?.trim()
  if (configured) {
    return configured
  }
  const probed = await getDefaultBaseRefAsync(repo.path).catch(() => null)
  if (probed?.trim()) {
    return probed.trim()
  }
  // Fallback for local repositories whose default branch is neither main nor master (e.g. develop/trunk).
  const headBranch = await gitExecFileAsync(['symbolic-ref', '--short', 'HEAD'], {
    cwd: repo.path,
    timeout: 5_000
  })
    .then(({ stdout }) => stdout.trim())
    .catch(() => '')
  return headBranch || undefined
}

function validateSafeBranchArg(raw: string | undefined, field: string): string | undefined {
  if (!raw?.trim()) {
    return undefined
  }
  const trimmed = raw.trim()
  if (trimmed.startsWith('-') || UNSAFE_BRANCH_TOKEN_RE.test(trimmed)) {
    throw new Error(`Invalid ${field} "${trimmed}": cannot start with "-" or contain ".." or control characters.`)
  }
  return trimmed
}

async function collectAuthorizedWorktreeIdsForBot(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string
): Promise<Set<string>> {
  const allowed = new Set<string>()
  const db = runtime.getOrchestrationDb?.()
  const canonical = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  const sessions = canonical && canonical !== sessionId ? [sessionId, canonical] : [sessionId]
  const links = db?.listDispatchLinksCreatedByAny({ orcaSessionIds: sessions, paneKeys: [] }) ?? []
  for (const link of links) {
    if (link.worktreeId) {
      allowed.add(link.worktreeId)
    }
  }
  const delegations = await runtime.pelagoOrg.listDelegations({ limit: 500 }).catch(() => [])
  const bots = runtime.bots.list()
  const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
  for (const d of delegations) {
    const canSee =
      d.assigneeBotId === callerBot.id ||
      d.issuerBotId === callerBot.id ||
      isOrgAncestor(bots, callerBot.id, d.assigneeBotId, departments)
    if (!canSee) {
      continue
    }
    const parsed = parseDelegationDeliverables(d.resultJson)
    for (const cd of parsed.codeDeliveries) {
      allowed.add(cd.worktreeId)
    }
  }
  return allowed
}

export async function listCollabWorkspaces(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: { kind?: 'all' | 'repo' | 'folder' }
): Promise<Record<string, unknown>> {
  const filterKind = input.kind ?? 'all'
  const vettedRepos = listVettedLocalGitRepos(runtime)
  const [registered, managedRes, authorizedWorktreeIds] = await Promise.all([
    collectRuntimeRegisteredNonBotWorkspaces(runtime),
    runtime.listManagedWorktrees?.(undefined, 200).catch(() => ({ worktrees: [] })),
    collectAuthorizedWorktreeIdsForBot(runtime, callerBot, sessionId)
  ])
  const worktrees = managedRes?.worktrees ?? []
  const worktreesByRepo = new Map<string, typeof worktrees>()
  for (const wt of worktrees) {
    if (wt.isMainWorktree || wt.isArchived || !authorizedWorktreeIds.has(wt.id)) {
      continue
    }
    const list = worktreesByRepo.get(wt.repoId) ?? []
    list.push(wt)
    worktreesByRepo.set(wt.repoId, list)
  }

  const workspaces: Record<string, unknown>[] = []
  if (filterKind === 'all' || filterKind === 'repo') {
    for (const repo of vettedRepos) {
      const repoWts = worktreesByRepo.get(repo.id) ?? []
      const defaultBaseRef = await resolveRepoDefaultBaseRef(repo)
      workspaces.push({
        id: repo.id,
        name: repo.displayName,
        kind: 'repo',
        isGitRepo: true,
        repoId: repo.id,
        path: repo.path,
        ...(defaultBaseRef ? { defaultBaseRef } : {}),
        activeIsolatedWorktrees: repoWts
          .slice(0, 10)
          .map((w) => ({ worktreeId: w.id, branch: w.branch, path: w.path }))
      })
    }
  }

  if (filterKind === 'all' || filterKind === 'folder') {
    for (const ws of registered) {
      if (ws.kind !== 'folder') {
        continue
      }
      workspaces.push({
        id: ws.worktreeId,
        name: ws.name,
        kind: 'folder',
        isGitRepo: false,
        path: ws.rootPath
      })
    }
  }

  return {
    count: workspaces.length,
    workspaces
  }
}

export async function startCollabCodeTask(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: {
    repo: string
    spec: string
    title?: string
    baseBranch?: string
    branchName?: string
  }
): Promise<Record<string, unknown>> {
  if (!isOrcaSessionId(sessionId)) {
    throw new Error('Cannot start an isolated code worker without a canonical Orca session ID.')
  }
  const vettedRepos = listVettedLocalGitRepos(runtime)
  const rawSelector = input.repo.trim()
  const selectorNoPrefix = rawSelector.replace(/^id:/i, '').trim()
  const lowerSelector = selectorNoPrefix.toLowerCase()
  const matchedRepo =
    vettedRepos.find((r) => r.id === selectorNoPrefix) ??
    vettedRepos.find((r) => r.displayName.trim().toLowerCase() === lowerSelector) ??
    vettedRepos.find(
      (r) =>
        resolve(windowsFsPath(r.path)).toLowerCase() ===
        resolve(windowsFsPath(selectorNoPrefix)).toLowerCase()
    ) ??
    null
  if (!matchedRepo) {
    throw new Error(
      `Local Git repository "${rawSelector}" is not registered or not allowed for isolated coding. Call workspace_list first.`
    )
  }

  const baseBranch =
    validateSafeBranchArg(input.baseBranch, 'base_branch') ??
    (await resolveRepoDefaultBaseRef(matchedRepo))
  const branchName = validateSafeBranchArg(input.branchName, 'branch_name')
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
  const canonicalSession = canonicalOrcaSessionId(sessionId) || sessionId
  const callerWorkspaceId = folderWorkspaceKey(callerBot.folderWorkspaceId)
  const fromAddress = formatOrcaSessionAddress(canonicalSession)
  const orchestrationCaller: OrchestrationSessionCaller = Object.freeze({
    address: fromAddress,
    terminalHandle: null,
    paneKey: null,
    orcaSessionId: canonicalSession,
    sessionId: canonicalSession,
    workspaceId: callerWorkspaceId
  })

  const rawReceipt = await startWorker(
    {
      from: fromAddress,
      worktree: 'new-child',
      repo: `id:${matchedRepo.id}`,
      spec: scrub(input.spec),
      agent: 'pelago-direct',
      setup: 'skip',
      ...(input.title ? { taskTitle: scrub(input.title) } : {}),
      ...(baseBranch ? { baseBranch } : {}),
      ...(branchName ? { name: branchName } : {})
    },
    {
      runtime,
      orchestrationCaller
    }
  )

  const rec =
    rawReceipt && typeof rawReceipt === 'object' && !Array.isArray(rawReceipt)
      ? (rawReceipt as Record<string, unknown>)
      : {}
  const state = typeof rec.state === 'string' ? rec.state : 'unknown'
  if (state !== 'ready' && state !== 'starting') {
    const errDetail =
      typeof rec.lastError === 'string' && rec.lastError.trim()
        ? scrub(rec.lastError.trim())
        : `Isolated code worker failed to start (state=${state}).`
    throw new Error(errDetail)
  }

  const dispatchId = typeof rec.dispatchId === 'string' && rec.dispatchId ? rec.dispatchId : undefined
  const effects = Array.isArray(rec.effects) ? (rec.effects as Record<string, unknown>[]) : []
  const worktreeEffect = effects.find((e) => e && e.kind === 'worktree' && typeof e.id === 'string')
  const db = runtime.getOrchestrationDb?.()
  const worktreeId =
    (typeof worktreeEffect?.id === 'string' && worktreeEffect.id) ||
    (dispatchId ? (db?.getWorkerDispatch(dispatchId)?.worktree_id ?? undefined) : undefined)
  const wt = worktreeId
    ? await runtime
        .showManagedWorktree?.(`id:${worktreeId}`, LOCAL_EXECUTION_HOST_ID)
        .catch(() => null)
    : null

  return {
    ok: true,
    ...(dispatchId ? { dispatchId } : {}),
    ...(worktreeId ? { worktreeId } : {}),
    ...(wt?.branch ? { branch: wt.branch } : {}),
    repoId: matchedRepo.id,
    repoName: matchedRepo.displayName,
    agent: 'pelago-direct',
    status: state,
    note: 'Isolated branch coding worker started. End your turn now; Pelago will automatically wake you when it completes and attach its branch, diff stats, and test check results.'
  }
}
