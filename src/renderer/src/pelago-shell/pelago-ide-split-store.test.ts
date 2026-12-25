import { beforeEach, describe, expect, it } from 'vitest'
import {
  closePelagoIdeRightSplit,
  getPelagoIdeFocusedFileId,
  openPelagoIdeSplitRight,
  resetPelagoIdeSplitStoreForTesting,
  setPelagoIdeFocusedPane,
  setPelagoIdeLeftActiveBrowser,
  setPelagoIdeLeftActiveFile,
  toIdeBrowserTabKey
} from './pelago-ide-split-store'

describe('pelago-ide-split-store focused file resolution (R1-30)', () => {
  beforeEach(() => {
    resetPelagoIdeSplitStoreForTesting()
  })

  it('tracks right-pane focused file independently from left activeFileId and falls back cleanly', () => {
    setPelagoIdeLeftActiveFile('wt-1', 'file-a')
    expect(getPelagoIdeFocusedFileId('wt-1', 'file-a')).toBe('file-a')

    openPelagoIdeSplitRight('wt-1', 'file-b', 'file-a')
    expect(getPelagoIdeFocusedFileId('wt-1', 'file-a')).toBe('file-b')

    setPelagoIdeFocusedPane('wt-1', 'left')
    expect(getPelagoIdeFocusedFileId('wt-1', 'file-a')).toBe('file-a')

    setPelagoIdeFocusedPane('wt-1', 'right')
    expect(getPelagoIdeFocusedFileId('wt-1', 'file-a')).toBe('file-b')

    // Browser tab in focused right pane returns null (not a stale left-pane code file).
    openPelagoIdeSplitRight('wt-1', toIdeBrowserTabKey('browser-1'), 'file-a')
    expect(getPelagoIdeFocusedFileId('wt-1', 'file-a')).toBeNull()

    // Closing right split restores focus to left file.
    closePelagoIdeRightSplit('wt-1')
    expect(getPelagoIdeFocusedFileId('wt-1', 'file-a')).toBe('file-a')

    // Left browser tab active returns null.
    setPelagoIdeLeftActiveBrowser('wt-1', toIdeBrowserTabKey('browser-2'))
    expect(getPelagoIdeFocusedFileId('wt-1', 'file-a')).toBeNull()
  })
})
