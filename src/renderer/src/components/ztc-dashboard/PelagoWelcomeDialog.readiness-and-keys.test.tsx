// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLanguageReadiness } from '@/i18n/language-readiness'

const store = vi.hoisted(() => ({
  settings: {
    uiLanguage: 'zh',
    pelagoOnboardingSeenVersion: '0'
  } as Record<string, unknown> | null,
  updateSettings: vi.fn(),
  openModal: vi.fn(),
  repos: [] as Record<string, unknown>[],
  activeModal: 'none'
}))

vi.mock('@/store/index', () => ({
  useAppStore: Object.assign((selector: (state: typeof store) => unknown) => selector(store), {
    getState: () => store
  })
}))
vi.mock('@/store/plugins/appearance/plugin-themes', () => ({
  usePluginThemes: () => [],
  usePluginTerminalThemes: () => []
}))
vi.mock('@/hooks/theme/use-system-prefers-dark', () => ({ useSystemPrefersDark: () => false }))
vi.mock('@/lib/agent-session/launch/inventory/useDetectedAgents', () => ({
  useDetectedAgents: () => ({
    detectedIds: [],
    isLoading: false,
    isRefreshing: false,
    detectionFailed: false,
    refresh: vi.fn()
  })
}))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [], createBot: vi.fn() }))
vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => ({
    providers: [],
    routeGroups: [],
    reload: vi.fn()
  })
}))
vi.mock('@/lib/bot-hosts', () => {
  const own = { hostId: 'local', target: { kind: 'local' } }
  return { ownBotHost: () => own, useLiveBotHosts: () => [own] }
})
vi.mock('@/lib/keyboard/shortcut-platform', () => ({
  getShortcutPlatform: () => 'win32'
}))

import { PelagoAutoWelcomeMount, PelagoWelcomeDialog } from './PelagoWelcomeDialog'

const initialLanguageState = useLanguageReadiness.getState()

beforeEach(() => {
  vi.clearAllMocks()
  store.settings = { uiLanguage: 'zh', pelagoOnboardingSeenVersion: '0' }
  store.activeModal = 'none'
  useLanguageReadiness.setState({ ...initialLanguageState, ready: false }, true)
})

afterEach(() => {
  cleanup()
  useLanguageReadiness.setState(initialLanguageState, true)
})

describe('PelagoWelcomeDialog language readiness, submit shortcut, and Escape confirmation (Y14, Y35, Y36)', () => {
  it('waits until UI language resources are ready before auto-opening the welcome wizard (Y14)', async () => {
    render(<PelagoAutoWelcomeMount />)
    expect(document.querySelector('[data-pelago-welcome-wizard]')).toBeNull()

    act(() => {
      useLanguageReadiness.setState({ ready: true })
    })

    await waitFor(() => {
      expect(document.querySelector('[data-pelago-welcome-wizard]')).not.toBeNull()
    })
  })

  it('advances to the next step on Ctrl+Enter outside text inputs (Y35)', () => {
    const onStepChange = vi.fn()
    render(
      <PelagoWelcomeDialog
        open
        step={1}
        onStepChange={onStepChange}
        onOpenChange={vi.fn()}
      />
    )

    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
    expect(onStepChange).toHaveBeenCalledWith(2)
  })

  it('asks for skip confirmation when pressing Escape instead of closing immediately and writing seen version (Y36)', async () => {
    const onOpenChange = vi.fn()
    render(
      <PelagoWelcomeDialog
        open
        step={2}
        onStepChange={vi.fn()}
        onOpenChange={onOpenChange}
      />
    )

    const wizard = document.querySelector('[data-pelago-welcome-wizard]') as HTMLElement
    expect(wizard).not.toBeNull()
    fireEvent.keyDown(wizard, { key: 'Escape' })

    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(store.updateSettings).not.toHaveBeenCalled()
    expect(await screen.findByText('Skip onboarding?')).toBeTruthy()

    // Choosing "No, keep going" closes the confirm dialog without dismissing the wizard.
    fireEvent.click(screen.getByRole('button', { name: 'No, keep going' }))
    expect(onOpenChange).not.toHaveBeenCalledWith(false)

    // Pressing Escape again and confirming Skip dismisses the wizard and marks seen.
    fireEvent.keyDown(wizard, { key: 'Escape' })
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(store.updateSettings).toHaveBeenCalledWith({
      pelagoOnboardingSeenVersion: expect.any(String)
    })
  })
})
