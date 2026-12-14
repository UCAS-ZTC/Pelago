// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { PelagoDomainSubBar } from '@/components/app-rail/PelagoDomainSubBar'
import SkillsPage from './SkillsPage'

const mocks = vi.hoisted(() => ({
  discoverSkills: vi.fn(),
  listOwnedShares: vi.fn()
}))

const LOCAL_TARGET = { kind: 'local' } as const

vi.mock('@/runtime/skills/configuration/runtime-skills-client', () => ({
  discoverSkillsForRuntimeTarget: (...args: unknown[]) => mocks.discoverSkills(...args)
}))
vi.mock('@/hooks/skills/discovery/use-active-skill-discovery-runtime-target', () => ({
  useActiveSkillDiscoveryRuntimeTarget: () => LOCAL_TARGET
}))
vi.mock('./catalog/use-skill-discovery-host-label', () => ({
  useSkillDiscoveryHostLabel: () => null
}))
vi.mock('./deletion/use-skill-delete-flow', () => ({
  useSkillDeleteFlow: () => ({
    supported: true,
    unsupportedReason: null,
    running: false,
    result: null,
    reprobe: vi.fn(),
    requestDelete: vi.fn(),
    dismissResult: vi.fn()
  })
}))
vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => false
}))

function setCloudCompat(enabled: boolean): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: enabled }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({ pelagoCloudCompatEnabled: enabled } as unknown as typeof state.settings)
  }))
}

beforeEach(() => {
  setCloudCompat(false)
  mocks.discoverSkills.mockReset()
  mocks.discoverSkills.mockResolvedValue({
    skills: [],
    sources: [],
    roots: []
  })
  mocks.listOwnedShares.mockReset()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload bridge mock for skills test.
  window.api = {
    ...window.api,
    agents: {
      detectAgents: vi.fn(async () => [])
    },
    skills: {
      listOwnedShares: mocks.listOwnedShares,
      revokeShare: vi.fn(),
      onInstallProgress: () => () => {}
    }
  } as unknown as typeof window.api
})

afterEach(() => {
  cleanup()
  setCloudCompat(false)
})

describe('SkillsPage & PelagoDomainSubBar dead cloud skill sharing gate', () => {
  it('hides Share skills, Install from link, and Shared links in SkillsPage when pelagoCloudCompatEnabled is false', async () => {
    render(
      <TooltipProvider>
        <SkillsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText(/No skills found/i)).toBeTruthy()
    })

    expect(screen.queryByRole('button', { name: /Share skills/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Install from link/i })).toBeNull()
    expect(screen.queryByText(/Shared links/i)).toBeNull()
    expect(mocks.listOwnedShares).not.toHaveBeenCalled()
  })

  it('shows Share skills, Install from link, and Shared links when pelagoCloudCompatEnabled is true', async () => {
    setCloudCompat(true)
    mocks.listOwnedShares.mockResolvedValue({ status: 'ok', value: [] })
    render(
      <TooltipProvider>
        <SkillsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText(/No skills found/i)).toBeTruthy()
    })

    expect(screen.getByRole('button', { name: /Share skills/i })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Install from link/i }).length).toBeGreaterThan(0)
    expect(screen.getByText(/Shared links/i)).toBeTruthy()
  })

  it('hides Skill sharing, Shared links, Plugins, and Artifact sharing settings in PelagoDomainSubBar when standalone', () => {
    useAppStore.setState({ activeView: 'skills' })
    const { rerender } = render(<PelagoDomainSubBar />)
    expect(screen.queryByRole('button', { name: /Skill sharing/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Shared links/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Plugins$/i })).toBeNull()

    useAppStore.setState({ activeView: 'artifacts' })
    rerender(<PelagoDomainSubBar />)
    expect(screen.queryByRole('button', { name: /Sharing settings/i })).toBeNull()

    setCloudCompat(true)
    useAppStore.setState({ activeView: 'skills' })
    rerender(<PelagoDomainSubBar />)
    expect(screen.getByRole('button', { name: /Skill sharing/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Shared links/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Plugins$/i })).toBeTruthy()
  })
})
