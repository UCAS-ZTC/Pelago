// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { PelagoTopBarMountedContext } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'
import SkillsPage from './SkillsPage'

const mocks = vi.hoisted(() => ({
  discoverSkills: vi.fn(),
  readZtcSharedHub: vi.fn(),
  runtimeTarget: { kind: 'local' } as const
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

const initialStore = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStore, true)
  useAppStore.setState((state) => ({
    activeModal: 'none',
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: false }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial settings stub for test.
        ({ pelagoCloudCompatEnabled: false } as unknown as typeof state.settings)
  }))
  mocks.discoverSkills.mockResolvedValue({
    skills: [
      {
        id: 'skill-1',
        name: 'deploy-checklist',
        description: 'Pre-release deploy verification steps.',
        providers: ['agent-skills'],
        sourceKind: 'home',
        sourceLabel: '~/.codex/skills',
        rootPath: '/home/dev/.codex/skills',
        directoryPath: '/home/dev/.codex/skills/deploy-checklist',
        skillFilePath: '/home/dev/.codex/skills/deploy-checklist/SKILL.md',
        installed: true,
        updatedAt: 1700000000000
      }
    ],
    sources: [],
    roots: []
  })
  mocks.readZtcSharedHub.mockResolvedValue({ sharedSkills: [] })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload stub.
  window.api = {
    ...window.api,
    agents: { detectAgents: vi.fn(async () => []) },
    skills: {
      listOwnedShares: vi.fn(async () => ({ ok: true, shares: [] })),
      revokeShare: vi.fn(),
      onInstallProgress: () => () => {}
    }
  } as unknown as typeof window.api
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('SkillsPage responsive rail container, pinned toolbar/selection bar, and search shortcut', () => {
  it('wraps the hub canvas in rail-page-container and keeps toolbar outside the scroll region', async () => {
    const { container } = render(
      <PelagoTopBarMountedContext.Provider value={true}>
        <TooltipProvider>
          <SkillsPage />
        </TooltipProvider>
      </PelagoTopBarMountedContext.Provider>
    )

    await waitFor(() => {
      expect(screen.getByText('deploy-checklist')).toBeTruthy()
    })

    const canvas = container.querySelector('[data-skills-page-hub-canvas="true"]')
    expect(canvas).not.toBeNull()
    expect(canvas?.closest('.rail-page-container')).not.toBeNull()

    const scrollRegion = container.querySelector('.rail-page-scroll-region')
    const toolbar = container.querySelector('[data-skills-hub-toolbar]')
    expect(scrollRegion).not.toBeNull()
    expect(toolbar).not.toBeNull()
    // Toolbar (and bulk selection header that replaces it) stays pinned outside the scroller.
    expect(scrollRegion?.contains(toolbar!)).toBe(false)
  })

  it('wraps skills search in RailPageSearch so narrow trigger, shortcut hint, and Mod+F focus work', async () => {
    const { container } = render(
      <PelagoTopBarMountedContext.Provider value={true}>
        <TooltipProvider>
          <SkillsPage />
        </TooltipProvider>
      </PelagoTopBarMountedContext.Provider>
    )

    await waitFor(() => {
      expect(screen.getByText('deploy-checklist')).toBeTruthy()
    })

    const railSearch = container.querySelector('[data-rail-page-search]')
    expect(railSearch).not.toBeNull()
    expect(container.querySelector('[data-rail-page-search-trigger]')).not.toBeNull()

    const input = screen.getByRole('textbox', { name: /Search skills/i }) as HTMLInputElement
    Object.defineProperty(input, 'checkVisibility', { configurable: true, value: () => true })
    input.getClientRects = () =>
      ({
        length: 1,
        0: { width: 120, height: 28 },
        item: () => ({ width: 120, height: 28 }),
        [Symbol.iterator]: function* () {
          yield { width: 120, height: 28 }
        }
      }) as unknown as DOMRectList
    input.blur()
    expect(document.activeElement).not.toBe(input)

    fireEvent.keyDown(window, {
      key: 'f',
      ...(getShortcutPlatform() === 'darwin' ? { metaKey: true } : { ctrlKey: true })
    })
    expect(document.activeElement).toBe(input)
  })
})
