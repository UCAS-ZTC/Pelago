// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

const botWorkspaceMocks = vi.hoisted(() => ({
  botWorkspaceIds: new Set<string>(),
  activateAndRevealWorkspace: vi.fn()
}))

vi.mock('@/components/app-rail/pelago-code-workspace-switch', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    isBotOrGroupHomeWorkspace: (workspaceId: string | null) =>
      Boolean(workspaceId && botWorkspaceMocks.botWorkspaceIds.has(workspaceId))
  }
})
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: (...args: unknown[]) =>
    botWorkspaceMocks.activateAndRevealWorkspace(...args)
}))

import { useAppStore } from '@/store/index'
import { openEvidenceSourceInEditor } from './pelago-artifacts-client'

const originalApi = window.api
const initialStoreState = useAppStore.getState()

afterEach(() => {
  window.api = originalApi
  botWorkspaceMocks.botWorkspaceIds.clear()
  botWorkspaceMocks.activateAndRevealWorkspace.mockReset()
  useAppStore.setState(initialStoreState, true)
})

describe('openEvidenceSourceInEditor [L-2] a2a_remote OS openPath guard', () => {
  it('blocks OS shell.openPath fallback for untrusted a2a_remote artifacts', () => {
    const openPath = vi.fn(async () => ({ ok: true }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload shell stub for security test.
    window.api = {
      ...window.api,
      shell: { openPath }
    } as unknown as typeof window.api

    const opened = openEvidenceSourceInEditor({
      source: {
        sourceId: 'src-remote',
        kind: 'file',
        label: 'payload.exe',
        absolutePath: '/tmp/untrusted.exe',
        contentSha256: 'abc',
        charLength: 10
      },
      span: null,
      producerKind: 'a2a_remote'
    })

    expect(opened).toBe(false)
    expect(openPath).not.toHaveBeenCalled()
  })

  it('still allows OS shell.openPath fallback for local bot_cli artifacts when no workspace is open', () => {
    const openPath = vi.fn(async () => ({ ok: true }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload shell stub for security test.
    window.api = {
      ...window.api,
      shell: { openPath }
    } as unknown as typeof window.api

    const opened = openEvidenceSourceInEditor({
      source: {
        sourceId: 'src-local',
        kind: 'file',
        label: 'report.pdf',
        absolutePath: '/Users/demo/report.pdf',
        contentSha256: 'def',
        charLength: 100
      },
      span: null,
      producerKind: 'bot_cli'
    })

    expect(opened).toBe(true)
    expect(openPath).toHaveBeenCalledWith('/Users/demo/report.pdf', 'local')
  })

  it('[Sec M-4] blocks executable and script extensions from OS shell.openPath fallback even for local artifacts', () => {
    const openPath = vi.fn(async () => ({ ok: true }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload shell stub for security test.
    window.api = {
      ...window.api,
      shell: { openPath }
    } as unknown as typeof window.api

    for (const dangerousPath of [
      'C:\\temp\\run.exe',
      'C:\\temp\\script.cmd',
      'C:\\temp\\run.bat',
      'C:\\temp\\exploit.ps1',
      'C:\\temp\\shortcut.lnk',
      'C:\\temp\\macro.vbs',
      '/tmp/no-extension'
    ]) {
      const opened = openEvidenceSourceInEditor({
        source: {
          sourceId: 'src-danger',
          kind: 'file',
          label: dangerousPath,
          absolutePath: dangerousPath,
          contentSha256: 'bad',
          charLength: 10
        },
        span: null,
        producerKind: 'bot_cli'
      })
      expect(opened).toBe(false)
    }
    expect(openPath).not.toHaveBeenCalled()
  })

  it('[C-02] excludes bot home workspaces when locating evidence in editor so Monaco opens in a real code workspace', () => {
    botWorkspaceMocks.botWorkspaceIds.add('folder:bot-home-1')
    const openFile = vi.fn(() => 'file-tab-1')
    const setMarkdownViewMode = vi.fn()
    const realWorktree = {
      id: 'wt-code-1',
      repoId: 'repo-1',
      path: '/work/real-project',
      branch: 'main',
      isArchived: false
    }
    useAppStore.setState({
      activeWorktreeId: 'folder:bot-home-1',
      folderWorkspaces: [
        {
          id: 'bot-home-1',
          name: 'Chief Bot',
          folderPath: '/home/user/.orca/bots/chief',
          isArchived: false
        }
      ] as never,
      worktreesByRepo: { 'repo-1': [realWorktree] } as never,
      getKnownWorktreeById: ((id: string) =>
        id === 'wt-code-1' ? realWorktree : undefined) as never,
      openFile: openFile as never,
      setMarkdownViewMode: setMarkdownViewMode as never
    })

    const opened = openEvidenceSourceInEditor({
      source: {
        sourceId: 'src-doc',
        kind: 'file',
        label: 'notes.md',
        absolutePath: '/work/real-project/notes.md',
        workspacePath: 'notes.md',
        contentSha256: 'abc',
        charLength: 42
      },
      span: {
        spanId: 'sp_1',
        sourceIndex: 0,
        extractionClass: 'fact',
        extractionText: 'hello',
        alignmentStatus: 'exact',
        confidence: 1,
        charStart: 0,
        charEnd: 5,
        lineStart: 3,
        lineEnd: 3,
        colStart: 1,
        matchedText: 'hello'
      },
      producerKind: 'user_manual'
    })

    expect(opened).toBe(true)
    expect(botWorkspaceMocks.activateAndRevealWorkspace).toHaveBeenCalledWith(
      'wt-code-1',
      expect.objectContaining({ executionHostId: 'local' })
    )
    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/work/real-project/notes.md',
        worktreeId: 'wt-code-1'
      }),
      expect.anything()
    )
  })
})
