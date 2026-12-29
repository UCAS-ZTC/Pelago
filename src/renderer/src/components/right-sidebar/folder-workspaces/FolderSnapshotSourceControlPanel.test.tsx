// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type {
  FolderSnapshotRollbackResult,
  FolderSnapshotStatusDiffResult,
  FolderSnapshotSummary
} from '../../../../../shared/rpc-contract/filesystem/folder-snapshot-params'

const mocks = vi.hoisted(() => ({
  ensureFolderSnapshotBaseline: vi.fn(),
  getFolderSnapshotStatusDiff: vi.fn(),
  createFolderSnapshotCheckpoint: vi.fn(),
  rollbackFolderSnapshot: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('@/runtime/filesystem/folder-snapshot-client', () => ({
  ensureFolderSnapshotBaseline: mocks.ensureFolderSnapshotBaseline,
  getFolderSnapshotStatusDiff: mocks.getFolderSnapshotStatusDiff,
  createFolderSnapshotCheckpoint: mocks.createFolderSnapshotCheckpoint,
  rollbackFolderSnapshot: mocks.rollbackFolderSnapshot
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    warning: vi.fn(),
    info: vi.fn()
  }
}))

import { FolderSnapshotSourceControlPanel } from './FolderSnapshotSourceControlPanel'

const initialStoreState = useAppStore.getState()

function makeSummary(overrides: Partial<FolderSnapshotSummary> = {}): FolderSnapshotSummary {
  return {
    workspaceKey: 'local:folder:notes',
    executionHostId: 'local',
    workspaceId: 'folder:notes',
    sourceDir: 'D:\\Projects\\notes',
    hasBaseline: true,
    hasPreRollbackBackup: false,
    createdAt: 100,
    updatedAt: 200,
    fileCount: 4,
    totalBytes: 1024,
    skippedSymlinks: 0,
    available: true,
    ...overrides
  }
}

describe('FolderSnapshotSourceControlPanel (R4-1A)', () => {
  beforeEach(() => {
    mocks.ensureFolderSnapshotBaseline.mockReset()
    mocks.getFolderSnapshotStatusDiff.mockReset()
    mocks.createFolderSnapshotCheckpoint.mockReset()
    mocks.rollbackFolderSnapshot.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
    useAppStore.setState(initialStoreState, true)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('renders live folder diffs, expands diff hunks, creates checkpoint, and rolls back with backup restore', async () => {
    const summary = makeSummary({ hasPreRollbackBackup: true })
    const diffResult: FolderSnapshotStatusDiffResult = {
      summary,
      changedFileCount: 3,
      addedCount: 1,
      modifiedCount: 1,
      deletedCount: 1,
      addedLines: 3,
      removedLines: 2,
      changes: [
        {
          path: 'notes.md',
          status: 'modified',
          addedLines: 2,
          removedLines: 1,
          isBinary: false,
          sensitive: false,
          diffHunk: '@@ -1 +1,2 @@\n-old line\n+new line\n+extra line'
        },
        {
          path: 'todo.txt',
          status: 'added',
          addedLines: 1,
          removedLines: 0,
          isBinary: false,
          sensitive: false,
          diffHunk: '@@ -0,0 +1 @@\n+ship it'
        },
        {
          path: 'removed.txt',
          status: 'deleted',
          addedLines: 0,
          removedLines: 1,
          isBinary: false,
          sensitive: false,
          diffHunk: '@@ -1 +0,0 @@\n-gone line'
        }
      ]
    }
    const cleanAfterRollback: FolderSnapshotStatusDiffResult = {
      summary: makeSummary({ hasPreRollbackBackup: true }),
      changedFileCount: 0,
      addedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      addedLines: 0,
      removedLines: 0,
      changes: []
    }

    mocks.ensureFolderSnapshotBaseline.mockResolvedValue(summary)
    mocks.getFolderSnapshotStatusDiff
      .mockResolvedValueOnce(diffResult)
      .mockResolvedValueOnce(diffResult)
      .mockResolvedValueOnce(cleanAfterRollback)
      .mockResolvedValueOnce(diffResult)
    mocks.createFolderSnapshotCheckpoint.mockResolvedValue(makeSummary({ fileCount: 5 }))
    const rollbackRes: FolderSnapshotRollbackResult = {
      summary: makeSummary({ hasPreRollbackBackup: true }),
      restoredCount: 1,
      removedCount: 1,
      deletedCount: 0,
      backupCreatedAt: 200
    }
    mocks.rollbackFolderSnapshot.mockResolvedValue(rollbackRes)

    const openFile = vi.fn()
    useAppStore.setState({ openFile })

    render(
      <TooltipProvider>
        <FolderSnapshotSourceControlPanel
          workspaceId="folder:notes"
          sourceDir={'D:\\Projects\\notes'}
          workspaceName="notes"
          executionHostId="local"
        />
      </TooltipProvider>
    )

    await screen.findByText('notes.md')
    expect(document.querySelector('[data-pelago-folder-snapshot-sc]')).not.toBeNull()
    expect(screen.getByText('todo.txt')).toBeTruthy()

    // Clicking file row opens unified diff preview in Central Editor Stage and expands inline diff hunk
    fireEvent.click(screen.getByRole('button', { name: /notes\.md/ }))
    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({
        relativePath: 'notes.md',
        worktreeId: 'folder:notes',
        mode: 'diff',
        diffSource: 'unstaged'
      }),
      { preview: true }
    )
    expect(screen.getByText('+new line')).toBeTruthy()

    // Clicking a deleted file also opens a read-only diff tab in Central Editor Stage
    fireEvent.click(screen.getByRole('button', { name: /removed\.txt/ }))
    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({
        relativePath: 'removed.txt',
        worktreeId: 'folder:notes',
        mode: 'diff',
        diffSource: 'branch'
      }),
      { preview: true }
    )
    expect(screen.getByText('-gone line')).toBeTruthy()

    // Create checkpoint
    fireEvent.click(screen.getByRole('button', { name: /Create Checkpoint/ }))
    await vi.waitFor(() => {
      expect(mocks.createFolderSnapshotCheckpoint).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: 'folder:notes', sourceDir: 'D:\\Projects\\notes' })
      )
      expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    })

    // Rollback to baseline
    fireEvent.click(screen.getByRole('button', { name: /Rollback to Snapshot/ }))
    await vi.waitFor(() => {
      expect(mocks.rollbackFolderSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: 'folder:notes', sourceDir: 'D:\\Projects\\notes' })
      )
      expect(screen.getByText('Workspace matches snapshot baseline')).toBeTruthy()
    })

    // [R2-33] Clean snapshot disables rollback with hover Tooltip explaining why.
    const disabledRollbackBtn = screen.getByRole('button', {
      name: /Rollback to Snapshot/
    }) as HTMLButtonElement
    expect(disabledRollbackBtn.disabled).toBe(true)
    expect(disabledRollbackBtn.closest('span[title]')?.getAttribute('title')).toBe(
      'Workspace matches the snapshot baseline; there are no changes to roll back.'
    )

    // Restore pre-rollback backup
    fireEvent.click(screen.getByRole('button', { name: /Restore Pre-Rollback Backup/ }))
    await vi.waitFor(() => {
      expect(mocks.rollbackFolderSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'folder:notes',
          restorePreRollbackBackup: true
        })
      )
    })
  })

  it('shows unavailable notice cleanly when remote SSH host has no Pelago runtime service', async () => {
    const unavailable = makeSummary({
      executionHostId: 'ssh:raw-host',
      hasBaseline: false,
      available: false,
      unavailableReason: 'remote_unserved'
    })
    mocks.ensureFolderSnapshotBaseline.mockResolvedValue(unavailable)

    render(
      <TooltipProvider>
        <FolderSnapshotSourceControlPanel
          workspaceId="folder:remote"
          sourceDir="/srv/remote"
          workspaceName="remote"
          executionHostId="ssh:raw-host"
        />
      </TooltipProvider>
    )

    await screen.findByText('Folder Snapshot Unavailable')
    expect(screen.getByText(/Pelago managed runtime is not active/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Create Checkpoint/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})
