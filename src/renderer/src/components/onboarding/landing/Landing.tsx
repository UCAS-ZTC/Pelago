import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ExternalLink,
  FolderPlus,
  FolderTree,
  GitBranchPlus,
  Github,
  Home,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { setPelagoProjectsTreeOpen } from '@/pelago-shell/pelago-shell-preferences'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '../../../store/index'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import { isGitRepoKind } from '../../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../../shared/repository/repo-types'

const EMPTY_PROJECT_GROUPS: readonly ProjectGroup[] = []
import {
  dismissPreflightIssue,
  githubProjectKeys,
  isPreflightIssueDismissed
} from './landing-preflight-dismissal'
import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'
import { useTranslate } from '@/i18n/use-translate'
import type { PreflightIssue } from './landing-preflight-issues'
import { useLandingPreflightRuntime } from './landing-preflight-runtime'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { LandingBrand, LandingShortcutList, type LandingShortcutItem } from './landing-layout'
import { LandingRecentWorkspaces } from './LandingRecentWorkspaces'

const PELAGO_GITHUB_URL = 'https://github.com/UCAS-ZTC/Pelago'

function PelagoGitHubFooterLink(): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      onClick={(event) => openAppHttpLink(PELAGO_GITHUB_URL, { event })}
      className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-border bg-card/80 px-4 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground"
    >
      <Github className="size-3.5" />
      {t('ztc.landing.githubLink', 'Pelago on GitHub')}
      <ExternalLink className="size-3 opacity-70" />
    </button>
  )
}

function dismissedPreflightIssueIds(issues: PreflightIssue[], repos: readonly Repo[]): Set<string> {
  return new Set(
    issues
      .filter((issue) => issue.dismissible && isPreflightIssueDismissed(issue.id, repos))
      .map((issue) => issue.id)
  )
}

function PreflightBanner({
  issues,
  repos
}: {
  issues: PreflightIssue[]
  repos: readonly Repo[]
}): React.JSX.Element | null {
  const t = useTranslate()
  // Recheck dismissals when the GitHub project set changes so expired nudges can reappear.
  const githubKey = githubProjectKeys(repos).join('|')
  const [dismissed, setDismissed] = useState<Set<string>>(() =>
    dismissedPreflightIssueIds(issues, repos)
  )

  // Reseed only when GitHub projects change; issues identity is stable and would reset transient dismissals each render.
  const reseedDismissed = useEffectEvent(() =>
    setDismissed(dismissedPreflightIssueIds(issues, repos))
  )
  useEffect(() => {
    reseedDismissed()
  }, [githubKey])

  const visibleIssues = issues.filter((issue) => !dismissed.has(issue.id))
  if (visibleIssues.length === 0) {
    return null
  }

  const dismiss = (issue: PreflightIssue): void => {
    dismissPreflightIssue(issue.id, repos)
    setDismissed((prev) => new Set(prev).add(issue.id))
  }

  return (
    // Keep setup nudges narrow and muted; the styleguide reserves warning/error framing for actual problems.
    <div className="w-full max-w-sm space-y-1.5 rounded-lg border border-border bg-muted/40 p-3">
      {visibleIssues.map((issue) => (
        <div
          key={issue.id}
          className="flex items-start gap-3 rounded-md px-1 py-1.5 first:pt-0 last:pb-0"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-annotation-highlight/70" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-[13px] font-medium leading-snug text-foreground">{issue.title}</p>
            <p className="text-xs leading-snug text-muted-foreground">{issue.description}</p>
            <button
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline cursor-pointer"
              onClick={(event) => openAppHttpLink(issue.fixUrl, { event })}
            >
              {issue.fixLabel}
              <ExternalLink className="size-3" />
            </button>
          </div>
          {issue.dismissible && (
            <button
              className="-mr-1 -mt-0.5 shrink-0 rounded p-1 text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              onClick={() => dismiss(issue)}
              aria-label={t('auto.components.Landing.preflightDismiss', 'Dismiss')}
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

export default function Landing(): React.JSX.Element {
  const t = useTranslate()
  const repos = useAppStore((s) => s.repos)
  const projectGroups = useAppStore((s) => s.projectGroups ?? EMPTY_PROJECT_GROUPS)
  const openModal = useAppStore((s) => s.openModal)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen)
  const topbarMounted = usePelagoTopBarMounted()

  const handleOpenProjectsTree = (): void => {
    setSidebarOpen(true)
    setPelagoProjectsTreeOpen(true)
  }

  const createActionLabel =
    repos.length > 0 && repos.every((repo) => isGitRepoKind(repo))
      ? t('auto.components.NewWorkspaceComposerModal.createWorktree', 'Create worktree')
      : t('auto.components.NewWorkspaceComposerModal.createWorkspace', 'Create workspace')
  const moveUpLabel = t('auto.components.Landing.moveUpWorkspace', 'Move up workspace')
  const moveDownLabel = t('auto.components.Landing.moveDownWorkspace', 'Move down workspace')
  const hasProjects =
    repos.length > 0 || projectGroups.some((group) => Boolean(group.parentPath?.trim()))

  // Probe the active execution host, including remote runtimes.
  const { preflightIssues } = useLandingPreflightRuntime()

  const createWorktreeShortcut = useShortcutKeyDetails('workspace.create')
  const previousWorktreeShortcut = useShortcutKeyDetails('worktree.navigateUp')
  const nextWorktreeShortcut = useShortcutKeyDetails('worktree.navigateDown')
  const shortcuts = useMemo<LandingShortcutItem[]>(() => {
    return [
      ...(hasProjects
        ? [{ id: 'create', shortcut: createWorktreeShortcut, action: createActionLabel }]
        : []),
      { id: 'up', shortcut: previousWorktreeShortcut, action: moveUpLabel },
      { id: 'down', shortcut: nextWorktreeShortcut, action: moveDownLabel }
    ]
  }, [
    hasProjects,
    createActionLabel,
    moveUpLabel,
    moveDownLabel,
    createWorktreeShortcut,
    nextWorktreeShortcut,
    previousWorktreeShortcut
  ])

  const createWorkspaceRequiresProjectTooltip = t(
    'pelago.landing.createWorkspaceRequiresProjectTooltip',
    'Add a project first before creating a workspace.'
  )

  return (
    <div className="scrollbar-sleek absolute inset-0 flex flex-col items-center justify-between overflow-y-auto bg-background px-6 py-8">
      <div className="my-auto w-full max-w-2xl">
        <div className="flex flex-col items-center gap-4 py-4">
          <LandingBrand />

          {preflightIssues.length > 0 && <PreflightBanner issues={preflightIssues} repos={repos} />}

          <p className="text-sm text-muted-foreground text-center">
            {hasProjects
              ? t(
                  'auto.components.Landing.9c00bd4adf',
                  'Select a workspace from the sidebar to begin.'
                )
              : t('auto.components.Landing.cd21242762', 'Add a project to get started.')}
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {hasProjects ? (
              <>
                {topbarMounted ? (
                  <Button size="sm" onClick={handleOpenProjectsTree}>
                    <FolderTree className="size-3.5" />
                    {t('pelago.landing.openProjectsTree', 'Browse projects')}
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => setActiveView('ztc-dashboard')}>
                    <Home className="size-3.5" />
                    {t('ztc.landing.openCommandCenter', 'Open Briefing')}
                  </Button>
                )}

                <Button size="sm" variant="outline" onClick={() => openModal('add-repo')}>
                  <FolderPlus className="size-3.5" />
                  {t('auto.components.Landing.f9eaa9e12d', 'Add project')}
                </Button>

                <Button
                  size="sm"
                  variant={topbarMounted ? 'secondary' : 'outline'}
                  onClick={() => openModal('new-workspace-composer', { telemetrySource: 'unknown' })}
                >
                  <GitBranchPlus className="size-3.5" />
                  {createActionLabel}
                </Button>

                {topbarMounted ? (
                  <Button size="sm" variant="ghost" onClick={() => setActiveView('ztc-dashboard')}>
                    <Home className="size-3.5" />
                    {t('ztc.landing.openCommandCenter', 'Open Briefing')}
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <Button size="sm" variant="default" onClick={() => openModal('add-repo')}>
                  <FolderPlus className="size-3.5" />
                  {t('auto.components.Landing.f9eaa9e12d', 'Add project')}
                </Button>

                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        className="inline-flex cursor-not-allowed"
                        title={createWorkspaceRequiresProjectTooltip}
                      >
                        <Button size="sm" variant="outline" disabled>
                          <GitBranchPlus className="size-3.5" />
                          {createActionLabel}
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={4}>
                      {createWorkspaceRequiresProjectTooltip}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>

                <Button size="sm" variant="outline" onClick={() => setActiveView('ztc-dashboard')}>
                  <Home className="size-3.5" />
                  {t('ztc.landing.openCommandCenter', 'Open Briefing')}
                </Button>
              </>
            )}
          </div>

          <LandingRecentWorkspaces repos={repos} />

          <LandingShortcutList shortcuts={shortcuts} />
        </div>
      </div>

      <div className="flex shrink-0 justify-center pt-4">
        <PelagoGitHubFooterLink />
      </div>
    </div>
  )
}
