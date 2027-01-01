// @vitest-environment happy-dom
// Dragging, persistence, clamping, bottom-anchored expansion, keyboard movement, and zero-layout-height integration in real Home views.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RailPage, RailPageBody, RailPageScroll } from '@/components/rail-page/RailPage'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PelagoCompanyDeskMountedContext, PelagoTopBarMountedContext } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  dispatchPelagoDelegation: vi.fn(),
  listProviders: vi.fn()
}))

vi.mock('../pelago-org/pelago-org-client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchPelagoDelegation: (...args: unknown[]) => mocks.dispatchPelagoDelegation(...args)
}))
vi.mock('@/components/settings/bots/ztc-shared/pelago-model-fabric-client', () => ({
  listModelFabricProviders: mocks.listProviders
}))
vi.mock('./use-pelago-briefing-recent-results', () => ({
  usePelagoBriefingRecentResults: () => ({
    rows: [],
    doneCount: 0,
    failedCount: 0,
    countsExact: true,
    failingSchedules: [],
    loading: false,
    refreshing: false,
    hasLoaded: true,
    settled: true,
    error: null,
    partialError: null,
    refresh: vi.fn(async () => {})
  })
}))
vi.mock('./use-pelago-briefing-spend', () => ({
  usePelagoBriefingSpend: () => ({
    dailyData: null,
    fallbackSummary: null,
    todayWeekdayIndex: 3,
    loading: false,
    refreshing: false,
    hasLoaded: true,
    settled: true,
    error: null,
    refresh: vi.fn(async () => {})
  })
}))

import { PelagoAskChiefCapsule } from './PelagoAskChiefCapsule'
import {
  ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY,
  DEFAULT_ASK_CHIEF_CAPSULE_POSITION,
  reloadAskChiefCapsulePosition,
  setAskChiefCapsulePosition
} from './pelago-ask-chief-capsule-position'
import { PelagoHomeBentoView } from './PelagoHomeBentoView'
import { writeAskChiefDraft } from './pelago-dashboard-session-storage'

const resizeCallbacks = new Set<() => void>()
class FakeResizeObserver {
  private readonly callback: () => void
  constructor(callback: () => void) {
    this.callback = callback
    resizeCallbacks.add(callback)
  }
  observe(): void {}
  disconnect(): void {
    resizeCallbacks.delete(this.callback)
  }
}

function notifyAllResizes(): void {
  for (const callback of resizeCallbacks) {
    callback()
  }
}

const sizes = {
  boundsWidth: 1000,
  boundsHeight: 800,
  capsuleWidth: 720,
  capsuleHeight: 46
}

function makeChief(): Bot {
  return {
    id: 'bot-chief',
    name: '林知夏',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'bot-chief',
    folderWorkspaceId: 'fw-chief',
    agent: 'pelago-direct',
    avatar: 'mascot:A1',
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-chief',
    createdAt: 1,
    updatedAt: 1
  }
}

function BoundedCapsuleHarness({ chiefBot = makeChief() }: { chiefBot?: Bot | null }): React.JSX.Element {
  const boundsRef = useRef<HTMLDivElement>(null)
  return (
    <div ref={boundsRef} data-testid="stage-bounds">
      <PelagoAskChiefCapsule
        hostId="local"
        chiefBot={chiefBot}
        target={{ kind: 'local' }}
        boundsRef={boundsRef}
        inline
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    </div>
  )
}

const initialStoreState = useAppStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listProviders.mockRejectedValue(new Error('offline'))
  mocks.dispatchPelagoDelegation.mockResolvedValue({ delegationId: 'del-1' })
  window.localStorage.removeItem(ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY)
  window.sessionStorage.clear()
  reloadAskChiefCapsulePosition()
  useAppStore.setState(initialStoreState, true)

  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return (this as HTMLElement).hasAttribute('data-pelago-chief-capsule-shell')
        ? sizes.capsuleWidth
        : sizes.boundsWidth
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return (this as HTMLElement).hasAttribute('data-pelago-chief-capsule-shell')
        ? sizes.capsuleHeight
        : sizes.boundsHeight
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      return (this as HTMLElement).hasAttribute('data-pelago-chief-capsule-shell')
        ? sizes.capsuleWidth
        : sizes.boundsWidth
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      if ((this as HTMLElement).hasAttribute('data-rail-page-header')) {
        return 0
      }
      return (this as HTMLElement).hasAttribute('data-pelago-chief-capsule-shell')
        ? sizes.capsuleHeight
        : sizes.boundsHeight
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
    configurable: true,
    value: () => {}
  })
  Object.assign(sizes, {
    boundsWidth: 1000,
    boundsHeight: 800,
    capsuleWidth: 720,
    capsuleHeight: 46
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.removeItem(ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY)
  reloadAskChiefCapsulePosition()
  useAppStore.setState(initialStoreState, true)
})

describe('PelagoAskChiefCapsule floating layout, drag, persistence, and real home integration', () => {
  it('floats outside the scrolling home layout with zero layout height in both active and quiet real Home views', () => {
    const chief = makeChief()
    const baseProps = {
      hostId: LOCAL_EXECUTION_HOST_ID as ExecutionHostId,
      target: { kind: 'local' as const },
      offline: false,
      bots: [chief],
      botNameById: new Map([[chief.id, chief.name]]),
      chiefBot: chief,
      pendingApprovalCount: 0,
      activeRuleCount: 0,
      recentEventCount: 0,
      eventRules: [],
      inboxRefreshSeq: 0,
      ownerFilter: 'all',
      showOverview: false,
      cards: [],
      filteredCards: [],
      error: null,
      removingDemo: false,
      refreshBusy: false,
      onNavigateSection: vi.fn(),
      onOpenModelRegistry: vi.fn(),
      onOpenTemplates: vi.fn(),
      onOpenFolder: vi.fn(),
      onToggleOverview: vi.fn(),
      onRefreshAll: vi.fn(),
      onRefreshOrg: vi.fn(async () => undefined),
      onRefreshCards: vi.fn(async () => undefined),
      onRemoveDemoCards: vi.fn(),
      onSelectDrillDown: vi.fn()
    }

    // Active home view inside real RailPage + RailPageScroll + real app store.
    const active = render(
      <TooltipProvider>
        <PelagoCompanyDeskMountedContext.Provider value={true}>
          <PelagoTopBarMountedContext.Provider value={true}>
            <RailPage>
              <RailPageBody>
                <RailPageScroll>
                  <PelagoHomeBentoView
                    {...baseProps}
                    orgState={{
                      tree: [],
                      departments: [],
                      governancePolicy: 'balanced',
                      defaultDelegationTimeoutMinutes: 15,
                      chiefGroupTriage: true,
                      pendingProposals: [],
                      recentAudits: [],
                      delegations: [
                        {
                          delegationId: 'del-active',
                          assigneeBotId: chief.id,
                          status: 'submitted',
                          title: 'Weekly summary',
                          summary: 'Ready for review'
                        } as never
                      ]
                    }}
                  />
                </RailPageScroll>
              </RailPageBody>
            </RailPage>
          </PelagoTopBarMountedContext.Provider>
        </PelagoCompanyDeskMountedContext.Provider>
      </TooltipProvider>
    )

    const railPage = active.container.querySelector('[data-rail-page]') as HTMLElement
    const scrollRegion = active.container.querySelector('.rail-page-scroll-region') as HTMLElement
    const activeBento = active.container.querySelector('[data-pelago-home-bento="active"]') as HTMLElement
    const activeShell = railPage.querySelector('[data-pelago-chief-capsule-shell]') as HTMLElement

    // Portaled to RailPage frame, outside the scrolling container and outside the bento flex flow.
    expect(activeShell.parentElement).toBe(railPage)
    expect(scrollRegion.contains(activeShell)).toBe(false)
    expect(activeBento.contains(activeShell)).toBe(false)
    // Leaves 64px (pb-16) trailing space at the bottom of the scroll content.
    expect(activeBento.className).toContain('pb-16')
    expect(activeShell.getAttribute('data-position-mode')).toBe('absolute')
    expect(activeShell.style.bottom).toBe('27px')
    expect(activeShell.style.left).toBe('140px')
    active.unmount()

    // Quiet serene idle home view also portals the capsule outside the scroll flow with 64px trailing clearance.
    const quiet = render(
      <TooltipProvider>
        <PelagoCompanyDeskMountedContext.Provider value={true}>
          <PelagoTopBarMountedContext.Provider value={true}>
            <RailPage>
              <RailPageBody>
                <RailPageScroll>
                  <PelagoHomeBentoView
                    {...baseProps}
                    orgState={{
                      tree: [],
                      departments: [],
                      governancePolicy: 'balanced',
                      defaultDelegationTimeoutMinutes: 15,
                      chiefGroupTriage: true,
                      pendingProposals: [],
                      recentAudits: [],
                      delegations: []
                    }}
                  />
                </RailPageScroll>
              </RailPageBody>
            </RailPage>
          </PelagoTopBarMountedContext.Provider>
        </PelagoCompanyDeskMountedContext.Provider>
      </TooltipProvider>
    )

    const quietRailPage = quiet.container.querySelector('[data-rail-page]') as HTMLElement
    const quietScroll = quiet.container.querySelector('.rail-page-scroll-region') as HTMLElement
    const quietBento = quiet.container.querySelector('[data-pelago-home-bento="quiet"]') as HTMLElement
    const quietShell = quietRailPage.querySelector('[data-pelago-chief-capsule-shell]') as HTMLElement

    expect(quietShell.parentElement).toBe(quietRailPage)
    expect(quietScroll.contains(quietShell)).toBe(false)
    expect(quietBento.contains(quietShell)).toBe(false)
    expect(quietBento.className).toContain('pb-16')
  })

  it('persists a dragged position to localStorage and restores it when reopened', () => {
    const first = render(<BoundedCapsuleHarness />)
    const shell = first.container.querySelector('[data-pelago-chief-capsule-shell]') as HTMLElement
    const avatar = first.container.querySelector('[data-pelago-chief-capsule-avatar]') as HTMLElement

    // Default bottom-center: left = (1000 - 720) / 2 = 140, bottom = 27.
    expect(shell.style.left).toBe('140px')
    expect(shell.style.bottom).toBe('27px')

    fireEvent.pointerDown(avatar, { button: 0, pointerId: 1, clientX: 200, clientY: 750 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 300, clientY: 550, buttons: 1 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 300, clientY: 550 })

    expect(shell.style.left).toBe('240px')
    expect(shell.style.bottom).toBe('227px')
    expect(window.localStorage.getItem(ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY)).not.toBeNull()
    first.unmount()

    // Simulate closing and reopening the app from localStorage.
    reloadAskChiefCapsulePosition()
    const reopened = render(<BoundedCapsuleHarness />)
    const reopenedShell = reopened.container.querySelector(
      '[data-pelago-chief-capsule-shell]'
    ) as HTMLElement
    expect(reopenedShell.style.left).toBe('240px')
    expect(reopenedShell.style.bottom).toBe('227px')
  })

  it('treats movement under 5px on the avatar as a click that enters typing instead of dragging', () => {
    const { container } = render(<BoundedCapsuleHarness />)
    const shell = container.querySelector('[data-pelago-chief-capsule-shell]') as HTMLElement
    const avatar = container.querySelector('[data-pelago-chief-capsule-avatar]') as HTMLElement
    const input = screen.getByRole('textbox')

    fireEvent.pointerDown(avatar, { button: 0, pointerId: 1, clientX: 200, clientY: 750 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 203, clientY: 752, buttons: 1 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 203, clientY: 752 })

    expect(shell.style.left).toBe('140px')
    expect(shell.style.bottom).toBe('27px')
    expect(document.activeElement).toBe(input)
    expect(window.localStorage.getItem(ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY)).toBeNull()
  })

  it('keeps the capsule completely inside bounds when the window narrows or expands while typing', () => {
    setAskChiefCapsulePosition({ x: 1, y: 0.6 })
    const { container } = render(<BoundedCapsuleHarness />)
    const shell = container.querySelector('[data-pelago-chief-capsule-shell]') as HTMLElement

    // Right edge pinned inside 1000px stage: left = 1000 - 720 - 12 = 268.
    expect(Number.parseFloat(shell.style.left)).toBe(268)

    // Shrink the stage (narrow window or expanded sidebar) to 560x420 and narrow capsule to 480px.
    sizes.boundsWidth = 560
    sizes.boundsHeight = 420
    sizes.capsuleWidth = 480
    act(() => notifyAllResizes())

    const leftAfterShrink = Number.parseFloat(shell.style.left)
    const bottomAfterShrink = Number.parseFloat(shell.style.bottom)
    expect(leftAfterShrink).toBeGreaterThanOrEqual(12)
    expect(leftAfterShrink + sizes.capsuleWidth).toBeLessThanOrEqual(sizes.boundsWidth - 12)
    expect(bottomAfterShrink).toBeGreaterThanOrEqual(27)
    expect(bottomAfterShrink + sizes.capsuleHeight).toBeLessThanOrEqual(sizes.boundsHeight - 12)

    // Typing expands width & height: bottom edge stays fixed, capsule grows upward and never exceeds stage.
    const bottomBeforeGrow = bottomAfterShrink
    sizes.capsuleWidth = 520
    sizes.capsuleHeight = 130
    act(() => notifyAllResizes())

    const leftAfterGrow = Number.parseFloat(shell.style.left)
    const bottomAfterGrow = Number.parseFloat(shell.style.bottom)
    expect(leftAfterGrow).toBeGreaterThanOrEqual(12)
    expect(leftAfterGrow + sizes.capsuleWidth).toBeLessThanOrEqual(sizes.boundsWidth - 12)
    expect(bottomAfterGrow).toBeCloseTo(bottomBeforeGrow, 5)
    expect(bottomAfterGrow + sizes.capsuleHeight).toBeLessThanOrEqual(sizes.boundsHeight - 12)

    // Even when near the top edge, expanding to 4 lines clamps inside the top edge instead of overflowing.
    act(() => setAskChiefCapsulePosition({ x: 1, y: 0.1 }))
    sizes.capsuleHeight = 46
    act(() => notifyAllResizes())
    sizes.capsuleHeight = 130
    act(() => notifyAllResizes())
    const bottomNearTop = Number.parseFloat(shell.style.bottom)
    expect(bottomNearTop + sizes.capsuleHeight).toBeLessThanOrEqual(sizes.boundsHeight - 12)
  })

  it('allows selecting text inside the textarea without dragging the capsule', () => {
    const { container } = render(<BoundedCapsuleHarness />)
    const shell = container.querySelector('[data-pelago-chief-capsule-shell]') as HTMLElement
    const input = screen.getByRole('textbox')

    fireEvent.change(input, { target: { value: 'Select these words' } })
    fireEvent.pointerDown(input, { button: 0, pointerId: 1, clientX: 300, clientY: 750 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 460, clientY: 600, buttons: 1 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 460, clientY: 600 })

    expect(shell.style.left).toBe('140px')
    expect(shell.style.bottom).toBe('27px')
    expect(window.localStorage.getItem(ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY)).toBeNull()
  })

  it('never sends the draft when dragging the capsule, and preserves input focus and draft during drag', () => {
    writeAskChiefDraft('local', 'Finish quarterly report', 'dispatch')
    const { container } = render(<BoundedCapsuleHarness />)
    const capsule = container.querySelector('[data-pelago-chief-capsule]') as HTMLElement
    const avatar = container.querySelector('[data-pelago-chief-capsule-avatar]') as HTMLElement
    const input = screen.getByRole('textbox') as HTMLTextAreaElement

    input.focus()
    expect(document.activeElement).toBe(input)

    fireEvent.pointerDown(avatar, { button: 0, pointerId: 1, clientX: 200, clientY: 750 })
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 280, clientY: 650, buttons: 1 })
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 280, clientY: 650 })
    fireEvent.click(avatar)

    expect(mocks.dispatchPelagoDelegation).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('Finish quarterly report')
    expect(capsule.getAttribute('data-dragging')).toBe('false')
  })

  it('resets back to bottom center on double-clicking the avatar and supports keyboard arrow movement with clear screen-reader copy', () => {
    const { container } = render(<BoundedCapsuleHarness />)
    const shell = container.querySelector('[data-pelago-chief-capsule-shell]') as HTMLElement
    const avatar = container.querySelector('[data-pelago-chief-capsule-avatar]') as HTMLButtonElement

    expect(avatar.getAttribute('aria-label')).toContain('drag to move')
    expect(avatar.getAttribute('aria-label')).toContain('double-click to return to bottom center')

    // Move with arrow keys when avatar is focused.
    avatar.focus()
    fireEvent.keyDown(avatar, { key: 'ArrowLeft', shiftKey: true })
    fireEvent.keyDown(avatar, { key: 'ArrowUp', shiftKey: true })
    expect(Number.parseFloat(shell.style.left)).toBeLessThan(140)
    expect(Number.parseFloat(shell.style.bottom)).toBeGreaterThan(27)

    // Double-click avatar resets back to bottom center.
    fireEvent.doubleClick(avatar)
    expect(shell.style.left).toBe('140px')
    expect(shell.style.bottom).toBe('27px')
    expect(JSON.parse(window.localStorage.getItem(ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY)!)).toEqual(
      DEFAULT_ASK_CHIEF_CAPSULE_POSITION
    )
  })
})
