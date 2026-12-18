import type {
  RuntimeRepoList,
  RuntimeRepoSearchRefs
} from '../../shared/worktree/catalog/runtime-worktree-contracts'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import {
  formatRepoList,
  formatRepoRefs,
  formatRepoShow,
  type FormattedRepoListFolderRow
} from './repo-format'
import { printResult } from '../output/command-result-output'
import type { BrowserProfileListResult } from '../../shared/browser/runtime/runtime-browser-contracts'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalRepoKind,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { resolveRepoPathArgument } from './repo-path-arguments'
import { RuntimeClientError } from '../runtime/connection/types'
import { attachCliErrorData } from '../workspaces/worktree-setup-decision-recovery'
import { resolveHostFlagTarget } from '../hosts/execution-host-flag'

/** `inherit` clears the pick; anything else must name a profile on the repo's Orca host. */
async function resolveBrowserProfileFlag(
  client: HandlerContext['client'],
  value: string
): Promise<string | null> {
  if (value === 'inherit') {
    return null
  }
  const { profiles } = (await client.call<BrowserProfileListResult>('browser.profileList')).result
  if (!profiles.some((profile) => profile.id === value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Browser profile ${value} was not found. Run \`orca tab profile list\` to see profile ids.`
    )
  }
  return value
}

async function setRepoHidden(
  { flags, client, json }: Pick<HandlerContext, 'flags' | 'client' | 'json'>,
  hidden: boolean
): Promise<void> {
  const host = await resolveHostFlagTarget(flags, client)
  const result = await client.call<{ repo: Record<string, unknown> }>('repo.setHidden', {
    repo: getRequiredStringFlag(flags, 'repo'),
    hidden,
    ...(host ? { repoHostId: host.id } : {})
  })
  printResult(result, json, formatRepoShow)
}

type RawFolderWorkspaceRow = {
  id: string
  name: string
  folderPath: string
  projectGroupId?: string
  isArchived?: boolean
  orcadRetained?: unknown
}

function normalizeComparablePath(raw: string): string {
  const trimmed = raw.trim().replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
}

export function filterVisibleNonBotFolderWorkspacesForRepoList(args: {
  repos: readonly { path: string }[]
  folderWorkspaces?: readonly RawFolderWorkspaceRow[] | null
  visibleProjectGroups?: readonly { id: string }[] | null
  bots?: readonly { folderWorkspaceId?: string }[] | null
  botGroups?: readonly { folderWorkspaceId?: string }[] | null
}): FormattedRepoListFolderRow[] {
  const folders = args.folderWorkspaces
  if (!folders?.length) {
    return []
  }
  // Fail closed: require visible project groups or bots catalog so hidden bot homes never leak.
  if (!args.visibleProjectGroups && !args.bots) {
    return []
  }
  const visibleGroupIds = args.visibleProjectGroups
    ? new Set(args.visibleProjectGroups.map((group) => group.id))
    : null
  const excludedFolderIds = new Set<string>()
  for (const bot of args.bots ?? []) {
    if (bot.folderWorkspaceId) {
      excludedFolderIds.add(bot.folderWorkspaceId)
    }
  }
  for (const group of args.botGroups ?? []) {
    if (group.folderWorkspaceId) {
      excludedFolderIds.add(group.folderWorkspaceId)
    }
  }
  const repoPaths = new Set(args.repos.map((repo) => normalizeComparablePath(repo.path)))
  const out: FormattedRepoListFolderRow[] = []
  for (const fw of folders) {
    const folderPath = fw.folderPath?.trim()
    if (!folderPath || fw.isArchived || fw.orcadRetained || excludedFolderIds.has(fw.id)) {
      continue
    }
    if (visibleGroupIds && (!fw.projectGroupId || !visibleGroupIds.has(fw.projectGroupId))) {
      continue
    }
    if (repoPaths.has(normalizeComparablePath(folderPath))) {
      continue
    }
    out.push({
      id: fw.id,
      workspaceId: `folder:${fw.id}`,
      name: fw.name?.trim() || folderPath,
      folderPath
    })
  }
  return out
}

export const REPO_HANDLERS: Record<string, CommandHandler> = {
  'repo list': async ({ client, json }) => {
    const [result, foldersRes, groupsRes, botsRes, botGroupsRes] = await Promise.all([
      client.call<RuntimeRepoList>('repo.list'),
      client
        .call<{ folderWorkspaces: RawFolderWorkspaceRow[] }>('folderWorkspace.list')
        .catch(() => null),
      client.call<{ groups: { id: string }[] }>('projectGroup.list').catch(() => null),
      client.call<{ bots: { folderWorkspaceId?: string }[] }>('bots.list').catch(() => null),
      client
        .call<{ groups: { folderWorkspaceId?: string }[] }>('bots.groups.list')
        .catch(() => null)
    ])
    const folderWorkspaces = filterVisibleNonBotFolderWorkspacesForRepoList({
      repos: result.result.repos,
      folderWorkspaces: foldersRes?.result.folderWorkspaces,
      visibleProjectGroups: groupsRes?.result.groups,
      bots: botsRes?.result.bots,
      botGroups: botGroupsRes?.result.groups
    })
    const output =
      folderWorkspaces.length > 0
        ? { ...result, result: { ...result.result, folderWorkspaces } }
        : result
    printResult(output, json, formatRepoList)
  },
  'repo add': async ({ flags, client, cwd, json }) => {
    const repoPath = getRequiredStringFlag(flags, 'path')
    const kind = getOptionalRepoKind(flags)
    const result = await client
      .call<{ repo: Record<string, unknown> }>('repo.add', {
        path: resolveRepoPathArgument(repoPath, cwd, client.isRemote, 'Remote repo add'),
        ...(kind === undefined ? {} : { kind })
      })
      .catch((error: unknown) => {
        if (
          error instanceof RuntimeClientError &&
          kind !== 'folder' &&
          error.message.startsWith('Not a valid git repository:')
        ) {
          throw attachCliErrorData(error, {
            ...(error.data && typeof error.data === 'object' ? error.data : {}),
            nextSteps: [
              'This directory is not itself a Git repository (for example, a parent folder of separate Git repositories). To open it as a folder workspace without Git worktrees or source control, rerun this command with --kind folder.'
            ]
          })
        }
        throw error
      })
    printResult(result, json, formatRepoShow)
  },
  'repo show': async ({ flags, client, json }) => {
    const result = await client.call<{ repo: Record<string, unknown> }>('repo.show', {
      repo: getRequiredStringFlag(flags, 'repo')
    })
    printResult(result, json, formatRepoShow)
  },
  'repo set': async ({ flags, client, json }) => {
    const repo = getRequiredStringFlag(flags, 'repo')
    const visibility = getOptionalStringFlag(flags, 'external-worktree-visibility')
    const browserProfile = getOptionalStringFlag(flags, 'browser-profile')
    if (visibility === undefined && browserProfile === undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass --external-worktree-visibility or --browser-profile.'
      )
    }
    if (
      visibility !== undefined &&
      visibility !== 'show' &&
      visibility !== 'hide' &&
      visibility !== 'inherit'
    ) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--external-worktree-visibility must be show, hide, or inherit.'
      )
    }
    const browserProfileId =
      browserProfile === undefined
        ? undefined
        : await resolveBrowserProfileFlag(client, browserProfile)
    const result = await client.call<{ repo: Record<string, unknown> }>('repo.update', {
      repo,
      updates: {
        ...(visibility === undefined
          ? {}
          : { externalWorktreeVisibility: visibility === 'inherit' ? null : visibility }),
        ...(browserProfileId === undefined ? {} : { browserProfileId })
      }
    })
    // A host from before per-repo browser profiles drops the field and still answers with its row.
    if (
      browserProfileId !== undefined &&
      (result.result.repo.browserProfileId ?? null) !== browserProfileId
    ) {
      throw new RuntimeClientError(
        'incompatible_runtime',
        visibility === undefined
          ? 'This Orca host does not support per-repo browser profiles. Update Orca on that host.'
          : 'This Orca host does not support per-repo browser profiles, so only the worktree visibility was saved. Update Orca on that host.'
      )
    }
    printResult(result, json, formatRepoShow)
  },
  'repo hide': (context) => setRepoHidden(context, true),
  'repo unhide': (context) => setRepoHidden(context, false),
  'repo set-base-ref': async ({ flags, client, json }) => {
    const result = await client.call<{ repo: Record<string, unknown> }>('repo.setBaseRef', {
      repo: getRequiredStringFlag(flags, 'repo'),
      ref: getRequiredStringFlag(flags, 'ref')
    })
    printResult(result, json, formatRepoShow)
  },
  'repo search-refs': async ({ flags, client, json }) => {
    const result = await client.call<RuntimeRepoSearchRefs>('repo.searchRefs', {
      repo: getRequiredStringFlag(flags, 'repo'),
      query: getRequiredStringFlag(flags, 'query'),
      limit: getOptionalPositiveIntegerFlag(flags, 'limit')
    })
    printResult(result, json, formatRepoRefs)
  }
}
