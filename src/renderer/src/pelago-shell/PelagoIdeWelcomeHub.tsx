// Cursor-style Engineering IDE Welcome Hub rendered inside the central stage when no workspace is active.
import { useMemo, useState } from 'react'
import {
  Folder,
  FolderGit2,
  FolderOpen,
  Globe,
  Loader2,
  Pin,
  Search,
  Server,
  X
} from 'lucide-react'
import { finishProjectAddWithDefaultCheckout } from '@/components/sidebar/project-admission/completion/project-added-default-checkout'
import { createNestedRepoScanId } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import { worktreeRefreshOptions } from '@/components/sidebar/project-admission/host-selection/add-repo-runtime-owner'
import {
  existingWslHostOfferFor,
  readExistingWslHosts,
  readWslHostOfferGate,
  shouldOfferWslHost,
  wslHostOfferFor
} from '@/components/sidebar/project-admission/host-selection/wsl-host-offer'
import { resolveWslMappedDrivePath } from '@/components/sidebar/project-admission/host-selection/wsl-mapped-drive-path'
import { wslHostOfferProjectRef } from '@/components/wsl-move/wsl-host-offer-move'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { useAppStore } from '@/store/index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { toast } from 'sonner'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { isGitRepoKind } from '../../../shared/repository/repo-kind'
import logo from '../../../../resources/logo.svg'
import {
  filterRecentWorkspaces,
  removeRecentWorkspaceItem,
  reopenRecentWorkspace,
  togglePinRecentWorkspaceItem,
  usePelagoRecentWorkspaces,
  type RecentWorkspaceHostKind
} from './pelago-recent-workspaces'

export async function openLocalFolderWithOneStepPicker(): Promise<void> {
  const paths = await window.api.repos.pickFolders()
  if (!paths || paths.length === 0) {
    return
  }
  const initialState = useAppStore.getState()
  if (paths.length > 1) {
    initialState.openModal('add-repo', {
      entryRequest: {
        id: Date.now(),
        kind: 'picked-local-paths',
        paths,
        hostId: LOCAL_EXECUTION_HOST_ID
      }
    })
    return
  }
  const selectedPath = paths[0]
  if (!selectedPath) {
    return
  }
  const hosts = readExistingWslHosts(initialState)
  const mightOfferWsl = hosts.length > 0 || shouldOfferWslHost(readWslHostOfferGate(initialState))
  const sharePath = mightOfferWsl ? await resolveWslMappedDrivePath(selectedPath) : null
  if (mightOfferWsl && !(sharePath && wslHostOfferProjectRef(selectedPath))) {
    const offerPath = sharePath ?? selectedPath
    const latestState = sharePath ? useAppStore.getState() : initialState
    const existingWsl = existingWslHostOfferFor(offerPath, sharePath ? readExistingWslHosts(latestState) : hosts)
    const runDistro = wslHostOfferFor(offerPath, readWslHostOfferGate(latestState))
    if (existingWsl || runDistro) {
      useAppStore.getState().openModal('add-repo', {
        entryRequest: { id: Date.now(), kind: 'picked-local-paths', paths: [selectedPath], hostId: LOCAL_EXECUTION_HOST_ID }
      })
      return
    }
  }
  const scanErrorMsg = translate('pelago.welcomeHub.scanFolderFailed', 'Unable to scan the selected folder. Please check that the path exists and is accessible.')
  let scan: Awaited<ReturnType<typeof initialState.scanNestedRepos>> = null
  try {
    scan = await initialState.scanNestedRepos(selectedPath, undefined, { scanId: createNestedRepoScanId(), runtimeEnvironmentId: null })
  } catch (err) {
    toast.error(scanErrorMsg, { description: err instanceof Error ? err.message : String(err) })
    return
  }
  if (!scan) {
    toast.error(scanErrorMsg)
    return
  }
  if (scan.selectedPathKind === 'non_git_folder' && scan.repos.length > 0) {
    useAppStore.getState().openModal('add-repo', {
      entryRequest: { id: Date.now(), kind: 'picked-local-paths', paths: [selectedPath], hostId: LOCAL_EXECUTION_HOST_ID }
    })
    return
  }
  if (scan.selectedPathKind === 'non_git_folder') {
    await useAppStore.getState().addNonGitFolder(selectedPath, { runtimeEnvironmentId: null })
    return
  }
  const repo = await useAppStore.getState().addRepoPath(selectedPath, 'git', { runtimeEnvironmentId: null })
  if (!repo) {
    return
  }
  await useAppStore.getState().fetchWorktrees(repo.id, worktreeRefreshOptions(null))
  if (isGitRepoKind(repo)) {
    await finishProjectAddWithDefaultCheckout({
      repoId: repo.id, source: 'local_folder_picker', selectedPath, closeModal: () => undefined, executionHostId: LOCAL_EXECUTION_HOST_ID
    })
    return
  }
  const worktrees = selectWorktreesByRepo(useAppStore.getState())[repo.id] ?? []
  const folderWorktree = worktrees.find((wt) => !wt.hostId || wt.hostId === LOCAL_EXECUTION_HOST_ID) ?? worktrees[0]
  if (folderWorktree) {
    await activateWorktreeFromSidebar(folderWorktree.id, LOCAL_EXECUTION_HOST_ID)
  }
}

function resolveHostBadgeText(
  hostKind: RecentWorkspaceHostKind,
  hostLabel: string,
  t: ReturnType<typeof useTranslate>
): string {
  if (hostKind === 'local') {
    return t('pelago.welcomeHub.hostLocal', 'Local')
  }
  const prefix =
    hostKind === 'wsl'
      ? t('pelago.welcomeHub.hostWsl', 'WSL')
      : hostKind === 'ssh'
        ? t('pelago.welcomeHub.hostSsh', 'SSH')
        : t('pelago.welcomeHub.hostServer', 'Server')
  return hostLabel ? `${prefix} · ${hostLabel}` : prefix
}

export function PelagoIdeWelcomeHub(): React.JSX.Element {
  const t = useTranslate()
  const [filterQuery, setFilterQuery] = useState('')
  const [openingLocalFolder, setOpeningLocalFolder] = useState(false)
  const recentWorkspaces = usePelagoRecentWorkspaces()
  const filteredWorkspaces = useMemo(
    () => filterRecentWorkspaces(recentWorkspaces, filterQuery),
    [filterQuery, recentWorkspaces]
  )

  const handleOpenLocalFolder = (): void => {
    if (openingLocalFolder) {
      return
    }
    setOpeningLocalFolder(true)
    void openLocalFolderWithOneStepPicker().finally(() => {
      setOpeningLocalFolder(false)
    })
  }

  const handleOpenClone = (): void =>
    useAppStore.getState().openModal('add-repo', {
      entryRequest: { id: Date.now(), kind: 'clone', hostId: LOCAL_EXECUTION_HOST_ID }
    })

  const handleOpenRemote = (): void =>
    useAppStore.getState().openModal('add-repo', {
      entryRequest: { id: Date.now(), kind: 'remote', hostId: LOCAL_EXECUTION_HOST_ID }
    })

  const actionCards = [
    {
      id: 'open-local',
      title: t('pelago.welcomeHub.openLocalFolder', 'Open Local Folder'),
      description: t('pelago.welcomeHub.openLocalFolderDesc', 'Pick a local Git repository or plain directory to start coding'),
      icon: openingLocalFolder ? Loader2 : FolderOpen,
      spinning: openingLocalFolder,
      onClick: handleOpenLocalFolder
    },
    {
      id: 'clone-repo',
      title: t('pelago.welcomeHub.cloneRepo', 'Clone Repository'),
      description: t('pelago.welcomeHub.cloneRepoDesc', 'Clone a remote Git repository into a workspace'),
      icon: Globe,
      spinning: false,
      onClick: handleOpenClone
    },
    {
      id: 'connect-remote',
      title: t('pelago.welcomeHub.connectRemote', 'Connect SSH / WSL'),
      description: t('pelago.welcomeHub.connectRemoteDesc', 'Connect an SSH host, WSL 2 distro, or remote server'),
      icon: Server,
      spinning: false,
      onClick: handleOpenRemote
    }
  ]

  return (
    <section
      data-pelago-ide-welcome-hub=""
      aria-label={t('pelago.welcomeHub.ariaLabel', 'Engineering IDE Welcome Hub')}
      className="scrollbar-sleek flex min-h-0 flex-1 flex-col items-center overflow-y-auto bg-background px-6 py-10 select-none"
    >
      <div className="my-auto flex w-full max-w-3xl flex-col gap-7">
        <header className="flex items-center gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-foreground text-background shadow-xs">
            <img src={logo} alt="" aria-hidden className="size-6 dark:invert" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-foreground">
              {t('pelago.welcomeHub.title', 'Pelago IDE')}
            </h1>
            <p className="text-xs text-muted-foreground">
              {t(
                'pelago.welcomeHub.subtitle',
                'Open a local folder, clone a repository, or connect to SSH / WSL'
              )}
            </p>
          </div>
        </header>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {actionCards.map((card) => {
            const Icon = card.icon
            return (
              <button
                key={card.id}
                type="button"
                data-pelago-welcome-action={card.id}
                disabled={card.spinning}
                onClick={card.onClick}
                className="group flex cursor-pointer flex-col items-start gap-2.5 rounded-xl border border-border bg-card p-4 text-left shadow-2xs transition-colors hover:border-primary/45 hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60"
              >
                <span className="flex size-8 items-center justify-center rounded-lg border border-border/80 bg-muted/45 text-foreground transition-colors group-hover:border-primary/35 group-hover:text-primary">
                  <Icon
                    className={cn('size-4', card.spinning && 'animate-spin')}
                    aria-hidden
                  />
                </span>
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-medium text-foreground">{card.title}</div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {card.description}
                  </p>
                </div>
              </button>
            )
          })}
        </div>

        <div
          data-pelago-welcome-recent=""
          className="flex flex-col gap-3 rounded-xl border border-border bg-card/70 p-4 shadow-2xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold tracking-wide text-foreground">
                {t('pelago.welcomeHub.recentTitle', 'Recent Workspaces')}
              </h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-3xs font-medium text-muted-foreground tabular-nums">
                {recentWorkspaces.length}
              </span>
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <input
                type="text"
                value={filterQuery}
                onChange={(event) => setFilterQuery(event.target.value)}
                placeholder={t('pelago.welcomeHub.filterPlaceholder', 'Filter by name, path, or host…')}
                aria-label={t('pelago.welcomeHub.filterAria', 'Filter recent workspaces')}
                className="h-7 w-full rounded-md border border-border bg-background pr-7 pl-8 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              {filterQuery ? (
                <button
                  type="button"
                  aria-label={t('pelago.welcomeHub.clearFilter', 'Clear filter')}
                  onClick={() => setFilterQuery('')}
                  className="absolute top-1/2 right-1.5 inline-flex size-4 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3" aria-hidden />
                </button>
              ) : null}
            </div>
          </div>

          {filteredWorkspaces.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/80 py-8 text-center">
              <p className="text-xs font-medium text-muted-foreground">
                {recentWorkspaces.length === 0
                  ? t('pelago.welcomeHub.emptyRecent', 'No recent workspaces yet')
                  : t('pelago.welcomeHub.noFilterMatches', 'No matching recent workspaces')}
              </p>
              <p className="text-3xs text-muted-foreground/80">
                {recentWorkspaces.length === 0
                  ? t(
                      'pelago.welcomeHub.emptyRecentHint',
                      'Use the actions above to open a folder, clone a repo, or connect remotely'
                    )
                  : t('pelago.welcomeHub.noFilterMatchesHint', 'Try a different keyword or clear the filter')}
              </p>
            </div>
          ) : (
            <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto pr-0.5 scrollbar-sleek">
              {filteredWorkspaces.map((item) => {
                const hostBadge = resolveHostBadgeText(item.hostKind, item.hostLabel, t)
                const kindBadge =
                  item.kind === 'git'
                    ? t('pelago.welcomeHub.kindGit', 'Git')
                    : t('pelago.welcomeHub.kindFolder', 'Folder')
                return (
                  <li
                    key={item.key}
                    data-pelago-recent-item={item.id}
                    className="group flex items-center gap-2 rounded-lg border border-transparent px-2.5 py-2 transition-colors hover:border-border/80 hover:bg-accent/55"
                  >
                    <button
                      type="button"
                      onClick={() => reopenRecentWorkspace(item)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left focus-visible:outline-none"
                    >
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border/70 bg-background text-muted-foreground group-hover:text-foreground">
                        {item.kind === 'git' ? (
                          <FolderGit2 className="size-3.5" aria-hidden />
                        ) : (
                          <Folder className="size-3.5" aria-hidden />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {item.name}
                          </span>
                          {item.branch ? (
                            <span className="max-w-28 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
                              {item.branch}
                            </span>
                          ) : null}
                        </div>
                        <div className="truncate text-3xs text-muted-foreground" title={item.path}>
                          {item.path}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={cn(
                          'rounded border px-1.5 py-0.5 text-3xs font-medium',
                          item.hostKind === 'local'
                            ? 'border-border/80 bg-muted/60 text-muted-foreground'
                            : 'border-primary/30 bg-primary/10 text-primary'
                        )}
                      >
                        {hostBadge}
                      </span>
                      <span className="rounded border border-border/70 bg-background px-1.5 py-0.5 text-3xs text-muted-foreground">
                        {kindBadge}
                      </span>
                      <button
                        type="button"
                        aria-pressed={item.pinned}
                        aria-label={item.pinned ? t('pelago.welcomeHub.unpinRecent', 'Unpin workspace') : t('pelago.welcomeHub.pinRecent', 'Pin workspace')}
                        title={item.pinned ? t('pelago.welcomeHub.unpinRecent', 'Unpin workspace') : t('pelago.welcomeHub.pinRecent', 'Pin workspace')}
                        onClick={() => togglePinRecentWorkspaceItem(item)}
                        className={cn(
                          'inline-flex size-6 cursor-pointer items-center justify-center rounded transition-opacity hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          item.pinned ? 'text-primary opacity-100' : 'text-muted-foreground opacity-0 group-hover:opacity-100'
                        )}
                      >
                        <Pin className="size-3.5" aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={t('pelago.welcomeHub.removeRecent', 'Remove from history')}
                        title={t('pelago.welcomeHub.removeRecent', 'Remove from history')}
                        onClick={() => removeRecentWorkspaceItem(item)}
                        className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
