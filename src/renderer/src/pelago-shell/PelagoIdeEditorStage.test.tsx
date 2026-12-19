// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'

const mocks = vi.hoisted(() => ({
  createRuntimePath: vi.fn(async () => {}),
  readFileExplorerDirectory: vi.fn(async () => ({ entries: [] })),
  getFileExplorerOperationOwnerFromState: vi.fn(() => ({ kind: 'local' as const })),
  getFileExplorerOperationExecutionHostId: vi.fn(() => 'local'),
  captureFileExplorerOperationGuard: vi.fn(() => ({
    route: { target: { kind: 'local' as const }, expectedExecutionHostId: 'local' as const },
    assertCurrent: () => ({
      target: { kind: 'local' as const },
      expectedExecutionHostId: 'local' as const
    })
  }))
}))

vi.mock('@/runtime/files/mutations/runtime-file-mutation-client', () => ({
  createRuntimePath: mocks.createRuntimePath
}))

vi.mock('@/components/right-sidebar/file-explorer/tree/file-explorer-directory-listing', () => ({
  readFileExplorerDirectory: mocks.readFileExplorerDirectory
}))

vi.mock(
  '@/components/right-sidebar/file-explorer/navigation/file-explorer-operation-owner',
  () => ({
    getFileExplorerOperationOwnerFromState: mocks.getFileExplorerOperationOwnerFromState,
    getFileExplorerOperationExecutionHostId: mocks.getFileExplorerOperationExecutionHostId,
    captureFileExplorerOperationGuard: mocks.captureFileExplorerOperationGuard
  })
)

import { PelagoIdeEditorStage } from './PelagoIdeEditorStage'
import { PelagoIdeNewFileBar } from './PelagoIdeNewFileBar'
import { createWorkspaceCodeFile, validateNewWorkspaceFilePath } from './pelago-ide-new-file'
import { setPelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'

const initialStoreState = useAppStore.getState()

describe('validateNewWorkspaceFilePath', () => {
  it('normalizes valid relative code paths and blocks traversal/absolute/unsafe paths', () => {
    expect(validateNewWorkspaceFilePath('src/utils.ts')).toEqual({
      ok: true,
      relativePath: 'src/utils.ts'
    })
    expect(validateNewWorkspaceFilePath('scripts\\run.py')).toEqual({
      ok: true,
      relativePath: 'scripts/run.py'
    })
    expect(validateNewWorkspaceFilePath('config.json')).toEqual({
      ok: true,
      relativePath: 'config.json'
    })
    expect(validateNewWorkspaceFilePath('../escape.ts')).toEqual({
      ok: false,
      code: 'path_traversal'
    })
    expect(validateNewWorkspaceFilePath('src/../../escape.ts')).toEqual({
      ok: false,
      code: 'path_traversal'
    })
    expect(validateNewWorkspaceFilePath('/etc/passwd')).toEqual({
      ok: false,
      code: 'absolute_path'
    })
    expect(validateNewWorkspaceFilePath('C:\\temp\\evil.ts')).toEqual({
      ok: false,
      code: 'absolute_path'
    })
    expect(validateNewWorkspaceFilePath('folder/')).toEqual({
      ok: false,
      code: 'directory_path'
    })
    expect(validateNewWorkspaceFilePath('CON.txt')).toEqual({
      ok: false,
      code: 'invalid_chars'
    })
    for (const reserved of [
      'CONIN$',
      'CONOUT$',
      'CLOCK$',
      'COM0',
      'LPT0',
      'COM\u00B9.ts',
      'LPT\u00B2',
      'CON .txt',
      'aux/notes.md'
    ]) {
      expect(validateNewWorkspaceFilePath(reserved)).toEqual({
        ok: false,
        code: 'invalid_chars'
      })
    }
  })
})

describe('PelagoIdeEditorStage', () => {
  beforeEach(() => {
    mocks.createRuntimePath.mockReset().mockResolvedValue(undefined)
    mocks.readFileExplorerDirectory.mockClear()
    mocks.getFileExplorerOperationOwnerFromState
      .mockReset()
      .mockReturnValue({ kind: 'local' as const })
    mocks.getFileExplorerOperationExecutionHostId.mockReset().mockReturnValue('local')
    mocks.captureFileExplorerOperationGuard.mockReset().mockReturnValue({
      route: { target: { kind: 'local' as const }, expectedExecutionHostId: 'local' as const },
      assertCurrent: () => ({
        target: { kind: 'local' as const },
        expectedExecutionHostId: 'local' as const
      })
    })
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    cleanup()
    setPelagoExperienceMode('simple')
    useAppStore.setState(initialStoreState, true)
  })

  it('opens quick-open modal from Quick Open File button instead of worktree-palette', () => {
    const openModal = vi.fn()
    useAppStore.setState({ openFiles: [], openModal })

    render(
      <TooltipProvider>
        <PelagoIdeEditorStage worktreeId="wt-1" />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Quick Open File' }))
    expect(openModal).toHaveBeenCalledWith('quick-open')
  })

  it('creates arbitrary code files with traversal guard and keeps Markdown Note available', async () => {
    const openFile = vi.fn()
    const openNewMarkdownInActiveWorkspace = vi.fn(async () => {})
    const mockWorktree = {
      id: 'wt-1',
      path: '/workspace/demo',
      repoId: 'repo-1',
      branch: 'main'
    } as never
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      openFiles: [],
      openFile,
      openNewMarkdownInActiveWorkspace,
      getKnownWorktreeById: (id) => (id === 'wt-1' ? mockWorktree : undefined)
    })

    render(
      <TooltipProvider>
        <PelagoIdeEditorStage worktreeId="wt-1" />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'New file' }))
    const input = screen.getByLabelText('New file path relative to workspace')

    // Reject path traversal without creating any file
    fireEvent.change(input, { target: { value: '../escape.ts' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(mocks.createRuntimePath).not.toHaveBeenCalled()

    // Create a TypeScript code file cleanly
    fireEvent.change(input, { target: { value: 'src/helper.ts' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => {
      expect(mocks.createRuntimePath).toHaveBeenCalledWith(
        expect.objectContaining({ worktreeId: 'wt-1', worktreePath: '/workspace/demo' }),
        '/workspace/demo/src/helper.ts',
        'file'
      )
    })
    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/workspace/demo/src/helper.ts',
        relativePath: 'src/helper.ts',
        worktreeId: 'wt-1',
        language: 'typescript',
        mode: 'edit'
      }),
      expect.objectContaining({ preview: false, focusEditor: true })
    )

    // Re-open bar and trigger Markdown Note action
    fireEvent.click(screen.getByRole('button', { name: 'New file' }))
    fireEvent.click(screen.getByRole('button', { name: 'Markdown Note' }))
    expect(openNewMarkdownInActiveWorkspace).toHaveBeenCalledWith('wt-1')
  })

  it('fails closed on invalid/mismatched hostIdOverride and skips openFile if workspace switches mid-create (SEC-M5 / BUG-M2)', async () => {
    const openFile = vi.fn()
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      openFile,
      getKnownWorktreeById: (id) =>
        id === 'wt-1'
          ? ({ id: 'wt-1', path: '/workspace/demo', repoId: 'repo-1', branch: 'main' } as never)
          : undefined
    })

    // Malformed hostIdOverride fails closed
    expect(
      await createWorkspaceCodeFile({
        worktreeId: 'wt-1',
        rawPath: 'src/a.ts',
        hostIdOverride: 'invalid-host-id'
      })
    ).toEqual({ ok: false, code: 'no_workspace' })
    expect(mocks.createRuntimePath).not.toHaveBeenCalled()

    // Host mismatch between hostIdOverride and resolved owner fails closed
    expect(
      await createWorkspaceCodeFile({
        worktreeId: 'wt-1',
        rawPath: 'src/a.ts',
        hostIdOverride: 'runtime:remote-env'
      })
    ).toEqual({ ok: false, code: 'no_workspace' })
    expect(mocks.createRuntimePath).not.toHaveBeenCalled()

    // Switching activeWorktreeId mid-await prevents stealing focus via openFile
    mocks.createRuntimePath.mockImplementationOnce(async () => {
      useAppStore.setState({ activeWorktreeId: 'wt-other' })
    })
    expect(
      await createWorkspaceCodeFile({
        worktreeId: 'wt-1',
        rawPath: 'src/switched.ts',
        hostIdOverride: 'local'
      })
    ).toEqual({ ok: true, relativePath: 'src/switched.ts' })
    expect(openFile).not.toHaveBeenCalled()
  })

  it('guards PelagoIdeNewFileBar against post-unmount onClose calls (BUG-M2)', async () => {
    let resolveCreate!: () => void
    mocks.createRuntimePath.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveCreate = resolve
        })
    )
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      openFile: vi.fn(),
      getKnownWorktreeById: (id) =>
        id === 'wt-1'
          ? ({ id: 'wt-1', path: '/workspace/demo', repoId: 'repo-1', branch: 'main' } as never)
          : undefined
    })
    const onClose = vi.fn()
    const { unmount } = render(
      <PelagoIdeNewFileBar worktreeId="wt-1" onCreateMarkdownNote={vi.fn()} onClose={onClose} />
    )
    fireEvent.change(screen.getByLabelText('New file path relative to workspace'), {
      target: { value: 'src/unmounted.ts' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    unmount()
    resolveCreate()
    await Promise.resolve()
    await Promise.resolve()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('[E-01][BS-P0-03] adds Zen window-controls/macOS insets, drag region, and localized display labels for synthetic diff tabs', () => {
    const originalUa = navigator.userAgent
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      configurable: true
    })
    try {
      setPelagoExperienceMode('zen')
      useAppStore.setState({
        isFullScreen: false,
        openFiles: [
          {
            id: 'wt-1::all-diffs::uncommitted',
            filePath: '/workspace/demo',
            relativePath: 'All Changes',
            worktreeId: 'wt-1',
            language: 'plaintext',
            isDirty: false,
            mode: 'diff',
            diffSource: 'combined-uncommitted'
          }
        ],
        activeFileId: 'wt-1::all-diffs::uncommitted',
        activeFileIdByWorktree: { 'wt-1': 'wt-1::all-diffs::uncommitted' }
      })

      const { rerender, unmount } = render(
        <TooltipProvider>
          <PelagoIdeEditorStage worktreeId="wt-1" />
        </TooltipProvider>
      )

      const tabBar = document.querySelector<HTMLElement>('[data-pelago-ide-editor-tabs]')
      expect(tabBar?.style.paddingRight).toBe('var(--window-controls-width, 0px)')
      expect(tabBar?.style.paddingLeft).toBe('')
      expect(tabBar?.className).toContain('[-webkit-app-region:drag]')
      expect(tabBar?.style.getPropertyValue('-webkit-app-region')).toBe('')
      expect(
        document.querySelector('[data-pelago-ide-file-tab]')?.hasAttribute('data-pelago-nodrag')
      ).toBe(true)
      // Synthetic combined-uncommitted tab renders via getEditorDisplayLabel rather than raw relativePath.
      const tab = screen.getByRole('tab', { name: 'Uncommitted Changes' })
      expect(tab).toBeTruthy()

      // Non-Zen mode drops the Zen insets and drag region.
      setPelagoExperienceMode('pro')
      rerender(
        <TooltipProvider>
          <PelagoIdeEditorStage worktreeId="wt-1" />
        </TooltipProvider>
      )
      const proTabBar = document.querySelector<HTMLElement>('[data-pelago-ide-editor-tabs]')
      expect(proTabBar?.style.paddingRight).toBe('')
      expect(proTabBar?.style.paddingLeft).toBe('')
      expect(proTabBar?.className).not.toContain('[-webkit-app-region:drag]')

      // macOS Zen mode adds zoom-aware left traffic-light inset instead of right window-controls inset.
      unmount()
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)',
        configurable: true
      })
      setPelagoExperienceMode('zen')
      render(
        <TooltipProvider>
          <PelagoIdeEditorStage worktreeId="wt-1" />
        </TooltipProvider>
      )
      const macTabBar = document.querySelector<HTMLElement>('[data-pelago-ide-editor-tabs]')
      expect(macTabBar?.style.paddingLeft).toBe('calc(80px / var(--ui-zoom-factor, 1))')
      expect(macTabBar?.style.paddingRight).toBe('')
      expect(macTabBar?.className).toContain('[-webkit-app-region:drag]')
    } finally {
      Object.defineProperty(navigator, 'userAgent', {
        value: originalUa,
        configurable: true
      })
    }
  })
})
