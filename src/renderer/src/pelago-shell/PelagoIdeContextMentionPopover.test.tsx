// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/file-actions/quick-open/quick-open-file-list', () => ({
  useRuntimeFileListForWorktree: () => ({
    files: ['README.md', 'docs/guide.md', 'src/index.ts'],
    loading: false,
    loadError: null
  })
}))

import { PelagoIdeContextMentionPopover } from './PelagoIdeContextMentionPopover'

describe('PelagoIdeContextMentionPopover dedup and non-Git labeling (R1-28)', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('deduplicates .md files in "all" tab while keeping them in "file" and "doc" tabs', () => {
    const { container } = render(
      <PelagoIdeContextMentionPopover
        open
        onOpenChange={vi.fn()}
        worktreeId="wt-1"
        worktreePath="D:/repo"
        hostId="local"
        isGitWorkspace
        query=""
        onQueryChange={vi.fn()}
        attachedIds={new Set()}
        onAttach={vi.fn()}
      >
        <div>anchor</div>
      </PelagoIdeContextMentionPopover>
    )

    // In "all" category, README.md appears once (as doc:README.md), NOT duplicated as file:README.md.
    expect(document.querySelector('[data-pelago-ide-context-item="doc:README.md"]')).toBeTruthy()
    expect(document.querySelector('[data-pelago-ide-context-item="file:README.md"]')).toBeNull()
    expect(document.querySelector('[data-pelago-ide-context-item="file:src/index.ts"]')).toBeTruthy()

    // Switching explicitly to "file" tab still shows README.md.
    const fileTab = document.querySelector('[data-pelago-ide-context-cat="file"]') as HTMLButtonElement
    fireEvent.click(fileTab)
    expect(document.querySelector('[data-pelago-ide-context-item="file:README.md"]')).toBeTruthy()
    expect(container).toBeTruthy()
  })

  it('labels changes as Snapshot changes instead of Git changes in non-Git folders', () => {
    render(
      <PelagoIdeContextMentionPopover
        open
        onOpenChange={vi.fn()}
        worktreeId="folder:1"
        worktreePath="D:/notes"
        hostId="local"
        isGitWorkspace={false}
        query=""
        onQueryChange={vi.fn()}
        attachedIds={new Set()}
        onAttach={vi.fn()}
      >
        <div>anchor</div>
      </PelagoIdeContextMentionPopover>
    )

    const gitQuickItem = document.querySelector('[data-pelago-ide-context-item="git"]')!
    expect(gitQuickItem.textContent).toContain('Snapshot changes')
    expect(gitQuickItem.textContent).not.toContain('Git Changes')
    expect(screen.queryByText('Git Changes')).toBeNull()
  })
})
