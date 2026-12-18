// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftWidth,
  setPelagoIdeRightAgentOpen,
  setPelagoIdeRightAgentWidth,
  usePelagoIdeLayout
} from './pelago-ide-layout-store'
import { computePelagoIdeWidthBudget, usePelagoIdeWidthBudget } from './pelago-ide-pane-budget'
import { PelagoIdeWorkbenchColumn } from './PelagoIdeWorkbenchColumn'

vi.mock('./PelagoIdeEditorStage', () => ({
  PelagoIdeEditorStage: () => <div data-testid="mock-editor" />
}))
vi.mock('./PelagoIdeBottomDock', () => ({
  PelagoIdeBottomDockHeader: () => <div data-testid="mock-bottom-header" />,
  PelagoIdeBottomAuxPanel: () => null
}))

const originalInnerWidth = window.innerWidth

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true })
}

function BudgetProbe({ enabled }: { enabled: boolean }) {
  const ideLayout = usePelagoIdeLayout()
  const budget = usePelagoIdeWidthBudget(ideLayout, enabled)
  return (
    <div
      data-testid="budget-probe"
      data-left-open={String(ideLayout.leftOpen)}
      data-right-open={String(ideLayout.rightAgentOpen)}
      data-left-width={String(budget.leftWidth)}
      data-right-width={String(budget.rightWidth)}
    />
  )
}

describe('Pelago IDE responsive pane budget & bottom dock isolation (H-05)', () => {
  beforeEach(() => {
    setWindowWidth(1440)
    setPelagoIdeLeftOpen(true)
    setPelagoIdeLeftWidth(252)
    setPelagoIdeRightAgentOpen(true)
    setPelagoIdeRightAgentWidth(376)
  })

  afterEach(() => {
    cleanup()
    setWindowWidth(originalInnerWidth)
  })

  it('preserves at least 420px center width at 960px even when all 3 panes are open and caps single right pane', () => {
    const threePaneAt960 = computePelagoIdeWidthBudget(
      { leftOpen: true, leftWidth: 252, rightAgentOpen: true, rightAgentWidth: 376 },
      960
    )
    expect(960 - threePaneAt960.leftWidth - threePaneAt960.rightWidth).toBeGreaterThanOrEqual(420)
    expect(threePaneAt960.isCompactViewport).toBe(true)

    const rightOnlyAt960 = computePelagoIdeWidthBudget(
      { leftOpen: false, leftWidth: 252, rightAgentOpen: true, rightAgentWidth: 376 },
      960
    )
    expect(rightOnlyAt960.rightWidth).toBeLessThanOrEqual(340)
    expect(960 - rightOnlyAt960.rightWidth).toBeGreaterThanOrEqual(620)
  })

  it('auto-collapses secondary Left Explorer at <=1040px without losing restore on wider resize', async () => {
    setWindowWidth(960)
    const { getByTestId } = render(<BudgetProbe enabled />)

    await waitFor(() => {
      expect(getByTestId('budget-probe').getAttribute('data-left-open')).toBe('false')
      expect(getByTestId('budget-probe').getAttribute('data-right-open')).toBe('true')
    })

    act(() => {
      setWindowWidth(1280)
      window.dispatchEvent(new Event('resize'))
    })

    await waitFor(() => {
      expect(getByTestId('budget-probe').getAttribute('data-left-open')).toBe('true')
    })
  })

  it('marks Engineering IDE workbench slot with data-pelago-ide-bottom-dock so terminal controls reserve top strip height', () => {
    const ref = { current: null }
    const { container } = render(
      <PelagoIdeWorkbenchColumn
        pageColumnRef={ref}
        showCursorIdeLayout
        activeWorktreeId="wt-1"
        ideLayout={getPelagoIdeLayoutState()}
        terminalWorkbench={<div data-testid="mock-terminal" />}
        activePage={null}
      />
    )
    expect(container.querySelector('[data-pelago-ide-bottom-dock]')).not.toBeNull()
  })
})
