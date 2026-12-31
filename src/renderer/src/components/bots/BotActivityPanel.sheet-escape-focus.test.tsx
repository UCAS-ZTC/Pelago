// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'

const mocks = vi.hoisted(() => ({
  bot: {
    id: 'bot-1',
    hostId: 'local',
    name: 'Mia',
    agent: 'pelago-direct',
    folder: 'mia',
    folderWorkspaceId: 'fw-mia'
  } as unknown as Bot
}))

vi.mock('./bot-workspace', () => ({
  useBotForWorkspace: () => mocks.bot,
  useBotGroupForWorkspace: () => null
}))

vi.mock('@/lib/bot-host-views', () => ({
  useBotHostOffline: () => false
}))

vi.mock('./use-bot-activity', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    useBotActivityAuthorityRead: () => ({ read: null })
  }
})

vi.mock('./use-bot-automation-delete', () => ({
  useBotAutomationDelete: () => ({ hidden: new Set() })
}))

vi.mock('./use-bot-now', () => ({
  useBotNow: () => ({ needs: [], working: false, stoppedForSignIn: [] }),
  useBotNeedsYouCount: () => 0
}))

vi.mock('../settings/bots/use-bot-picture-setting', () => ({
  useBotPictureSetting: () => ({})
}))

vi.mock('./BotPanelHeader', () => ({
  BotPanelHeader: () => (
    <button type="button" data-bot-panel-gear="">
      Settings
    </button>
  )
}))

vi.mock('./BotPanelStickyHeader', () => ({
  BOT_PANEL_STICKY_HEADER_CLEARANCE: '',
  BotPanelStickyHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}))

vi.mock('./items/use-bot-items', () => ({
  useBotItems: () => ({ read: null, landed: true, refreshFailed: false, retry: vi.fn() })
}))

vi.mock('./items/use-bot-items-seen-mark', () => ({
  useBotItemsSeenMark: () => '',
  useMarkBotItemsOpened: () => {}
}))

vi.mock('./items/use-bot-items-shown-list', () => ({
  useBotItemsShownList: () => ({
    groups: { needs_you: [], working: [], done: [], closed: [] },
    closedTotal: 0,
    loadMoreClosed: vi.fn()
  })
}))

vi.mock('./items/BotItemsSection', () => ({ BotItemsSection: () => null }))
vi.mock('./BotUpcomingSection', () => ({ BotUpcomingSection: () => null }))
vi.mock('./BotUpNextSection', () => ({ BotUpNextSection: () => null }))

vi.mock('./bot-connector-page', () => ({
  useResetOtherBotConnectorPage: () => {}
}))

vi.mock('../settings/bots/use-bot-home-file', () => ({
  useBotHome: () => ({ home: null })
}))

vi.mock('./settings-view/BotComputerPage', () => ({
  useBotComputerName: () => 'This computer'
}))

vi.mock('./settings-view/use-bot-picture-paste', () => ({
  useBotPicturePaste: () => vi.fn()
}))

vi.mock('./settings-view/BotSettingsRoot', () => ({
  BotSettingsRoot: ({ onDeleted }: { onDeleted: () => void }) => (
    <div data-testid="settings-root">
      <button type="button" onClick={onDeleted}>
        Remove employee
      </button>
    </div>
  )
}))

vi.mock('./settings-view/BotSettingsSubpage', () => ({
  BotSettingsSubpage: () => (
    <div data-testid="settings-subpage">
      <button type="button">Subpage action</button>
    </div>
  )
}))

import BotActivityPanel from './BotActivityPanel'
import {
  readBotSettingsPlace,
  setBotSettingsPlace
} from './settings-view/bot-settings-place'

const initialStore = useAppStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState({ ...initialStore, activeWorktreeId: 'folder:fw-mia' }, true)
  setBotSettingsPlace('panel', null)
})

afterEach(() => {
  cleanup()
  setBotSettingsPlace('panel', null)
  useAppStore.setState(initialStore, true)
})

describe('BotActivityPanel settings Sheet Escape and focus restoration (Y33)', () => {
  it('handles Escape once on a settings subpage without double-stepping out of the Sheet', async () => {
    setBotSettingsPlace('panel', { botId: 'bot-1', page: 'memory' })
    render(<BotActivityPanel />)

    const subpageBtn = document.querySelector('[data-testid="settings-subpage"] button') as HTMLButtonElement
    expect(subpageBtn).not.toBeNull()
    subpageBtn.focus()

    // Simulate a single Escape key press reaching both React bubbling and Radix DismissableLayer.
    act(() => {
      fireEvent.keyDown(subpageBtn, { key: 'Escape', bubbles: true, cancelable: true })
    })

    // After ONE Escape on a subpage, settings must stay open at the root (page: null), NOT close the sheet.
    await waitFor(() => {
      expect(readBotSettingsPlace('panel')).toEqual({ botId: 'bot-1', page: null })
    })
  })

  it('does not steal focus to the gear button when settings closes while focus is outside the sheet or after bot deletion', async () => {
    const outsideInput = document.createElement('input')
    document.body.appendChild(outsideInput)

    try {
      setBotSettingsPlace('panel', { botId: 'bot-1', page: null })
      render(<BotActivityPanel />)

      const gear = document.querySelector('[data-bot-panel-gear]') as HTMLButtonElement
      expect(gear).not.toBeNull()

      // Focus moves outside the sheet before external close -> gear must NOT steal focus.
      outsideInput.focus()
      expect(document.activeElement).toBe(outsideInput)

      act(() => {
        setBotSettingsPlace('panel', null)
      })
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
      expect(document.activeElement).toBe(outsideInput)

      // Reopen, focus inside sheet, then close via onDeleted -> gear must NOT steal focus.
      act(() => {
        setBotSettingsPlace('panel', { botId: 'bot-1', page: null })
      })
      const removeBtn = document.querySelector('[data-testid="settings-root"] button') as HTMLButtonElement
      expect(removeBtn).not.toBeNull()
      removeBtn.focus()
      fireEvent.click(removeBtn)
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
      expect(document.activeElement).not.toBe(gear)
    } finally {
      outsideInput.remove()
    }
  })
})
