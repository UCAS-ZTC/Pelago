// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'

vi.mock('@/components/sidebar/chrome/help-menu-controller', () => ({
  useHelpMenuController: () => ({
    items: null,
    dialog: null,
    handleMenuOpenChange: vi.fn()
  })
}))

vi.mock('@/components/setup-guide/setup-guide-progress-snapshot', () => ({
  useSetupGuideProgressSnapshot: () => null
}))

vi.mock('@/components/pelago-org/PelagoTeamChatSidebarSlot', () => ({
  useActiveTeamChatHostId: () => null
}))

vi.mock('./use-pelago-rail-attention', () => ({
  usePelagoRailAttention: () => ({ homeNeedsYou: 0, teamPendingApprovals: 0 })
}))

vi.mock('./workspace-list-region-presence', () => ({
  useWorkspaceListRegionPresent: () => false
}))

import { AppRail } from './AppRail'

const initialStore = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStore, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('AppRail keyboard navigation (Y03)', () => {
  it('lets ArrowDown on the bottom account button open the Radix menu instead of wrapping focus to the top item', () => {
    const { container } = render(
      <TooltipProvider>
        <AppRail listVisible={false} />
      </TooltipProvider>
    )

    const topBtn = container.querySelector(
      '[data-app-rail-item="pelago-home"]'
    ) as HTMLButtonElement | null
    const accountBtn = container.querySelector(
      '[data-app-rail-item="account"]'
    ) as HTMLButtonElement | null
    expect(topBtn).not.toBeNull()
    expect(accountBtn).not.toBeNull()
    accountBtn!.focus()
    expect(document.activeElement).toBe(accountBtn)

    fireEvent.keyDown(accountBtn!, { key: 'ArrowDown' })

    expect(document.activeElement).not.toBe(topBtn)
    expect(accountBtn!.getAttribute('aria-expanded')).toBe('true')
  })
})
