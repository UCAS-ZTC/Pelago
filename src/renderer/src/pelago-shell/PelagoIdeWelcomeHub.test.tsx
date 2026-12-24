// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { computePelagoBaseVisibility } from './pelago-ide-shell-visibility'
import { PelagoEngineeringNarrowDrawer } from './PelagoEngineeringNarrowDrawer'
import { PelagoIdeWelcomeHub, openLocalFolderWithOneStepPicker } from './PelagoIdeWelcomeHub'
import {
  PELAGO_RECENT_WORKSPACES_STORAGE_KEY,
  buildMergedRecentWorkspaces,
  filterRecentWorkspaces,
  recordRecentWorkspace,
  removeRecentWorkspaceItem,
  reopenRecentWorkspace,
  resetRecentWorkspacesCacheForTest,
  togglePinRecentWorkspaceItem
} from './pelago-recent-workspaces'
import { getPelagoIdeLayoutState, setPelagoIdeLeftOpen, setPelagoIdeLeftTab } from './pelago-ide-layout-store'

const mocks = vi.hoisted(() => ({
  activateAndRevealWorkspaceWithOutcome: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspaceWithOutcome: mocks.activateAndRevealWorkspaceWithOutcome
}))

vi.mock('sonner', () => ({
  toast: {
    error: mocks.toastError,
    warning: vi.fn(),
    success: vi.fn(),
    info: vi.fn()
  }
}))

const initialStoreState = useAppStore.getState()

describe('PelagoIdeWelcomeHub & Empty-State IDE Shell (R4-1A)', () => {
  beforeEach(() => {
    window.localStorage.removeItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY)
    resetRecentWorkspacesCacheForTest()
    mocks.activateAndRevealWorkspaceWithOutcome.mockReset()
    mocks.toastError.mockReset()
    useAppStore.setState(initialStoreState, true)
    setPelagoIdeLeftOpen(false)
    setPelagoIdeLeftTab('explorer')
  })

  afterEach(() => {
    cleanup()
    window.localStorage.removeItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY)
    resetRecentWorkspacesCacheForTest()
    useAppStore.setState(initialStoreState, true)
  })

  it('keeps the 4-zone Engineering IDE shell mounted and activates Welcome Hub when no workspace is selected', () => {
    const vis = computePelagoBaseVisibility({
      layout: {
        activeView: 'terminal',
        zenMode: false,
        sidebarOpen: false,
        creationLayoutActive: false
      },
      isEngineeringMode: true,
      narrowMode: false,
      projectsTreeOpen: false,
      hasContextEntity: false,
      contextDrawerOpen: false,
      activeWorktreeId: null,
      hasBotOrGroup: false,
      showVaultRightSidebar: false,
      sidebarMode: 'expanded'
    })

    expect(vis.showCursorIdeLayout).toBe(true)
    expect(vis.showDedicatedIdeEditor).toBe(false)
    expect(vis.showWelcomeHub).toBe(true)
  })

  it('renders 3 action cards without Orca brand leaks and wires Clone / Remote modal entries', () => {
    const openModal = vi.fn()
    useAppStore.setState({ openModal })

    render(<PelagoIdeWelcomeHub />)

    const hub = document.querySelector('[data-pelago-ide-welcome-hub]')
    expect(hub).not.toBeNull()
    expect(hub?.textContent).toContain('Pelago IDE')
    expect(hub?.textContent).not.toMatch(/\bOrca\b/)

    expect(document.querySelector('[data-pelago-welcome-action="open-local"]')).not.toBeNull()
    const cloneBtn = document.querySelector('[data-pelago-welcome-action="clone-repo"]') as HTMLButtonElement
    const remoteBtn = document.querySelector('[data-pelago-welcome-action="connect-remote"]') as HTMLButtonElement
    expect(cloneBtn).not.toBeNull()
    expect(remoteBtn).not.toBeNull()

    fireEvent.click(cloneBtn)
    expect(openModal).toHaveBeenCalledWith('add-repo', {
      entryRequest: { id: expect.any(Number), kind: 'clone', hostId: LOCAL_EXECUTION_HOST_ID }
    })

    fireEvent.click(remoteBtn)
    expect(openModal).toHaveBeenCalledWith('add-repo', {
      entryRequest: { id: expect.any(Number), kind: 'remote', hostId: LOCAL_EXECUTION_HOST_ID }
    })
  })

  it('opens a plain non-Git local folder in 1 step without opening NonGitFolderDialog', async () => {
    const pickFolders = vi.fn().mockResolvedValue(['D:\\Projects\\plain-notes'])
    const scanNestedRepos = vi.fn().mockResolvedValue({
      selectedPathKind: 'non_git_folder',
      repos: []
    })
    const addNonGitFolder = vi.fn().mockResolvedValue({ id: 'folder-1' })
    const openModal = vi.fn()
    const originalApi = (window as unknown as { api?: unknown }).api
    Object.assign(window, { api: { repos: { pickFolders } } })
    useAppStore.setState({ scanNestedRepos, addNonGitFolder, openModal })

    try {
      await openLocalFolderWithOneStepPicker()
      expect(pickFolders).toHaveBeenCalledOnce()
      expect(scanNestedRepos).toHaveBeenCalledWith('D:\\Projects\\plain-notes', undefined, {
        scanId: expect.any(String),
        runtimeEnvironmentId: null
      })
      expect(addNonGitFolder).toHaveBeenCalledWith('D:\\Projects\\plain-notes', {
        runtimeEnvironmentId: null
      })
      expect(openModal).not.toHaveBeenCalled()
    } finally {
      Object.assign(window, { api: originalApi })
    }
  })

  it('supports Recent Workspaces pin, filter, remove, and host-binding lock on reopen', () => {
    const baseTime = 4_000_000_000_000
    recordRecentWorkspace({
      id: 'wt-local',
      hostId: LOCAL_EXECUTION_HOST_ID,
      name: 'alpha-local',
      path: 'D:\\repos\\alpha-local',
      branch: 'main',
      kind: 'git',
      hostKind: 'local',
      hostLabel: '',
      lastOpenedAt: baseTime + 100
    })
    recordRecentWorkspace({
      id: 'wt-ssh',
      hostId: 'ssh:prod-box',
      name: 'beta-remote',
      path: '/srv/beta-remote',
      branch: 'release',
      kind: 'git',
      hostKind: 'ssh',
      hostLabel: 'prod-box',
      lastOpenedAt: baseTime + 200
    })

    const initial = buildMergedRecentWorkspaces({
      records: JSON.parse(
        window.localStorage.getItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY) || '[]'
      ),
      repos: [],
      worktrees: [],
      folders: [],
      projectGroups: [],
      runtimeEnvironments: [],
      sshTargetLabels: new Map([['prod-box', 'Prod Box']])
    })
    expect(initial.map((item) => item.name)).toEqual(['beta-remote', 'alpha-local'])

    const alpha = initial.find((item) => item.name === 'alpha-local')!
    togglePinRecentWorkspaceItem(alpha)
    const afterPin = buildMergedRecentWorkspaces({
      records: JSON.parse(
        window.localStorage.getItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY) || '[]'
      ),
      repos: [],
      worktrees: [],
      folders: [],
      projectGroups: [],
      runtimeEnvironments: [],
      sshTargetLabels: new Map([['prod-box', 'Prod Box']])
    })
    expect(afterPin[0]?.name).toBe('alpha-local')
    expect(afterPin[0]?.pinned).toBe(true)

    expect(filterRecentWorkspaces(afterPin, 'prod box').map((i) => i.name)).toEqual(['beta-remote'])
    expect(filterRecentWorkspaces(afterPin, '/srv/').map((i) => i.name)).toEqual(['beta-remote'])

    mocks.activateAndRevealWorkspaceWithOutcome.mockReturnValue({ ok: true })
    const remoteItem = afterPin.find((item) => item.name === 'beta-remote')!
    reopenRecentWorkspace(remoteItem)
    expect(mocks.activateAndRevealWorkspaceWithOutcome).toHaveBeenCalledWith('wt-ssh', {
      navigationIntent: 'user-open',
      executionHostId: 'ssh:prod-box'
    })

    removeRecentWorkspaceItem(remoteItem)
    const afterRemove = buildMergedRecentWorkspaces({
      records: JSON.parse(
        window.localStorage.getItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY) || '[]'
      ),
      repos: [],
      worktrees: [],
      folders: [],
      projectGroups: [],
      runtimeEnvironments: [],
      sshTargetLabels: new Map()
    })
    expect(afterRemove.map((item) => item.name)).toEqual(['alpha-local'])

    mocks.activateAndRevealWorkspaceWithOutcome.mockReturnValue({
      refused: { reason: 'missing', failureNotified: false }
    })
    reopenRecentWorkspace(afterRemove[0]!)
    expect(mocks.toastError).toHaveBeenCalledOnce()
  })

  it('activates Projects & Worktrees tree cleanly in narrow Engineering Mode even when no workspace is active', () => {
    const onOpenProjectsTree = vi.fn()
    const setSidebarOpen = vi.fn()
    useAppStore.setState({ setSidebarOpen })

    render(
      <PelagoEngineeringNarrowDrawer
        appVersion="0.1.30"
        activeView="terminal"
        isCodeProjectView={true}
        projectsTreeActive={false}
        isWebClient={false}
        onOpenProjectsTree={onOpenProjectsTree}
        onOpenWhatsNew={vi.fn()}
      />
    )

    const worktreesBtn = document.querySelector('[data-pelago-ide-rail="worktrees"]') as HTMLButtonElement
    expect(worktreesBtn).not.toBeNull()
    fireEvent.click(worktreesBtn)

    expect(setSidebarOpen).toHaveBeenCalledWith(true)
    expect(getPelagoIdeLayoutState().leftTab).toBe('worktrees')
    expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
    expect(onOpenProjectsTree).toHaveBeenCalledOnce()
    expect(screen.getByText('Pelago IDE')).toBeTruthy()
  })
})
