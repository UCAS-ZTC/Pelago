import { describe, expect, it } from 'vitest'
import { createEditorStore } from '../editor-slice-test-harness'

describe('openFile Windows path separator & drive-casing deduplication (H-07)', () => {
  it('deduplicates D:\\proj\\a.ts and d:/proj/a.ts to a single tab and supports cross-style activation & close', () => {
    const store = createEditorStore()

    const firstId = store.getState().openFile({
      filePath: 'D:\\proj\\a.ts',
      relativePath: 'a.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      mode: 'edit'
    })

    const secondId = store.getState().openFile({
      filePath: 'd:/proj/a.ts',
      relativePath: 'a.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      mode: 'edit'
    })

    expect(secondId).toBe(firstId)
    expect(store.getState().openFiles).toHaveLength(1)
    expect(store.getState().activeFileId).toBe(firstId)

    // Opening a second file and reactivating the first via forward-slash lowercase drive path resolves cleanly.
    const otherId = store.getState().openFile({
      filePath: 'D:\\proj\\b.ts',
      relativePath: 'b.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      mode: 'edit'
    })
    expect(store.getState().openFiles).toHaveLength(2)
    expect(store.getState().activeFileId).toBe(otherId)

    store.getState().setActiveFile('d:/proj/a.ts', 'wt-1')
    expect(store.getState().activeFileId).toBe(firstId)

    // Closing via alternate separator / drive-letter casing closes the deduplicated tab.
    store.getState().closeFile('d:/proj/a.ts')
    expect(store.getState().openFiles.map((f) => f.id)).toEqual([otherId])
  })

  it('keeps distinct case-sensitive POSIX paths as separate tabs', () => {
    const store = createEditorStore()

    const upperId = store.getState().openFile({
      filePath: '/repo/Foo.ts',
      relativePath: 'Foo.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      mode: 'edit'
    })
    const lowerId = store.getState().openFile({
      filePath: '/repo/foo.ts',
      relativePath: 'foo.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      mode: 'edit'
    })

    expect(lowerId).not.toBe(upperId)
    expect(store.getState().openFiles).toHaveLength(2)
  })
})
