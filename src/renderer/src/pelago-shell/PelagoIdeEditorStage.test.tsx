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
import { PelagoIdeBreadcrumbs } from './PelagoIdeBreadcrumbs'
import { EditorHeaderHostContext } from '@/components/editor/panel/EditorPanelShell'
import { EditorPanelHeader } from '@/components/editor/panel/header/EditorPanelHeader'
import { DiffNavigationProvider } from '@/components/editor/diff/review/diff-navigation-context'
import { createWorkspaceCodeFile, validateNewWorkspaceFilePath } from './pelago-ide-new-file'
import { setPelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { useMemo, useState } from 'react'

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

  it('collapses 3-layer editor chrome into 2 rows by hosting EditorPanelHeader actions inside PelagoIdeBreadcrumbs for .ts, .md, and Diff tabs (R2-30)', async () => {
    const onToggleSideBySide = vi.fn()
    const onToggleToc = vi.fn()
    const onEditorToggleChange = vi.fn()

    function HostedHarness({
      file,
      isMarkdown,
      isDiffSurface,
      isSingleDiff,
      hasEditorToggle,
      canShowToc
    }: {
      file: {
        id: string
        filePath: string
        relativePath: string
        worktreeId: string
        language: string
        isDirty: boolean
        mode: 'edit' | 'diff'
        diffSource?: 'unstaged'
      }
      isMarkdown: boolean
      isDiffSurface: boolean
      isSingleDiff: boolean
      hasEditorToggle: boolean
      canShowToc: boolean
    }): React.JSX.Element {
      const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null)
      const headerHostValue = useMemo(
        () => ({ hostInBreadcrumbs: true, container: slotEl }),
        [slotEl]
      )
      return (
        <TooltipProvider>
          <DiffNavigationProvider>
            <div data-test-stage="">
              <div data-pelago-ide-editor-tabs="" />
              <PelagoIdeBreadcrumbs
                worktreeId={file.worktreeId}
                activeFile={file as never}
                pane="left"
                actionsSlotRef={setSlotEl}
              />
              <EditorHeaderHostContext.Provider value={headerHostValue}>
                <EditorPanelHeader
                  activeFile={file as never}
                  viewStateId={file.id}
                  copiedPathVisible={false}
                  isSingleDiff={isSingleDiff}
                  isDiffSurface={isDiffSurface}
                  isMarkdown={isMarkdown}
                  isCsv={false}
                  isNotebook={false}
                  hasEditorToggle={hasEditorToggle}
                  availableEditorToggleModes={isMarkdown ? ['source', 'rich', 'preview'] : []}
                  effectiveToggleValue={isMarkdown ? 'rich' : 'source'}
                  canOpenPreview={false}
                  canShowMarkdownPreview={false}
                  canShowMarkdownTableOfContents={canShowToc}
                  isMarkdownTableOfContentsDisabled={false}
                  shouldShowMarkdownExportAction={isMarkdown}
                  canExportMarkdownToPdf={isMarkdown}
                  showMarkdownTableOfContents={false}
                  canShowMarkdownFrontmatterToggle={false}
                  markdownFrontmatterVisible={false}
                  sideBySide={true}
                  openFileState={{ canOpen: isSingleDiff }}
                  onCopyPath={vi.fn()}
                  onOpenDiffTargetFile={vi.fn()}
                  onOpenPreview={vi.fn()}
                  onOpenMarkdownPreview={vi.fn()}
                  onToggleSideBySide={onToggleSideBySide}
                  onEditorToggleChange={onEditorToggleChange}
                  onToggleMarkdownTableOfContents={onToggleToc}
                  onToggleMarkdownFrontmatter={vi.fn()}
                  onExportMarkdownToPdf={vi.fn()}
                  hostInBreadcrumbs
                  hostedPortalContainer={slotEl}
                />
              </EditorHeaderHostContext.Provider>
            </div>
          </DiffNavigationProvider>
        </TooltipProvider>
      )
    }

    // 1) Plain TypeScript file: strictly 2 header rows (tabs + breadcrumbs), zero .editor-header bar.
    const { container, rerender } = render(
      <HostedHarness
        file={{
          id: 'D:/repo/app.ts',
          filePath: 'D:/repo/app.ts',
          relativePath: 'app.ts',
          worktreeId: 'wt-1',
          language: 'typescript',
          isDirty: false,
          mode: 'edit'
        }}
        isMarkdown={false}
        isDiffSurface={false}
        isSingleDiff={false}
        hasEditorToggle={false}
        canShowToc={false}
      />
    )
    await waitFor(() =>
      expect(container.querySelector('[data-pelago-ide-breadcrumb-actions="left"] [data-pelago-ide-hosted-editor-actions]')).toBeTruthy()
    )
    expect(container.querySelector('.editor-header')).toBeNull()

    // 2) Markdown file: ToC & view toggle actions live inside breadcrumbs row, still zero .editor-header bar!
    rerender(
      <HostedHarness
        file={{
          id: 'D:/repo/README.md',
          filePath: 'D:/repo/README.md',
          relativePath: 'README.md',
          worktreeId: 'wt-1',
          language: 'markdown',
          isDirty: false,
          mode: 'edit'
        }}
        isMarkdown
        isDiffSurface={false}
        isSingleDiff={false}
        hasEditorToggle
        canShowToc
      />
    )
    expect(container.querySelector('.editor-header')).toBeNull()
    const tocBtn = container.querySelector(
      '[data-pelago-ide-breadcrumb-actions="left"] button[aria-label="Table of Contents"]'
    ) as HTMLButtonElement
    expect(tocBtn).toBeTruthy()
    fireEvent.click(tocBtn)
    expect(onToggleToc).toHaveBeenCalledTimes(1)

    // 3) Single Diff file: Prev/Next change & Open file actions live inside breadcrumbs row, still zero .editor-header bar!
    rerender(
      <HostedHarness
        file={{
          id: 'diff:wt-1:unstaged:app.ts',
          filePath: 'D:/repo/app.ts',
          relativePath: 'app.ts',
          worktreeId: 'wt-1',
          language: 'typescript',
          isDirty: false,
          mode: 'diff',
          diffSource: 'unstaged'
        }}
        isMarkdown={false}
        isDiffSurface
        isSingleDiff
        hasEditorToggle={false}
        canShowToc={false}
      />
    )
    expect(container.querySelector('.editor-header')).toBeNull()
    const actionsSlot = container.querySelector('[data-pelago-ide-breadcrumb-actions="left"]')!
    expect(actionsSlot.querySelector('button[aria-label="Open file"]')).toBeTruthy()
    expect(actionsSlot.querySelector('button[aria-label="Previous change"]')).toBeTruthy()
    expect(actionsSlot.querySelector('button[aria-label="Next change"]')).toBeTruthy()
  })
})
