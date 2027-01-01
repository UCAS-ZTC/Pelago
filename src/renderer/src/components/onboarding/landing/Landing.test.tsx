// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { useAppStore } from '@/store/index'
import { ModelsSettingsPane } from '../../settings/models/ModelsSettingsPane'

vi.mock('./landing-preflight-runtime', () => ({
  useLandingPreflightRuntime: () => ({ preflightIssues: [] })
}))
vi.mock('./LandingRecentWorkspaces', () => ({
  LandingRecentWorkspaces: () => null
}))
vi.mock('@/pelago-shell/pelago-topbar-context', () => ({
  usePelagoTopBarMounted: () => true
}))
vi.mock('@/components/settings/bots/ztc-shared/PelagoModelFabricSection', () => ({
  PelagoModelFabricSection: () => <div data-testid="model-fabric-section" />
}))

import Landing from './Landing'

const initialStoreState = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStoreState, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStoreState, true)
})

describe('[R2-32] Landing empty Projects CTA hierarchy & ModelsSettingsPane single arrow', () => {
  it('promotes Add project as primary CTA, demotes Command Center, and disables Create workspace with Tooltip when 0 projects exist', () => {
    const openModal = vi.fn()
    const setActiveView = vi.fn()
    useAppStore.setState({
      repos: [],
      openModal,
      setActiveView
    })

    render(<Landing />)

    const addProjectBtn = screen.getByRole('button', { name: /Add project/i })
    const commandCenterBtn = screen.getByRole('button', { name: /Open Briefing/i })
    const createWorkspaceBtn = screen.getByRole('button', {
      name: /Create workspace/i
    }) as HTMLButtonElement

    expect(addProjectBtn.getAttribute('data-variant')).toBe('default')
    expect(commandCenterBtn.getAttribute('data-variant')).toBe('outline')
    expect(createWorkspaceBtn.disabled).toBe(true)

    const tooltipWrapper = createWorkspaceBtn.closest('span[title]')
    expect(tooltipWrapper?.getAttribute('title')).toBe(
      'Add a project first before creating a workspace.'
    )

    fireEvent.click(addProjectBtn)
    expect(openModal).toHaveBeenCalledWith('add-repo')
    // Do not advertise the Create workspace shortcut while the CTA itself is disabled.
    expect(screen.queryAllByText(/Create workspace/i)).toHaveLength(1)
  })

  it('enables Create workspace when only folder projectGroups exist with zero git repos', () => {
    const openModal = vi.fn()
    useAppStore.setState({
      repos: [],
      projectGroups: [
        {
          id: 'group-1',
          name: 'Scratch Folders',
          parentPath: '/tmp/scratch-folders'
        } as unknown as NonNullable<typeof initialStoreState.projectGroups>[number]
      ],
      openModal
    })

    render(<Landing />)

    const createBtn = screen.getByRole('button', {
      name: /Create workspace/i
    }) as HTMLButtonElement
    expect(createBtn.disabled).toBe(false)
    fireEvent.click(createBtn)
    expect(openModal).toHaveBeenCalledWith('new-workspace-composer', { telemetrySource: 'unknown' })
  })

  it('enables Create worktree when projects exist', () => {
    const openModal = vi.fn()
    const repo = {
      id: 'repo-1',
      displayName: 'Pelago',
      path: '/tmp/pelago',
      kind: 'git'
    } as unknown as Repo
    useAppStore.setState({
      repos: [repo],
      openModal
    })

    render(<Landing />)

    const createBtn = screen.getByRole('button', {
      name: /Create worktree/i
    }) as HTMLButtonElement
    expect(createBtn.disabled).toBe(false)
    fireEvent.click(createBtn)
    expect(openModal).toHaveBeenCalledWith('new-workspace-composer', { telemetrySource: 'unknown' })
  })

  it('renders ModelsSettingsPane Open Hub button without literal duplicate arrow character', () => {
    render(
      <ModelsSettingsPane
        settings={{
          ...getDefaultSettings('/tmp/pelago'),
          pelagoEnabledExternalAgents: []
        }}
        hostScope={{ target: { kind: 'local' }, available: true }}
      />
    )

    const hubBtn = screen.getByRole('button', { name: /Open Model Routing Center/i })
    expect(hubBtn.textContent).not.toContain('↗')
    expect(hubBtn.querySelectorAll('svg')).toHaveLength(1)
  })
})
