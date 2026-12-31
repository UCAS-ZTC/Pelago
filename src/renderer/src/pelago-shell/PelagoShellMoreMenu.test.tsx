// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  openHelpLink: vi.fn(),
  restartApp: vi.fn(async () => undefined)
}))

vi.mock('@/components/sidebar/chrome/help-link-open', () => ({
  openHelpLink: (...args: unknown[]) => mocks.openHelpLink(...args)
}))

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

import { PelagoSidebarFooter } from './PelagoSidebarFooter'
import { PelagoCompanySidebarRail } from './PelagoCompanySidebarRail'
import { PelagoEngineeringTopBarStrip } from './PelagoEngineeringTopBarStrip'
import { PelagoEngineeringNarrowDrawer } from './PelagoEngineeringNarrowDrawer'
import { PelagoShellDialogs } from './PelagoNarrowOverlays'

const initialStore = useAppStore.getState()

function openDropdownTrigger(button: HTMLElement): void {
  fireEvent.pointerDown(button, { button: 0, ctrlKey: false })
  fireEvent.click(button)
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(initialStore, true)
  ;(window as unknown as { api?: unknown }).api = {
    app: { restart: mocks.restartApp }
  }
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('Pelago shell Help and More menu across expanded, rail, and engineering surfaces (Y05, Y06, Y07, Y22, Y23, Y24)', () => {
  it('shows Docs, GitHub, and Restart Pelago with confirmation dialog in PelagoSidebarFooter', async () => {
    render(
      <TooltipProvider>
        <PelagoSidebarFooter
          hostId={LOCAL_EXECUTION_HOST_ID}
          activeView="ztc-dashboard"
          appVersion="0.1.30"
          statusBarRendered
          onOpenWhatsNew={vi.fn()}
          onOpenFeedback={vi.fn()}
        />
        <PelagoShellDialogs
          appVersion="0.1.30"
          whatsNewOpen={false}
          feedbackOpen={false}
          onWhatsNewOpenChange={vi.fn()}
          onFeedbackOpenChange={vi.fn()}
        />
      </TooltipProvider>
    )

    const moreTrigger = screen.getByRole('button', { name: 'Help and shell options' })
    openDropdownTrigger(moreTrigger)

    const docsItem = await screen.findByRole('menuitem', { name: 'Docs' })
    expect(screen.getByRole('menuitem', { name: 'GitHub' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Restart Pelago' })).toBeTruthy()

    fireEvent.click(docsItem)
    expect(mocks.openHelpLink).toHaveBeenCalledWith('https://github.com/UCAS-ZTC/Pelago#readme')

    openDropdownTrigger(moreTrigger)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'GitHub' }))
    expect(mocks.openHelpLink).toHaveBeenCalledWith('https://github.com/UCAS-ZTC/Pelago')

    openDropdownTrigger(moreTrigger)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Restart Pelago' }))

    // Restart must ask first and explain that running tasks keep going.
    expect(mocks.restartApp).not.toHaveBeenCalled()
    expect(await screen.findByText(/Tasks already running will keep going/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Restart Pelago' }))
    await waitFor(() => {
      expect(mocks.restartApp).toHaveBeenCalledTimes(1)
    })
  })

  it('exposes the same Help and More menu in 64px avatar rail, Engineering top bar, and Engineering narrow drawer', async () => {
    const rail = render(
      <TooltipProvider>
        <PelagoCompanySidebarRail
          hostId={LOCAL_EXECUTION_HOST_ID}
          appVersion="0.1.30"
          primaryItems={[]}
          bots={[]}
          groups={[]}
          terms={{ companyName: 'Pelago' } as never}
          activeView="ztc-dashboard"
          activeBotId={null}
          activeGroupRoomId={null}
          needsYouByBotId={new Map()}
          unreadByBotKey={new Map()}
          statusBarRendered
          macTrafficLightClearance={false}
          onOpenBot={vi.fn()}
          onOpenGroup={vi.fn()}
          onHireEmployee={vi.fn()}
          onOpenMobile={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenWhatsNew={vi.fn()}
          onSwitchEngineering={vi.fn()}
          onExpand={vi.fn()}
        />
      </TooltipProvider>
    )
    openDropdownTrigger(screen.getByRole('button', { name: 'Help and shell options' }))
    expect(await screen.findByRole('menuitem', { name: 'Send Feedback' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Restart Pelago' })).toBeTruthy()
    rail.unmount()

    const engStrip = render(
      <TooltipProvider>
        <PelagoEngineeringTopBarStrip
          isCodeProjectView
          showLabel
          onOpenCodeWorkspace={vi.fn()}
        />
      </TooltipProvider>
    )
    openDropdownTrigger(screen.getByRole('button', { name: 'Help and shell options' }))
    expect(await screen.findByRole('menuitem', { name: 'Send Feedback' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Docs' })).toBeTruthy()
    engStrip.unmount()

    render(
      <TooltipProvider>
        <PelagoEngineeringNarrowDrawer
          appVersion="0.1.30"
          activeView="terminal"
          isCodeProjectView
          projectsTreeActive={false}
          isWebClient={false}
          onOpenProjectsTree={vi.fn()}
          onOpenWhatsNew={vi.fn()}
        />
      </TooltipProvider>
    )
    openDropdownTrigger(screen.getByRole('button', { name: 'Help and shell options' }))
    expect(await screen.findByRole('menuitem', { name: 'Send Feedback' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Restart Pelago' })).toBeTruthy()
  })
})
