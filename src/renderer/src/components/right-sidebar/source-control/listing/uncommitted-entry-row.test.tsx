// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import { UncommittedEntryRow } from './uncommitted-entry-row'

vi.mock('./entry-context-menu', () => ({
  SourceControlEntryContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

afterEach(cleanup)

const sampleEntry: GitStatusEntry = {
  path: 'src/app.ts',
  status: 'modified',
  area: 'unstaged',
  added: 4,
  removed: 1
}

describe('UncommittedEntryRow accessibility & keyboard activation (H-06)', () => {
  it('exposes semantic button role, tabIndex, and activates on Enter and Space without double-firing inner actions', () => {
    const onOpen = vi.fn()
    const onStage = vi.fn().mockResolvedValue(undefined)
    const onDiscard = vi.fn()

    render(
      <TooltipProvider>
        <UncommittedEntryRow
          entryKey="unstaged:src/app.ts"
          entry={sampleEntry}
          currentWorktreeId="wt-1"
          worktreePath="/repo"
          isOpenFile
          onRevealInExplorer={vi.fn()}
          onOpen={onOpen}
          onStage={onStage}
          onResolveConflict={vi.fn().mockResolvedValue(undefined)}
          onUnstage={vi.fn().mockResolvedValue(undefined)}
          onDiscard={onDiscard}
          commentCount={0}
        />
      </TooltipProvider>
    )

    const row = screen.getByTestId('source-control-entry')
    expect(row.getAttribute('role')).toBe('button')
    expect(row.getAttribute('tabindex')).toBe('0')
    expect(row.getAttribute('aria-current')).toBe('true')

    fireEvent.keyDown(row, { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith(sampleEntry)

    fireEvent.keyDown(row, { key: ' ' })
    expect(onOpen).toHaveBeenCalledTimes(2)

    // Activating an inner action button must not trigger row open.
    const stageBtn = screen.getByRole('button', { name: 'Stage' })
    fireEvent.keyDown(stageBtn, { key: 'Enter' })
    fireEvent.click(stageBtn)
    expect(onStage).toHaveBeenCalledWith('src/app.ts')
    expect(onOpen).toHaveBeenCalledTimes(2)
  })
})
