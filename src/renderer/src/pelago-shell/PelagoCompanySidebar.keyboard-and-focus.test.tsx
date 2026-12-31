// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  registerTitlebarSidebarToggle,
  unregisterTitlebarSidebarToggle
} from '@/app-shell/chrome/titlebar-sidebar-toggle-ref'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  usePelagoPublishedAttention: () => ({
    homeNeedsYou: 0,
    teamPendingApprovals: 0,
    activeDelegations: 0,
    workingAgents: 0
  })
}))

vi.mock('@/components/pelago-org/pelago-team-sidebar-sorting', () => ({
  useHostBotNeedsYouMap: () => new Map()
}))

vi.mock('@/lib/bot-catalog', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    useBotHomeWorkspaces: () => []
  }
})

import { PelagoCompanySidebar } from './PelagoCompanySidebar'

const initialStore = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStore, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('PelagoCompanySidebar keyboard roving focus and unmount handoff (Y03, Y04)', () => {
  it('supports vertical toolbar roving focus with ArrowDown/ArrowUp/Home/End in expanded mode', () => {
    const { container } = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <PelagoCompanySidebar
            hostId={LOCAL_EXECUTION_HOST_ID}
            bots={[]}
            groups={[]}
            activeBotId={null}
            appVersion="0.1.30"
            statusBarRendered
            mode="expanded"
            onOpenWhatsNew={vi.fn()}
            onOpenFeedback={vi.fn()}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )

    const toolbar = container.querySelector('[role="toolbar"][aria-orientation="vertical"]')
    expect(toolbar).not.toBeNull()

    const navButtons = Array.from(
      toolbar!.querySelectorAll<HTMLButtonElement>('[data-pelago-nav]')
    )
    expect(navButtons.length).toBeGreaterThanOrEqual(3)
    expect(navButtons.filter((btn) => btn.tabIndex === 0)).toHaveLength(1)

    navButtons[0]!.focus()
    fireEvent.keyDown(navButtons[0]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(navButtons[1])

    fireEvent.keyDown(navButtons[1]!, { key: 'End' })
    expect(document.activeElement).toBe(navButtons.at(-1))

    fireEvent.keyDown(navButtons.at(-1)!, { key: 'Home' })
    expect(document.activeElement).toBe(navButtons[0])

    fireEvent.keyDown(navButtons[0]!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(navButtons.at(-1))
  })

  it('supports vertical toolbar roving focus in 64px avatar rail mode', () => {
    const { container } = render(
      <TooltipProvider>
        <PelagoCompanySidebar
          hostId={LOCAL_EXECUTION_HOST_ID}
          bots={[]}
          groups={[]}
          activeBotId={null}
          appVersion="0.1.30"
          statusBarRendered
          mode="rail"
          onOpenWhatsNew={vi.fn()}
          onOpenFeedback={vi.fn()}
        />
      </TooltipProvider>
    )

    const toolbar = container.querySelector('[role="toolbar"][aria-orientation="vertical"]')
    expect(toolbar).not.toBeNull()

    const navButtons = Array.from(
      toolbar!.querySelectorAll<HTMLButtonElement>('[data-pelago-nav]')
    )
    expect(navButtons.length).toBeGreaterThanOrEqual(3)
    expect(navButtons.filter((btn) => btn.tabIndex === 0)).toHaveLength(1)

    navButtons[0]!.focus()
    fireEvent.keyDown(navButtons[0]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(navButtons[1])
  })

  it('hands focus to the registered titlebar sidebar toggle when expanded sidebar or avatar rail unmounts while focused', () => {
    const toggleBtn = document.createElement('button')
    document.body.appendChild(toggleBtn)
    registerTitlebarSidebarToggle(toggleBtn)

    try {
      const expanded = render(
        <ConfirmationDialogProvider>
          <TooltipProvider>
            <PelagoCompanySidebar
              hostId={LOCAL_EXECUTION_HOST_ID}
              bots={[]}
              groups={[]}
              activeBotId={null}
              appVersion="0.1.30"
              statusBarRendered
              mode="expanded"
              onOpenWhatsNew={vi.fn()}
              onOpenFeedback={vi.fn()}
            />
          </TooltipProvider>
        </ConfirmationDialogProvider>
      )
      const expandedBtn = expanded.container.querySelector(
        '[data-pelago-nav]'
      ) as HTMLButtonElement
      expandedBtn.focus()
      expect(document.activeElement).toBe(expandedBtn)
      expanded.unmount()
      expect(document.activeElement).toBe(toggleBtn)

      const rail = render(
        <TooltipProvider>
          <PelagoCompanySidebar
            hostId={LOCAL_EXECUTION_HOST_ID}
            bots={[]}
            groups={[]}
            activeBotId={null}
            appVersion="0.1.30"
            statusBarRendered
            mode="rail"
            onOpenWhatsNew={vi.fn()}
            onOpenFeedback={vi.fn()}
          />
        </TooltipProvider>
      )
      const railBtn = rail.container.querySelector('[data-pelago-nav]') as HTMLButtonElement
      railBtn.focus()
      expect(document.activeElement).toBe(railBtn)
      rail.unmount()
      expect(document.activeElement).toBe(toggleBtn)
    } finally {
      unregisterTitlebarSidebarToggle(toggleBtn)
      toggleBtn.remove()
    }
  })
})
