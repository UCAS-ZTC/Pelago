// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  setPelagoIdeDedicatedEditorWorktree,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab,
  setPelagoIdeNarrowLeftSheetOpen,
  usePelagoIdeExplorerVisible
} from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'
import { useSourceControlWorktreeContext } from './use-worktree-context'

const initialStoreState = useAppStore.getState()

describe('useSourceControlWorktreeContext Engineering Mode visibility', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      rightSidebarOpen: false,
      rightSidebarTab: 'explorer',
      activeWorktreeId: null
    })
    setPelagoIdeDedicatedEditorWorktree(null, false)
    setPelagoIdeLeftOpen(false)
    setPelagoIdeLeftTab('explorer')
    setPelagoIdeNarrowLeftSheetOpen(false)
  })

  afterEach(() => {
    cleanup()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    setPelagoIdeLeftOpen(false)
    setPelagoIdeLeftTab('explorer')
    setPelagoIdeNarrowLeftSheetOpen(false)
    useAppStore.setState(initialStoreState, true)
  })

  it('marks isBranchVisible true when Engineering Mode shows Source Control even if classic sidebar is closed', () => {
    const { result } = renderHook(() => useSourceControlWorktreeContext())
    expect(result.current.isBranchVisible).toBe(false)

    act(() => {
      setPelagoIdeDedicatedEditorWorktree('wt-1', true)
      setPelagoIdeLeftTab('source-control')
      setPelagoIdeLeftOpen(true)
    })
    expect(result.current.isBranchVisible).toBe(true)

    act(() => {
      setPelagoIdeLeftTab('explorer')
    })
    expect(result.current.isBranchVisible).toBe(false)

    act(() => {
      setPelagoIdeLeftTab('source-control')
      setPelagoIdeLeftOpen(false)
    })
    expect(result.current.isBranchVisible).toBe(false)
  })

  it('keeps isBranchVisible false in Company Mode when persisted IDE tab was source-control', () => {
    setPelagoIdeLeftTab('source-control')
    setPelagoIdeLeftOpen(true)
    setPelagoIdeDedicatedEditorWorktree(null, false)

    const { result } = renderHook(() => useSourceControlWorktreeContext())
    expect(result.current.isBranchVisible).toBe(false)
  })

  it('marks isBranchVisible and usePelagoIdeExplorerVisible true when narrow left IDE sheet opens even if desktop leftOpen is false (BUG-M3)', () => {
    const { result } = renderHook(() => ({
      sourceControl: useSourceControlWorktreeContext(),
      explorerVisible: usePelagoIdeExplorerVisible()
    }))
    act(() => {
      setPelagoIdeDedicatedEditorWorktree('wt-1', true)
      setPelagoIdeLeftTab('source-control')
      setPelagoIdeLeftOpen(false)
      setPelagoIdeNarrowLeftSheetOpen(true)
    })
    expect(result.current.sourceControl.isBranchVisible).toBe(true)
    expect(result.current.explorerVisible).toBe(false)

    act(() => {
      setPelagoIdeLeftTab('explorer')
      setPelagoIdeLeftOpen(false)
    })
    expect(result.current.sourceControl.isBranchVisible).toBe(false)
    expect(result.current.explorerVisible).toBe(true)

    act(() => {
      setPelagoIdeNarrowLeftSheetOpen(false)
    })
    expect(result.current.sourceControl.isBranchVisible).toBe(false)
    expect(result.current.explorerVisible).toBe(false)
  })
})
