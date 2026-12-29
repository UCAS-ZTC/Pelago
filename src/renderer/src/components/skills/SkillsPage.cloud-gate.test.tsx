// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { PelagoDomainSubBar } from '@/components/app-rail/PelagoDomainSubBar'
import SkillsPage from './SkillsPage'

const mocks = vi.hoisted(() => ({
  discoverSkills: vi.fn(),
  listOwnedShares: vi.fn(),
  readZtcSharedHub: vi.fn(),
  runtimeTarget: { kind: 'local' } as { kind: 'local' } | null
}))

vi.mock('@/components/settings/bots/ztc-shared/ztc-shared-bot-client', () => ({
  readZtcSharedHub: (...args: unknown[]) => mocks.readZtcSharedHub(...args)
}))
vi.mock('@/runtime/skills/configuration/runtime-skills-client', () => ({
  discoverSkillsForRuntimeTarget: (...args: unknown[]) => mocks.discoverSkills(...args)
}))
vi.mock('@/hooks/skills/discovery/use-active-skill-discovery-runtime-target', () => ({
  useActiveSkillDiscoveryRuntimeTarget: () => mocks.runtimeTarget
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
  mocks.runtimeTarget = { kind: 'local' }
  mocks.discoverSkills.mockReset()
  mocks.discoverSkills.mockResolvedValue({
    skills: [],
    sources: [],
    roots: []
  })
  mocks.listOwnedShares.mockReset()
  mocks.readZtcSharedHub.mockReset()
  mocks.readZtcSharedHub.mockResolvedValue({
    sharedSkills: [
      {
        name: 'daily-briefing',
        description: 'Summarize team metrics and risks.',
        folder: 'daily-briefing'
      }
    ]
  })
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
    expect(screen.queryByText(/Manage installs/i)).toBeNull()
    expect(mocks.listOwnedShares).not.toHaveBeenCalled()

    // Pelago Direct team skills banner + actual shared skills from bots/_shared/skills are visible.
    expect(screen.getByText(/Company Shared Skills/i)).toBeTruthy()
    expect(screen.getByText('daily-briefing')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Manage in Shared Brain/i })).toBeTruthy()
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

  it('shows error with Retry in PelagoSharedSkillsCard on RPC failure and clears stale skills when runtimeTarget is null', async () => {
    mocks.readZtcSharedHub.mockRejectedValueOnce(new Error('Host unreachable'))
    const { rerender } = render(
      <TooltipProvider>
        <SkillsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(document.querySelector('[data-pelago-shared-skills-status="error"]')).not.toBeNull()
    })
    expect(screen.getByText(/Host unreachable/i)).toBeTruthy()

    // Clicking Retry recovers shared skills cleanly
    mocks.readZtcSharedHub.mockResolvedValueOnce({
      sharedSkills: [{ name: 'ops-audit', description: 'Run ops audit', folder: 'ops-audit' }]
    })
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }))
    await waitFor(() => {
      expect(screen.getByText('ops-audit')).toBeTruthy()
    })

    // Going offline (runtimeTarget = null) immediately clears stale shared skills
    mocks.runtimeTarget = null
    rerender(
      <TooltipProvider>
        <SkillsPage />
      </TooltipProvider>
    )
    expect(screen.queryByText('ops-audit')).toBeNull()
    expect(document.querySelector('[data-pelago-shared-skills-status="offline"]')).not.toBeNull()
  })

  it('opens SkillDetailDialog from a shared skill card and edits/saves SKILL.md in-app (P2-54a)', async () => {
    const readFile = vi.fn().mockResolvedValue({
      isBinary: false,
      content: '---\nname: "daily-briefing"\n---\n\nInitial instructions\n'
    })
    const writeFile = vi.fn().mockResolvedValue({ ok: true })
    mocks.readZtcSharedHub.mockResolvedValue({
      folder: '/home/user/.orca/bots/_shared',
      sharedSkills: [
        {
          name: 'daily-briefing',
          description: 'Summarize team metrics and risks.',
          folder: 'daily-briefing'
        }
      ]
    })
    window.api = {
      ...window.api,
      fs: { readFile, writeFile },
      shell: { openInFileManager: vi.fn().mockResolvedValue({ ok: true }) },
      ui: { writeClipboardText: vi.fn().mockResolvedValue(undefined) }
    } as unknown as typeof window.api

    render(
      <TooltipProvider>
        <SkillsPage />
      </TooltipProvider>
    )

    const cardButton = await screen.findByRole('button', { name: /daily-briefing/i })
    fireEvent.click(cardButton)

    await waitFor(() => {
      expect(readFile).toHaveBeenCalledWith({
        filePath: '/home/user/.orca/bots/_shared/skills/daily-briefing/SKILL.md',
        access: { kind: 'user-file' }
      })
    })
    expect(await screen.findByText(/Initial instructions/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Edit instructions/i }))
    const editor = screen.getByRole('textbox', { name: /Edit instructions/i })
    fireEvent.change(editor, {
      target: { value: '---\nname: "daily-briefing"\n---\n\nUpdated instructions\n' }
    })
    fireEvent.click(screen.getByRole('button', { name: /Save instructions/i }))

    await waitFor(() => {
      expect(writeFile).toHaveBeenCalledWith({
        filePath: '/home/user/.orca/bots/_shared/skills/daily-briefing/SKILL.md',
        content: '---\nname: "daily-briefing"\n---\n\nUpdated instructions\n',
        access: { kind: 'user-file' }
      })
    })
    expect(await screen.findByText(/Updated instructions/)).toBeTruthy()
  })
})
