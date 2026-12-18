// [V22-01] Tests for `pelago repo list` non-bot Folder Workspace filtering & formatting.
import { describe, expect, it } from 'vitest'
import { filterVisibleNonBotFolderWorkspacesForRepoList } from './repo'
import { formatRepoList } from './repo-format'

describe('[V22-01] pelago repo list non-bot Folder Workspace discoverability', () => {
  it('lists owner-registered Folder Workspaces while excluding bot homes, group homes & hidden Bots group', () => {
    const filtered = filterVisibleNonBotFolderWorkspacesForRepoList({
      repos: [{ path: '/work/git-repo' }],
      visibleProjectGroups: [{ id: 'pg-user' }],
      bots: [{ folderWorkspaceId: 'fw-bot-1' }],
      botGroups: [{ folderWorkspaceId: 'fw-group-1' }],
      folderWorkspaces: [
        { id: 'fw-proj-1', name: '项目工作区 1', folderPath: '/work/demo-folder', projectGroupId: 'pg-user' },
        { id: 'fw-dup', name: 'DupRepo', folderPath: '/work/git-repo', projectGroupId: 'pg-user' },
        { id: 'fw-bot-1', name: 'Bot1', folderPath: '/bots/bot-1', projectGroupId: 'pg-bots' },
        { id: 'fw-group-1', name: 'Group1', folderPath: '/bots/_group', projectGroupId: 'pg-user' },
        { id: 'fw-arch', name: 'Archived', folderPath: '/work/old', projectGroupId: 'pg-user', isArchived: true }
      ]
    })
    expect(filtered).toEqual([
      { id: 'fw-proj-1', workspaceId: 'folder:fw-proj-1', name: '项目工作区 1', folderPath: '/work/demo-folder' }
    ])

    const formatted = formatRepoList({
      repos: [{ id: 'r1', displayName: 'git-repo', path: '/work/git-repo' } as never],
      folderWorkspaces: filtered
    })
    expect(formatted).toContain('r1  git-repo  /work/git-repo')
    expect(formatted).toContain('folder:fw-proj-1  项目工作区 1  /work/demo-folder  (folder-workspace)')

    // Fail closed when neither visibleProjectGroups nor bots is available.
    expect(
      filterVisibleNonBotFolderWorkspacesForRepoList({
        repos: [],
        folderWorkspaces: [
          { id: 'fw-bot-1', name: 'SecretBot', folderPath: '/bots/bot-1', projectGroupId: 'pg-bots' }
        ]
      })
    ).toEqual([])
    expect(formatRepoList({ repos: [] })).toBe('No repos found.')
  })
})
