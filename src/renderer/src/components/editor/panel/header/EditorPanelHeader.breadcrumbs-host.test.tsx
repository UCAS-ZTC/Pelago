// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { EditorReloadUi } from '../../external-changes/reload-from-disk/editor-reload-from-disk-feedback'
import { EditorPanelHeader } from './EditorPanelHeader'

vi.mock('../../../diff-comments/use-visible-worktree-diff-comments', () => ({
  useVisibleWorktreeDiffComments: () => ({ owner: null, comments: [] })
}))
vi.mock('../../diff/review/diff-navigation-context', () => ({
  useDiffNavigation: () => ({ changeCount: 0, goToPreviousDiff: vi.fn(), goToNextDiff: vi.fn() })
}))
vi.mock('../../review-note-delivery/notes-copy-clear', () => ({
  useClearNotesConfirm: () => ({ dialog: null, requestClear: vi.fn() })
}))
vi.mock('../../external-changes/reload-from-disk/useEditorPanelReloadFromDisk', () => ({
  useEditorFileWatchPaused: () => false
}))
vi.mock('../../external-changes/reload-from-disk/editor-reload-in-flight', () => ({
  useEditorReloadInFlight: () => ({ busy: false })
}))

const MD_FILE: OpenFile = {
  id: 'file-md-1',
  filePath: '/repo/README.md',
  relativePath: 'README.md',
  worktreeId: 'wt-1',
  language: 'markdown',
  isDirty: false,
  mode: 'edit'
}

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

describe('EditorPanelHeader when hosted in Engineering Mode breadcrumbs', () => {
  it('exposes Open Markdown Preview in the actions menu, announces copiedPathVisible, and passes panel-scoped focusScope on reload', async () => {
    const portalSlot = document.createElement('div')
    portalSlot.setAttribute('data-pelago-ide-breadcrumb-actions', 'left')
    document.body.appendChild(portalSlot)

    const panelContainer = document.createElement('div')
    const conflictBanner = document.createElement('div')
    conflictBanner.setAttribute('data-external-change-banner-file-id', 'file-md-1')
    panelContainer.appendChild(conflictBanner)
    document.body.appendChild(panelContainer)

    const onOpenMarkdownPreview = vi.fn()
    let capturedReloadUi: EditorReloadUi | undefined

    render(
      <TooltipProvider>
        <EditorPanelHeader
          activeFile={MD_FILE}
          viewStateId="file-md-1"
          copiedPathVisible
          isSingleDiff={false}
          isDiffSurface={false}
          isMarkdown
          isCsv={false}
          isNotebook={false}
          hasEditorToggle={false}
          availableEditorToggleModes={['source']}
          effectiveToggleValue="source"
          canOpenPreview={false}
          canShowMarkdownPreview
          canShowMarkdownTableOfContents={false}
          isMarkdownTableOfContentsDisabled={false}
          shouldShowMarkdownExportAction={false}
          canExportMarkdownToPdf={false}
          showMarkdownTableOfContents={false}
          canShowMarkdownFrontmatterToggle={false}
          markdownFrontmatterVisible={false}
          sideBySide={false}
          openFileState={{ canOpen: true }}
          onCopyPath={vi.fn()}
          onOpenDiffTargetFile={vi.fn()}
          onOpenPreview={vi.fn()}
          onOpenMarkdownPreview={onOpenMarkdownPreview}
          onToggleSideBySide={vi.fn()}
          onEditorToggleChange={vi.fn()}
          onToggleMarkdownTableOfContents={vi.fn()}
          onToggleMarkdownFrontmatter={vi.fn()}
          onExportMarkdownToPdf={vi.fn()}
          onReloadFromDisk={(ui) => {
            capturedReloadUi = ui
          }}
          hostInBreadcrumbs
          hostedPortalContainer={portalSlot}
          reloadFocusScopeRef={{ current: panelContainer }}
        />
      </TooltipProvider>
    )

    // X55: copiedPathVisible must produce visible + aria-live="polite" feedback inside the hosted header.
    const liveStatus = Array.from(portalSlot.querySelectorAll('[aria-live="polite"]')).find((el) =>
      /copied/i.test(el.textContent ?? '')
    )
    expect(liveStatus).toBeDefined()

    // X56: clicking Reload from Disk passes the panel container as focusScope (so the conflict banner is found).
    const reloadBtn = portalSlot.querySelector<HTMLButtonElement>('button[aria-label*="Reload"]')
    expect(reloadBtn).not.toBeNull()
    fireEvent.click(reloadBtn!)
    expect(capturedReloadUi?.focusScope).toBe(panelContainer)
    expect(
      capturedReloadUi?.focusScope?.querySelector('[data-external-change-banner-file-id="file-md-1"]')
    ).toBe(conflictBanner)

    // X54: actions menu ("...") exposes Open Markdown Preview when hosted in breadcrumbs.
    const menuTrigger = portalSlot.querySelector<HTMLButtonElement>('[data-editor-actions-trigger]')!
    fireEvent.pointerDown(menuTrigger)
    await waitFor(() => {
      expect(screen.getByText(/Open Markdown Preview/i)).toBeTruthy()
    })
  })
})
