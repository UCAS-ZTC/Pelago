// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SessionHistorySettingsPane } from './SessionHistorySettingsPane'

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => []
}))

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => false
}))

vi.mock('../runtime-environments/catalog/use-runtime-environment-catalog', () => ({
  useRuntimeEnvironmentCatalog: () => ({ environments: [], detailsByEnvironmentId: {} })
}))

vi.mock('../../session-search/use-session-search-status', () => ({
  useSessionSearchStatus: () => ({ status: null, failed: false })
}))

vi.mock('./SessionSearchAdvancedSection', () => ({
  SessionSearchAdvancedSection: () => <div data-testid="session-search-advanced" />
}))

const initialStoreState = useAppStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(initialStoreState, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStoreState, true)
})

describe('SessionHistorySettingsPane Open in sidebar availability', () => {
  it('keeps the Open button enabled on desktop even with zero projects, bots, or indexed files so users can open Vault search', () => {
    useAppStore.setState({
      activeView: 'settings',
      previousViewBeforeSettings: 'terminal',
      activeWorktreeId: null,
      worktreesByRepo: {},
      folderWorkspaces: []
    })

    render(
      <TooltipProvider>
        <SessionHistorySettingsPane
          settings={
            {
              pelagoEnabledExternalAgents: [],
              aiVaultSearch: { enabled: true }
            } as unknown as GlobalSettings
          }
          updateSettings={vi.fn(async () => {})}
        />
      </TooltipProvider>
    )

    const openBtn = screen.getByRole('button', { name: /^Open$/i }) as HTMLButtonElement
    expect(openBtn.disabled).toBe(false)

    fireEvent.click(openBtn)
    const state = useAppStore.getState()
    expect(state.activeView).toBe('terminal')
    expect(state.rightSidebarOpen).toBe(true)
    expect(state.rightSidebarTab).toBe('vault')
  })
})
