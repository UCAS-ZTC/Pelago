// @vitest-environment happy-dom
// Cmd/Ctrl+B in Engineering Mode: beside a page such as Tasks it used to flip the editor's hidden left pane.
import { useRef } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getPelagoIdeLayoutState, setPelagoIdeLeftOpen } from '@/pelago-shell/pelago-ide-layout-store'
import { usePelagoShellChromeActions } from '@/pelago-shell/pelago-ide-pane-budget'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { runLeftSidebarToggle } from './app-rail-navigation'

const initial = useAppStore.getState()
const nothing = (): void => {}

function Shell(): null {
  usePelagoShellChromeActions({
    narrowMode: false,
    zenMode: false,
    wideDrawerViewport: false,
    isEngineeringMode: true,
    sidebarMode: 'expanded',
    desktopContextDrawerOpen: false,
    showCursorIdeChrome: false,
    drawerOpen: false,
    narrowContextDrawerOpen: false,
    autoCollapsedForTreeRef: useRef(false),
    setDrawerOpen: nothing,
    setNarrowContextDrawerOpen: nothing
  })
  return null
}

function start(): void {
  useAppStore.setState(initial, true)
  setPelagoIdeLeftOpen(true, false)
}

beforeEach(() => {
  start()
  useAppStore.setState({
    settings: { ...(initial.settings ?? getDefaultSettings('/fixture-home')), experimentalAppRail: true },
    activeView: 'terminal',
    sidebarOpen: false,
    sidebarBody: 'workspaces'
  })
  render(<Shell />)
})
afterEach(() => {
  cleanup()
  start()
})

it('goes back to the workspaces with their list showing', () => {
  const toggleSidebar = vi.fn()
  act(() => useAppStore.getState().openTaskPage())
  expect(useAppStore.getState().activeView).toBe('tasks')
  act(() => runLeftSidebarToggle(useAppStore, toggleSidebar))
  expect(useAppStore.getState()).toMatchObject({ activeView: 'terminal', sidebarOpen: true })
  expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
  expect(toggleSidebar).not.toHaveBeenCalled()
})

it("still opens and closes the editor's left pane in a workspace", () => {
  act(() => runLeftSidebarToggle(useAppStore, nothing))
  expect(getPelagoIdeLayoutState().leftOpen).toBe(false)
  expect(useAppStore.getState().activeView).toBe('terminal')
})
