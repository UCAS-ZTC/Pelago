// Compact Code sidebar quick-bar (Issues & PRs / Artifacts with hover prefetch) and Simple <-> Worktree Tree mode switch.
import { Files, GitBranch, LayoutList, List } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { isGitRepoKind } from '../../../../../shared/repository/repo-kind'
import { getGitHubLandingQuery } from '../../../../../shared/work-items/task-github-search'
import { PER_REPO_FETCH_LIMIT } from '../../../../../shared/work-items/work-item-pagination'
import {
  setPelagoCodeSidebarMode,
  usePelagoCodeSidebarMode
} from '../pelago-code-sidebar-mode-store'

export function PelagoCodeSidebarControls(): React.JSX.Element {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const openTaskPage = useAppStore((s) => s.openTaskPage)
  const openArtifactsPage = useAppStore((s) => s.openArtifactsPage)
  const codeSidebarMode = usePelagoCodeSidebarMode()

  const prefetchTasks = () => {
    const s = useAppStore.getState()
    const activeRepo = s.activeRepoId
      ? s.activeWorkspaceExecutionHostId
        ? s.repos.find((r) =>
            repoMatchesHostIdentity(r, s.activeRepoId!, s.activeWorkspaceExecutionHostId!)
          )
        : s.repos.find((r) => r.id === s.activeRepoId)
      : undefined
    const targetRepo =
      (activeRepo && isGitRepoKind(activeRepo) ? activeRepo : null) ??
      s.repos.find((r) => isGitRepoKind(r))
    if (targetRepo?.path) {
      s.prefetchWorkItems(
        targetRepo.id,
        targetRepo.path,
        PER_REPO_FETCH_LIMIT,
        getGitHubLandingQuery(s.taskResumeState, s.settings?.defaultTaskViewPreset)
      )
    }
  }

  return (
    <>
      <div className="flex items-center gap-1 pt-0.5">
        <button
          type="button"
          aria-current={activeView === 'tasks' ? 'page' : undefined}
          className={cn(
            'flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left text-2xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring',
            activeView === 'tasks'
              ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
              : 'text-worktree-sidebar-foreground/65 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
          )}
          onPointerEnter={prefetchTasks}
          onFocus={prefetchTasks}
          onClick={() => openTaskPage()}
        >
          <List className="size-3 shrink-0" />
          <span className="truncate">{t('ztc.code.tabs.externalTasks', 'Issues & PRs')}</span>
        </button>
        <button
          type="button"
          aria-current={activeView === 'artifacts' ? 'page' : undefined}
          className={cn(
            'flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left text-2xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring',
            activeView === 'artifacts'
              ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
              : 'text-worktree-sidebar-foreground/65 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
          )}
          onClick={openArtifactsPage}
        >
          <Files className="size-3 shrink-0" />
          <span className="truncate">{t('ztc.code.tabs.artifacts', 'Artifacts')}</span>
        </button>
      </div>
      <div
        role="group"
        aria-label={t('ztc.code.mode.aria', 'Project sidebar layout')}
        data-pelago-code-mode-toggle=""
        className="mt-0.5 flex items-center gap-0.5 rounded-md bg-worktree-sidebar-foreground/5 p-0.5"
      >
        <button
          type="button"
          aria-pressed={codeSidebarMode === 'simple'}
          onClick={() => setPelagoCodeSidebarMode('simple')}
          className={cn(
            'flex h-5 min-w-0 flex-1 items-center justify-center gap-1 rounded border px-1.5 text-3xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring',
            codeSidebarMode === 'simple'
              ? 'border-worktree-sidebar-border bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground shadow-xs'
              : 'border-transparent text-worktree-sidebar-foreground/60 hover:text-worktree-sidebar-foreground'
          )}
        >
          <LayoutList className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{t('ztc.code.mode.simple', 'Simple')}</span>
        </button>
        <button
          type="button"
          aria-pressed={codeSidebarMode === 'pro'}
          onClick={() => setPelagoCodeSidebarMode('pro')}
          className={cn(
            'flex h-5 min-w-0 flex-1 items-center justify-center gap-1 rounded border px-1.5 text-3xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring',
            codeSidebarMode === 'pro'
              ? 'border-worktree-sidebar-border bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground shadow-xs'
              : 'border-transparent text-worktree-sidebar-foreground/60 hover:text-worktree-sidebar-foreground'
          )}
        >
          <GitBranch className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{t('ztc.code.mode.pro', 'Worktree Tree')}</span>
        </button>
      </div>
    </>
  )
}
