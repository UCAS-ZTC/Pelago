// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const updateWorktreeMeta = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => ({ updateWorktreeMeta }) }
}))

import { requestScrollToCurrentWorkspaceRevealAndRename } from '@/lib/workspace/navigation/scroll-to-current-workspace-status'
import type { EnvSection } from './pelago-ide-workspace-tree-data'
import { usePelagoIdeWorkspaceRename } from './use-pelago-ide-workspace-rename'

const sections = [
  {
    projects: [
      {
        kind: 'repo',
        items: [{ wt: { id: 'w1', displayName: 'fix-login' }, branchLabel: 'fix-login', hostId: 'local' }]
      }
    ]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook reads only these fields.
] as unknown as EnvSection[]

beforeEach(() => updateWorktreeMeta.mockClear())
afterEach(cleanup)

function startRename() {
  const hook = renderHook(() => usePelagoIdeWorkspaceRename(sections, 'w1', 'local'))
  act(() => {
    requestScrollToCurrentWorkspaceRevealAndRename()
  })
  expect(hook.result.current).toMatchObject({ renamingKey: 'local:w1', draftName: 'fix-login' })
  return hook
}

it('saves a new name once', () => {
  const { result } = startRename()
  act(() => result.current.setDraftName('  Login page '))
  act(() => result.current.commitRename())
  expect(updateWorktreeMeta).toHaveBeenCalledExactlyOnceWith(
    'w1',
    { displayName: 'Login page' },
    { executionHostId: 'local' }
  )
  expect(result.current.renamingKey).toBeNull()
})

it('saves nothing when the name stays the same, is empty or is given up', () => {
  const { result } = startRename()
  act(() => result.current.commitRename())
  act(() => {
    requestScrollToCurrentWorkspaceRevealAndRename()
  })
  act(() => result.current.setDraftName('  '))
  act(() => result.current.commitRename())
  act(() => {
    requestScrollToCurrentWorkspaceRevealAndRename()
  })
  act(() => result.current.setDraftName('other'))
  act(() => result.current.cancelRename())
  expect(updateWorktreeMeta).not.toHaveBeenCalled()
})
