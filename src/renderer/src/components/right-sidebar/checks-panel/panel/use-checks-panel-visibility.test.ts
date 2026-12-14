// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  setPelagoIdeDedicatedEditorWorktree
} from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'
import { useChecksPanelVisibility } from './use-checks-panel-visibility'

const initialStoreState = useAppStore.getState()

describe('useChecksPanelVisibility', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      rightSidebarOpen: false,
      rightSidebarTab: 'explorer'
    })
    setPelagoIdeDedicatedEditorWorktree(null, false)
    setPelagoIdeBottomOpen(false)
    setPelagoIdeBottomTab('terminal')
  })

  afterEach(() => {
    cleanup()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    setPelagoIdeBottomOpen(false)
    setPelagoIdeBottomTab('terminal')
    useAppStore.setState(initialStoreState, true)
  })

  it('is visible when classic right sidebar has checks open', () => {
    useAppStore.setState({ rightSidebarOpen: true, rightSidebarTab: 'checks' })
    const { result } = renderHook(() => useChecksPanelVisibility())
    expect(result.current.isPanelVisible).toBe(true)
  })

  it('is visible in Engineering Mode when bottom dock checks tab is open even if classic sidebar is closed', () => {
    const { result } = renderHook(() => useChecksPanelVisibility())
    expect(result.current.isPanelVisible).toBe(false)

    act(() => {
      setPelagoIdeDedicatedEditorWorktree('wt-1', true)
      setPelagoIdeBottomTab('checks')
    })
    expect(result.current.isPanelVisible).toBe(true)

    act(() => {
      setPelagoIdeBottomTab('terminal')
    })
    expect(result.current.isPanelVisible).toBe(false)

    act(() => {
      setPelagoIdeBottomTab('checks')
      setPelagoIdeBottomOpen(false)
    })
    expect(result.current.isPanelVisible).toBe(false)
  })

  it('stays hidden in Company Mode even if persisted IDE bottom tab was checks', () => {
    setPelagoIdeBottomTab('checks')
    setPelagoIdeBottomOpen(true)
    setPelagoIdeDedicatedEditorWorktree(null, false)

    const { result } = renderHook(() => useChecksPanelVisibility())
    expect(result.current.isPanelVisible).toBe(false)
  })

  it('honors an explicit visibility override when provided', () => {
    const { result } = renderHook(() => useChecksPanelVisibility(true))
    expect(result.current.isPanelVisible).toBe(true)
  })
})
