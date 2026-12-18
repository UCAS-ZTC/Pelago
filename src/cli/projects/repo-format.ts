import { branchRefLabels } from '../../shared/git/refs/branch-ref-label'
import type {
  RuntimeRepoList,
  RuntimeRepoSearchRefs
} from '../../shared/worktree/catalog/runtime-worktree-contracts'

export type FormattedRepoListFolderRow = {
  id: string
  workspaceId?: string
  name: string
  folderPath: string
}

export type FormattedRepoListInput = RuntimeRepoList & {
  folderWorkspaces?: readonly FormattedRepoListFolderRow[]
}

export function formatRepoList(result: FormattedRepoListInput): string {
  const folderWorkspaces = result.folderWorkspaces ?? []
  if (result.repos.length === 0 && folderWorkspaces.length === 0) {
    return 'No repos found.'
  }
  const repoLines = result.repos.map(
    (repo) =>
      `${repo.id}  ${repo.displayName}  ${repo.path}${typeof repo.hiddenAt === 'number' ? '  (hidden)' : ''}`
  )
  const folderLines = folderWorkspaces.map(
    (fw) => `${fw.workspaceId ?? `folder:${fw.id}`}  ${fw.name}  ${fw.folderPath}  (folder-workspace)`
  )
  return [...repoLines, ...folderLines].join('\n')
}

export function formatRepoShow(result: { repo: Record<string, unknown> }): string {
  return Object.entries(result.repo)
    .map(
      ([key, value]) =>
        `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`
    )
    .join('\n')
}

export function formatRepoRefs(result: RuntimeRepoSearchRefs): string {
  if (result.refs.length === 0) {
    return 'No refs found.'
  }
  const labels = branchRefLabels(result.refs)
  const text = result.refs.map((ref) => labels.get(ref) ?? ref).join('\n')
  return result.truncated ? `${text}\n\ntruncated: yes` : text
}
