// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { assertEditorBufferInvariant } from './editor-buffer-record-lifecycle'
import { openFolderSnapshotFileDiffTab } from '@/pelago-shell/pelago-ide-agent-review'
import { notifyExternalFileReload } from '@/pelago-shell/pelago-ide-transaction-review-ops'
import { getEditorDisplayLabel } from '@/components/editor/panel/header/editor-labels'
import { ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT } from '@/components/editor/autosave/editor-autosave'

describe('Editor buffer record lifecycle & non-Git snapshot diff isolation (R2-18)', () => {
  const worktreeId = 'folder:f-nongit'
  const worktreePath = 'D:/plain-folder'

  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true)
    useAppStore.setState({
      activeWorktreeId: worktreeId,
      folderWorkspaces: [
        {
          id: 'f-nongit',
          name: 'plain-folder',
          folderPath: worktreePath,
          createdAt: 1,
          updatedAt: 1
        }
      ] as never
    })
  })

  it('isolates non-Git snapshot diff tabs (alpha.txt & README.md) from open edit buffers with 0 invariant errors', () => {
    const store = useAppStore.getState()
    const alphaEditId = store.openFile({
      filePath: `${worktreePath}/alpha.txt`,
      relativePath: 'alpha.txt',
      worktreeId,
      language: 'plaintext',
      mode: 'edit'
    })
    const readmeEditId = store.openFile({
      filePath: `${worktreePath}/README.md`,
      relativePath: 'README.md',
      worktreeId,
      language: 'markdown',
      mode: 'edit'
    })

    // Stamp disk signatures on open edit tabs (as file loading does).
    useAppStore.getState().setLastKnownDiskSignature(alphaEditId, 'sig-alpha-v1')
    useAppStore.getState().setLastKnownDiskSignature(readmeEditId, 'sig-readme-v1')
    expect(() => assertEditorBufferInvariant(useAppStore.getState())).not.toThrow()

    // Open non-Git snapshot diff tabs via View All Diff / single-file click while edit tabs are open.
    expect(() => {
      openFolderSnapshotFileDiffTab({
        worktreeId,
        worktreePath,
        entry: { path: 'alpha.txt', status: 'modified' },
        preview: false
      })
      openFolderSnapshotFileDiffTab({
        worktreeId,
        worktreePath,
        entry: { path: 'README.md', status: 'modified' },
        preview: false
      })
    }).not.toThrow()

    const afterDiff = useAppStore.getState()
    expect(() => assertEditorBufferInvariant(afterDiff)).not.toThrow()

    const alphaDiff = afterDiff.openFiles.find(
      (f) => f.relativePath === 'alpha.txt' && f.mode === 'diff'
    )
    const readmeDiff = afterDiff.openFiles.find(
      (f) => f.relativePath === 'README.md' && f.mode === 'diff'
    )
    expect(alphaDiff).toBeDefined()
    expect(readmeDiff).toBeDefined()
    expect(alphaDiff!.id).not.toBe(alphaEditId)
    expect(readmeDiff!.id).not.toBe(readmeEditId)
    expect(alphaDiff!.readOnly).toBe(true)
    expect(readmeDiff!.readOnly).toBe(true)
    // README.md stays in diff mode with "(diff)" / "(差异)" label instead of collapsing into edit/preview.
    expect(getEditorDisplayLabel(readmeDiff!, 'fileName')).toContain('README.md')
    expect(getEditorDisplayLabel(readmeDiff!, 'fileName')).toMatch(/diff|差异/i)

    // External reload notification + disk signature update on edit tab keeps buffer invariant intact.
    const events: Event[] = []
    const onReload = (e: Event) => events.push(e)
    window.addEventListener(ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, onReload)
    try {
      notifyExternalFileReload(worktreeId, worktreePath, ['alpha.txt', 'README.md'])
      useAppStore.getState().setLastKnownDiskSignature(alphaEditId, 'sig-alpha-v2')
      useAppStore.getState().setLastKnownDiskSignature(readmeEditId, 'sig-readme-v2')
    } finally {
      window.removeEventListener(ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, onReload)
    }
    expect(events).toHaveLength(2)
    expect(() => assertEditorBufferInvariant(useAppStore.getState())).not.toThrow()
    expect(
      useAppStore.getState().openFiles.find((f) => f.id === alphaEditId)?.lastKnownDiskSignature
    ).toBe('sig-alpha-v2')
    expect(
      useAppStore.getState().openFiles.find((f) => f.id === alphaDiff!.id)?.lastKnownDiskSignature
    ).toBeUndefined()
  })

  it('defensively isolates a colliding diff openFile() call without reopenId so mirror invariant never crashes', () => {
    const editId = useAppStore.getState().openFile({
      filePath: `${worktreePath}/note.txt`,
      relativePath: 'note.txt',
      worktreeId,
      language: 'plaintext',
      mode: 'edit'
    })
    useAppStore.getState().setLastKnownDiskSignature(editId, 'sig-note-v1')

    // Simulate a legacy caller calling openFile({ mode: 'diff' }) without reopenId on the same path.
    expect(() => {
      useAppStore.getState().openFile(
        {
          filePath: `${worktreePath}/note.txt`,
          relativePath: 'note.txt',
          worktreeId,
          language: 'plaintext',
          mode: 'diff',
          diffSource: 'unstaged'
        },
        { preview: true }
      )
    }).not.toThrow()

    const state = useAppStore.getState()
    expect(() => assertEditorBufferInvariant(state)).not.toThrow()
    const matching = state.openFiles.filter((f) => f.relativePath === 'note.txt')
    expect(matching).toHaveLength(2)
    expect(new Set(matching.map((f) => f.id)).size).toBe(2)
    const diffTab = matching.find((f) => f.mode === 'diff')!
    expect(diffTab.readOnly).toBe(true)
    expect(state.activeFileId).toBe(diffTab.id)
  })
})
