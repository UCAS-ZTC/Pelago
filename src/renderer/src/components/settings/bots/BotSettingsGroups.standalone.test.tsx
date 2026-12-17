// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../../shared/bot-types'
import { BotComputerGroup } from './BotSettingsGroups'
import { BotHostSignInButton } from '@/components/bots/BotHostSignInButton'
import { PluginFileTypeSuggestion } from '@/components/editor/plugin-editors/PluginFileTypeSuggestion'
import { RuntimePairingUrlGenerator } from '../runtime-environments/pairing/RuntimePairingUrlGenerator'

const mocks = vi.hoisted(() => ({
  suggestForFileType: vi.fn()
}))

vi.mock('@/lib/bot-catalog', () => ({
  useHostBots: () => []
}))

vi.mock('@/components/bots/google/google-connect-client', () => ({
  useGoogleHost: () => ({ status: 'ready', google: { accounts: [] } })
}))

vi.mock('@/components/bots/google/GoogleAccountSettings', () => ({
  GoogleAccountSettings: () => <div data-testid="google-account-settings" />
}))

vi.mock('@/components/bots/composio/ComposioKeyControl', () => ({
  ComposioKeyControl: () => <div data-testid="composio-key-control" />
}))

vi.mock('@/components/bots/composio/composio-key-client', () => ({
  useComposioEventsHolder: () => null
}))

vi.mock('@/lib/bot-linear-state', () => ({
  useBotLinear: () => ({ status: 'off' }),
  refreshBotLinear: vi.fn()
}))

vi.mock('@/lib/bot-github-state', () => ({
  useBotGitHub: () => ({ status: 'off' }),
  refreshBotGitHub: vi.fn()
}))

vi.mock('@/components/bots/use-bot-host-label', () => ({
  useBotHostLabel: () => null
}))

vi.mock('@/components/bots/bot-host-sign-in-from-here', () => ({
  BotHostSignInBlocked: () => null,
  useBotHostSignInFromHere: () => 'start'
}))

const initialStoreState = useAppStore.getState()

function setSettings(patch: Record<string, unknown>): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? ({ ...state.settings, ...patch } as typeof state.settings)
      : (patch as unknown as typeof state.settings)
  }))
}

describe('BotsSettingsGroups, PluginFileTypeSuggestion, BotHostSignInButton & RuntimePairing (P2-54d & P3-59b)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    mocks.suggestForFileType.mockResolvedValue({
      pluginKey: 'acme.pdf-viewer',
      name: 'PDF Viewer'
    })
    window.api = {
      ...window.api,
      plugins: { suggestForFileType: mocks.suggestForFileType },
      mobile: {
        listNetworkInterfaces: vi.fn().mockResolvedValue({ interfaces: [] })
      }
    } as unknown as typeof window.api
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('hides cloud-only connectors (Slack, Linear, GitHub) and Coming soon labels in standalone mode', () => {
    setSettings({ pelagoCloudCompatEnabled: false })
    render(
      <BotComputerGroup
        computer={{
          hostId: LOCAL_EXECUTION_HOST_ID,
          name: 'This Mac',
          local: true,
          state: 'live'
        }}
      />
    )
    expect(screen.getByText('Google')).toBeTruthy()
    expect(screen.queryByText('Slack')).toBeNull()
    expect(screen.queryByText('Linear')).toBeNull()
    expect(screen.queryByText('GitHub')).toBeNull()
    expect(screen.queryByText(/Coming soon/i)).toBeNull()
  })

  it('gates PluginFileTypeSuggestion on both pelagoCloudCompatEnabled and pluginSystemEnabled', async () => {
    setSettings({
      pelagoCloudCompatEnabled: false,
      pluginSystemEnabled: true,
      pluginFileTypeSuggestions: true
    })
    const { rerender } = render(<PluginFileTypeSuggestion filePath="/tmp/spec.pdf" />)
    expect(mocks.suggestForFileType).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /View plugin/i })).toBeNull()

    setSettings({
      pelagoCloudCompatEnabled: true,
      pluginSystemEnabled: true,
      pluginFileTypeSuggestions: true
    })
    rerender(<PluginFileTypeSuggestion filePath="/tmp/spec.pdf" />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /View plugin/i })).toBeTruthy()
    })
  })

  it('hides BotHostSignInButton in standalone mode so it cannot bounce to General settings', () => {
    const bot = { id: 'b1', hostId: LOCAL_EXECUTION_HOST_ID } as unknown as Bot
    setSettings({ pelagoCloudCompatEnabled: false })
    const { container, rerender } = render(<BotHostSignInButton bot={bot} onClose={vi.fn()} />)
    expect(container.innerHTML).toBe('')

    setSettings({ pelagoCloudCompatEnabled: true })
    rerender(<BotHostSignInButton bot={bot} onClose={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Sign in/i })).toBeTruthy()
  })

  it('uses Pelago branding instead of Orca in RuntimePairingUrlGenerator', () => {
    render(
      <TooltipProvider>
        <RuntimePairingUrlGenerator
          runtimeAccessGrants={[]}
          loadRuntimeAccessGrants={vi.fn(async () => {})}
          onAccessGrantRevoked={vi.fn()}
        />
      </TooltipProvider>
    )
    expect(screen.getByText(/Share this Pelago server/i)).toBeTruthy()
    expect(screen.queryByText(/Orca/i)).toBeNull()
  })
})
