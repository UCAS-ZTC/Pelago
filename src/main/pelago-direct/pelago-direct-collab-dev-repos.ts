// Repo host classification, vetting, and branch argument validation for Pelago Direct coding collaboration tools.
import { resolve } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  getExecutionHostLabel,
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../shared/execution-host/execution-host'
import { parseWslUncPath } from '../../shared/file-access/wsl-paths'
import type { Repo } from '../../shared/repository/repo-types'
import { botsRootFolder } from '../bots/bot-home'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { getDefaultBaseRefAsync } from '../git/refs/resolution/repo-default-base-ref'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { getSshConnectionManager } from '../ssh/targets/ssh-target-registry'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

const UNSAFE_BRANCH_TOKEN_RE = /\p{Cc}|\.\./u

export type CollabRepoHostKind = 'local' | 'wsl' | 'ssh' | 'remote'

export type CollabRepoHostMeta = {
  hostId: ExecutionHostId
  hostKind: CollabRepoHostKind
  hostLabel: string
  status: 'connected' | 'disconnected'
  environmentId?: string
  sshTargetId?: string
}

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

export function classifyCollabRepoHost(repo: Repo): CollabRepoHostMeta {
  const hostId = getRepoExecutionHostId(repo)
  const parsed = parseExecutionHostId(hostId)
  if (parsed?.kind === 'ssh' || repo.connectionId) {
    const sshTargetId = parsed?.kind === 'ssh' ? parsed.targetId : repo.connectionId!
    const conn = getSshConnectionManager()?.getConnection(sshTargetId)
    const connected = conn ? conn.getState().status === 'connected' : false
    return {
      hostId,
      hostKind: 'ssh',
      hostLabel: getExecutionHostLabel(hostId),
      status: connected ? 'connected' : 'disconnected',
      sshTargetId
    }
  }
  if (parsed?.kind === 'runtime') {
    const isWsl = /wsl/i.test(parsed.environmentId) || Boolean(parseWslUncPath(repo.path))
    return {
      hostId,
      hostKind: isWsl ? 'wsl' : 'remote',
      hostLabel: parsed.environmentId,
      status: 'connected',
      environmentId: parsed.environmentId
    }
  }
  const wsl = parseWslUncPath(repo.path)
  if (wsl) {
    return {
      hostId,
      hostKind: 'wsl',
      hostLabel: wsl.distro,
      status: 'connected'
    }
  }
  return {
    hostId: LOCAL_EXECUTION_HOST_ID,
    hostKind: 'local',
    hostLabel: getExecutionHostLabel(LOCAL_EXECUTION_HOST_ID),
    status: 'connected'
  }
}

export function listVettedCodingRepos(runtime: OrcaRuntimeService): Repo[] {
  const botsRoot = safeBotsRoot()
  const repos = runtime.listVisibleRepos?.() ?? runtime.listRepos?.() ?? []
  return repos.filter((repo) => {
    if (typeof repo.hiddenAt === 'number' || repo.kind === 'folder') {
      return false
    }
    const host = classifyCollabRepoHost(repo)
    return !(host.hostKind === 'local' && overlapsBotsRoot(repo.path, botsRoot))
  })
}

export async function resolveCollabRepoDefaultBaseRef(
  repo: Pick<Repo, 'path' | 'worktreeBaseRef'>,
  hostKind: CollabRepoHostKind
): Promise<string | undefined> {
  const configured = repo.worktreeBaseRef?.trim()
  if (configured) {
    return configured
  }
  if (hostKind === 'ssh' || hostKind === 'remote') {
    return undefined
  }
  const probed = await getDefaultBaseRefAsync(repo.path).catch(() => null)
  if (probed?.trim()) {
    return probed.trim()
  }
  const headBranch = await gitExecFileAsync(['symbolic-ref', '--short', 'HEAD'], {
    cwd: repo.path,
    timeout: 5_000
  })
    .then(({ stdout }) => stdout.trim())
    .catch(() => '')
  return headBranch || undefined
}

export function validateSafeCollabBranchArg(
  raw: string | undefined,
  field: string
): string | undefined {
  if (!raw?.trim()) {
    return undefined
  }
  const trimmed = raw.trim()
  if (trimmed.startsWith('-') || UNSAFE_BRANCH_TOKEN_RE.test(trimmed)) {
    throw new Error(
      `Invalid ${field} "${trimmed}": cannot start with "-" or contain ".." or control characters.`
    )
  }
  return trimmed
}

export function matchesCollabRepoPath(
  repo: Repo,
  rawSelector: string,
  hostKind: CollabRepoHostKind
): boolean {
  if (hostKind === 'ssh' || hostKind === 'remote') {
    const norm = (p: string) => p.trim().replaceAll('\\', '/').replace(/\/+$/, '')
    return norm(repo.path) === norm(rawSelector)
  }
  return (
    resolve(windowsFsPath(repo.path)).toLowerCase() ===
    resolve(windowsFsPath(rawSelector)).toLowerCase()
  )
}
