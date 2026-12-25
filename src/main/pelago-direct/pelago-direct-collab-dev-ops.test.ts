import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const mockGetConnection = vi.hoisted(() => vi.fn())
const mockStartWorker = vi.hoisted(() => vi.fn())
const mockCollectNonBotWorkspaces = vi.hoisted(() => vi.fn(async () => []))

vi.mock('../ssh/targets/ssh-target-registry', () => ({
  getSshConnectionManager: () => ({ getConnection: mockGetConnection })
}))

vi.mock('../runtime/rpc/methods/orchestration/worker/worker-start-method', () => ({
  startWorker: mockStartWorker
}))

vi.mock('../bots/pelago-registered-workspaces-prompt', () => ({
  collectRuntimeRegisteredNonBotWorkspaces: mockCollectNonBotWorkspaces
}))

vi.mock('./pelago-direct-model-catalog', () => ({
  collectActiveModelFabricVaultSecrets: vi.fn(async () => [])
}))

import {
  classifyCollabRepoHost,
  listCollabWorkspaces,
  listVettedCodingRepos,
  startCollabCodeTask
} from './pelago-direct-collab-dev-ops'

const callerBot: Bot = {
  id: 'bot-eng',
  name: 'Engineer',
  agent: 'pelago-direct',
  hostId: 'local',
  folderWorkspaceId: 'fw-bot'
} as unknown as Bot

function makeRepo(partial: Partial<Repo> & { id: string; path: string; displayName: string }): Repo {
  return {
    kind: 'git',
    worktreeBaseRef: 'main',
    ...partial
  } as Repo
}

function makeRuntime(repos: Repo[]): OrcaRuntimeService {
  return {
    listVisibleRepos: () => repos,
    listManagedWorktrees: vi.fn(async () => ({ worktrees: [] })),
    showManagedWorktree: vi.fn(async () => ({ branch: 'feat/remote-task' })),
    getOrchestrationDb: () => ({
      listDispatchLinksCreatedByAny: () => [],
      getWorkerDispatch: () => null
    }),
    bots: { list: () => [callerBot] },
    pelagoOrg: {
      listDelegations: vi.fn(async () => []),
      listDepartments: vi.fn(async () => [])
    }
  } as unknown as OrcaRuntimeService
}

describe('pelago-direct-collab-dev-ops remote repo support (R1-27)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockStartWorker.mockResolvedValue({
      state: 'ready',
      dispatchId: 'disp-1',
      effects: [{ kind: 'worktree', id: 'wt-1' }]
    })
  })

  it('lists local, WSL runtime, and SSH repos with host metadata and connection status', async () => {
    mockGetConnection.mockImplementation((id: string) =>
      id === 'ssh-online'
        ? { getState: () => ({ status: 'connected' }) }
        : { getState: () => ({ status: 'disconnected' }) }
    )
    const repos = [
      makeRepo({ id: 'repo-local', displayName: 'local-app', path: 'D:/work/local-app' }),
      makeRepo({
        id: 'repo-wsl',
        displayName: 'wsl-service',
        path: '/home/dev/wsl-service',
        executionHostId: 'runtime:wsl-ubuntu'
      }),
      makeRepo({
        id: 'repo-ssh-up',
        displayName: 'prod-api',
        path: '/srv/prod-api',
        connectionId: 'ssh-online'
      }),
      makeRepo({
        id: 'repo-ssh-down',
        displayName: 'staging-api',
        path: '/srv/staging-api',
        connectionId: 'ssh-offline'
      })
    ]
    const runtime = makeRuntime(repos)
    expect(listVettedCodingRepos(runtime).map((r) => r.id)).toEqual([
      'repo-local',
      'repo-wsl',
      'repo-ssh-up',
      'repo-ssh-down'
    ])

    const result = await listCollabWorkspaces(runtime, callerBot, 'orca_sess_001', { kind: 'repo' })
    const list = result.workspaces as Record<string, unknown>[]
    expect(list).toHaveLength(4)
    expect(list.find((w) => w.id === 'repo-wsl')).toMatchObject({
      hostKind: 'wsl',
      hostId: 'runtime:wsl-ubuntu',
      status: 'connected'
    })
    expect(list.find((w) => w.id === 'repo-ssh-up')).toMatchObject({
      hostKind: 'ssh',
      status: 'connected'
    })
    expect(list.find((w) => w.id === 'repo-ssh-down')).toMatchObject({
      hostKind: 'ssh',
      status: 'disconnected'
    })
  })

  it('passes `on: environmentId` when starting code task on WSL runtime repo', async () => {
    const wslRepo = makeRepo({
      id: 'repo-wsl',
      displayName: 'wsl-service',
      path: '/home/dev/wsl-service',
      executionHostId: 'runtime:wsl-ubuntu'
    })
    const runtime = makeRuntime([wslRepo])
    const res = await startCollabCodeTask(runtime, callerBot, 'orca_sess_001', {
      repo: 'repo-wsl',
      spec: 'Implement health endpoint'
    })
    expect(res.ok).toBe(true)
    expect(res.hostKind).toBe('wsl')
    expect(mockStartWorker).toHaveBeenCalledWith(
      expect.objectContaining({
        repo: 'id:repo-wsl',
        agent: 'pelago-direct',
        on: 'wsl-ubuntu'
      }),
      expect.anything()
    )
  })

  it('blocks disconnected SSH repository with actionable error before dispatching worker', async () => {
    mockGetConnection.mockReturnValue({ getState: () => ({ status: 'disconnected' }) })
    const sshRepo = makeRepo({
      id: 'repo-ssh-down',
      displayName: 'staging-api',
      path: '/srv/staging-api',
      connectionId: 'ssh-offline'
    })
    expect(classifyCollabRepoHost(sshRepo).status).toBe('disconnected')
    const runtime = makeRuntime([sshRepo])
    await expect(
      startCollabCodeTask(runtime, callerBot, 'orca_sess_001', {
        repo: 'staging-api',
        spec: 'Fix route'
      })
    ).rejects.toThrow(/disconnected/i)
    expect(mockStartWorker).not.toHaveBeenCalled()
  })
})
