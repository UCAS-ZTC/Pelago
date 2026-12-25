// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetRuntimeGitDiff = vi.hoisted(() => vi.fn())
const mockGetFolderSnapshotStatusDiff = vi.hoisted(() => vi.fn())
const mockForEachVisible = vi.hoisted(() => vi.fn())
const mockForEachLive = vi.hoisted(() => vi.fn())
const mockReadTerminalContextText = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/source-control/git/runtime-git-diff-client', () => ({
  getRuntimeGitDiff: mockGetRuntimeGitDiff
}))

vi.mock('@/runtime/filesystem/folder-snapshot-client', () => ({
  getFolderSnapshotStatusDiff: mockGetFolderSnapshotStatusDiff
}))

vi.mock('@/lib/pane-manager/pane-manager-registry', () => ({
  forEachVisibleInternalPane: mockForEachVisible,
  forEachLivePaneForDesyncSentinel: mockForEachLive
}))

vi.mock('@/lib/agent-session/context/terminal-context-text', () => ({
  readTerminalContextText: mockReadTerminalContextText
}))

import { useAppStore } from '@/store/index'
import {
  collectGitOrFolderDiffSummary,
  readActiveBottomTerminalSnippet
} from './pelago-ide-context-mention-readers'

describe('pelago-ide-context-mention-readers (R1-28)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({
      tabsByWorktree: {},
      activeTabIdByWorktree: {}
    })
  })

  it('produces real unified diff hunks at line 160 instead of first 1200 chars and handles deleted files', async () => {
    const origLines = Array.from({ length: 180 }, (_, i) => `const line_${i + 1} = ${i + 1}`)
    const modLines = [...origLines]
    modLines[159] = 'const line_160 = "UPDATED_AT_160"'

    mockGetRuntimeGitDiff
      .mockResolvedValueOnce({
        kind: 'text',
        originalContent: `${origLines.join('\n')}\n`,
        modifiedContent: `${modLines.join('\n')}\n`
      })
      .mockResolvedValueOnce({
        kind: 'text',
        originalContent: 'old removed line\n',
        modifiedContent: ''
      })

    const summary = await collectGitOrFolderDiffSummary({
      worktreeId: 'wt-1',
      worktreePath: 'D:/repo',
      hostId: 'local',
      isGitWorkspace: true,
      gitEntries: [
        { path: 'src/big.ts', area: 'unstaged', status: 'modified' },
        { path: 'src/deleted.ts', area: 'unstaged', status: 'deleted' }
      ]
    })

    expect(summary).toContain('@@ -157,7 +157,7 @@')
    expect(summary).toContain('-const line_160 = 160')
    expect(summary).toContain('+const line_160 = "UPDATED_AT_160"')
    expect(summary).not.toContain('const line_1 = 1')
    expect(summary).toContain('-old removed line')
  })

  it('includes non-Git folder snapshot diff hunks and redacts sensitive files', async () => {
    mockGetFolderSnapshotStatusDiff.mockResolvedValue({
      summary: { available: true },
      changedFileCount: 2,
      addedCount: 0,
      modifiedCount: 2,
      deletedCount: 0,
      addedLines: 1,
      removedLines: 1,
      changes: [
        {
          path: 'notes.txt',
          status: 'modified',
          addedLines: 1,
          removedLines: 1,
          sensitive: false,
          isBinary: false,
          diffHunk: '@@ -1,1 +1,1 @@\n-old\n+new'
        },
        {
          path: '.env',
          status: 'modified',
          addedLines: 1,
          removedLines: 0,
          sensitive: true,
          isBinary: false
        }
      ]
    })

    const summary = await collectGitOrFolderDiffSummary({
      worktreeId: 'folder:1',
      worktreePath: 'D:/notes',
      hostId: 'local',
      isGitWorkspace: false,
      gitEntries: []
    })

    expect(summary).toContain('-old')
    expect(summary).toContain('+new')
    expect(summary).toContain('[sensitive file diff redacted]')
  })

  it('strictly isolates terminal output to the requested worktreeId without cross-worktree leakage', async () => {
    const wtATerminal = { id: 'term-A' }
    const wtAContainer = document.createElement('div')
    wtAContainer.setAttribute('data-terminal-tab-id', 'tab-A')
    const innerA = document.createElement('div')
    wtAContainer.appendChild(innerA)

    useAppStore.setState({
      tabsByWorktree: {
        'wt-A': [{ id: 'tab-A', worktreeId: 'wt-A', title: 'bash' } as never],
        'wt-B': []
      },
      activeTabIdByWorktree: { 'wt-A': 'tab-A' }
    })

    mockForEachVisible.mockImplementation((cb: (pane: unknown) => boolean) => {
      cb({ container: innerA, terminal: wtATerminal })
    })
    mockForEachLive.mockImplementation((cb: (key: string, pane: unknown) => void) => {
      cb('tab-A:11111111-1111-4111-8111-111111111111', { id: 1, terminal: wtATerminal })
    })
    mockReadTerminalContextText.mockReturnValue('SECRET_FROM_WORKTREE_A sk-1234567890abcdef123456')

    // Worktree B has NO terminals -> must return empty string, NEVER leak Worktree A's output!
    expect(await readActiveBottomTerminalSnippet('wt-B')).toBe('')

    // Worktree A reads its own terminal output with secrets scrubbed.
    const outA = await readActiveBottomTerminalSnippet('wt-A')
    expect(outA).toContain('SECRET_FROM_WORKTREE_A')
    expect(outA).not.toContain('sk-1234567890abcdef123456')
    expect(outA).toContain('[REDACTED]')
  })
})
