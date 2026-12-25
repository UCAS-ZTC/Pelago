// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import TerminalPaneHeaderOverlay from '@/components/terminal-pane/titles/TerminalPaneHeaderOverlay'
import { useAppStore } from '@/store/index'
import { PelagoEngineeringTopBarStrip } from './PelagoEngineeringTopBarStrip'
import { PelagoIdeBottomDockContext } from './pelago-ide-bottom-dock-context'
import { setPelagoIdeBottomOpen, setPelagoIdeLeftOpen, setPelagoIdeRightAgentOpen } from './pelago-ide-layout-store'

vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  usePelagoPublishedAttention: () => ({ activeDelegations: 0, workingAgents: 0, homeNeedsYou: 0 })
}))

vi.mock('@/components/terminal-pane/titles/TerminalRecentImages', () => ({
  TerminalPaneRecentImages: ({ renderHeader }: { renderHeader: (chips: null) => React.JSX.Element | null }) =>
    renderHeader(null)
}))

describe('Engineering IDE shell chrome polish (R1-42)', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    setPelagoIdeLeftOpen(true)
    setPelagoIdeBottomOpen(true)
    setPelagoIdeRightAgentOpen(true)
  })

  it('keeps bottom & right layout toggles unlit and disabled on Welcome Hub when no workspace is open', () => {
    useAppStore.setState({ activeWorktreeId: null })
    const { container, rerender } = render(
      <TooltipProvider>
        <PelagoEngineeringTopBarStrip
          isCodeProjectView
          showLabel
          onOpenCodeWorkspace={vi.fn()}
        />
      </TooltipProvider>
    )

    const leftBtn = container.querySelector('[data-pelago-eng-action="left-explorer"]') as HTMLButtonElement
    const bottomBtn = container.querySelector('[data-pelago-eng-action="bottom-terminal"]') as HTMLButtonElement
    const rightBtn = container.querySelector('[data-pelago-eng-action="right-agent"]') as HTMLButtonElement
    expect(leftBtn.getAttribute('aria-pressed')).toBe('true')
    expect(bottomBtn.getAttribute('aria-pressed')).toBe('false')
    expect(rightBtn.getAttribute('aria-pressed')).toBe('false')
    expect(bottomBtn.disabled).toBe(true)
    expect(rightBtn.disabled).toBe(true)

    // Once a workspace opens, bottom & right layout toggles reflect ideLayout state and become enabled.
    useAppStore.setState({ activeWorktreeId: 'wt-1' })
    rerender(
      <TooltipProvider>
        <PelagoEngineeringTopBarStrip
          isCodeProjectView
          showLabel
          onOpenCodeWorkspace={vi.fn()}
        />
      </TooltipProvider>
    )
    expect(bottomBtn.getAttribute('aria-pressed')).toBe('true')
    expect(rightBtn.getAttribute('aria-pressed')).toBe('true')
    expect(bottomBtn.disabled).toBe(false)
    expect(rightBtn.disabled).toBe(false)
  })

  it('suppresses duplicate single-pane Split/Close overlay buttons inside IDE bottom dock and restores them for multi-pane splits', () => {
    const baseProps = {
      tabId: 'term-1',
      worktreeId: 'wt-1',
      cwd: '/repo',
      showAlwaysOnHeaders: true,
      showSplitButton: true,
      isTabPinned: false,
      activePaneId: 1,
      panes: [
        { id: 1, leafId: '11111111-1111-4111-8111-111111111111', container: document.createElement('div') }
      ] as never,
      paneTitles: {},
      paneTitleOverlayRects: { 1: { left: 0, top: 0, width: 400 } },
      renamingPaneId: null,
      renameValue: '',
      renameInputRef: { current: null },
      titleUsesLightSurface: false,
      paneTitleBackground: '#000',
      terminalContentVisible: true,
      hiddenStartupStyle: {},
      managerRef: { current: null },
      paneTransportsRef: { current: new Map() },
      onSplitPane: vi.fn(),
      onBeginPaneDrag: vi.fn(),
      onActivatePaneTitleInteraction: vi.fn(),
      onPaneTitleContextMenu: vi.fn(),
      onStartRename: vi.fn(),
      onRemoveTitle: vi.fn(),
      onClosePane: vi.fn(),
      onRenameValueChange: vi.fn(),
      onRenameSubmit: vi.fn(),
      onRenameCancel: vi.fn(),
      onRenameBlur: vi.fn()
    }

    // Single pane inside IDE bottom dock -> zero duplicate floating title-bar buttons!
    const { container, rerender } = render(
      <TooltipProvider>
        <PelagoIdeBottomDockContext.Provider value={true}>
          <TerminalPaneHeaderOverlay {...baseProps} paneCount={1} />
        </PelagoIdeBottomDockContext.Provider>
      </TooltipProvider>
    )
    expect(container.querySelector('.pane-title-bar')).toBeNull()

    // Multi-pane split inside IDE bottom dock -> per-pane Split & Close buttons restore!
    rerender(
      <TooltipProvider>
        <PelagoIdeBottomDockContext.Provider value={true}>
          <TerminalPaneHeaderOverlay
            {...baseProps}
            paneCount={2}
            panes={[
              { id: 1, leafId: '11111111-1111-4111-8111-111111111111', container: document.createElement('div') },
              { id: 2, leafId: '22222222-2222-4222-8222-222222222222', container: document.createElement('div') }
            ] as never}
            paneTitleOverlayRects={{
              1: { left: 0, top: 0, width: 200 },
              2: { left: 200, top: 0, width: 200 }
            }}
          />
        </PelagoIdeBottomDockContext.Provider>
      </TooltipProvider>
    )
    expect(container.querySelectorAll('.pane-title-bar').length).toBe(2)
  })
})
