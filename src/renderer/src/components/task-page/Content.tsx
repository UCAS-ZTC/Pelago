import { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'
import '../github-item-dialog/load-item-details/work-item-details-cache'
import { useTranslate } from '@/i18n/use-translate'

// Split heavy per-provider lists and detail workspaces so opening one tracker never parses the other three.
const PullRequestPage = lazy(() => import('@/components/pull-request-page/page/surface'))
const GitHubItemDialog = lazy(
  () => import('@/components/github-item-dialog/open-dialog/github-item-dialog')
)
const ProjectViewWrapper = lazy(() => import('@/components/github-project/ProjectViewWrapper'))
const TaskPageGitHubList = lazy(() =>
  import('./github/listing/List').then((module) => ({ default: module.TaskPageGitHubList }))
)
const TaskPageGitLabTodoList = lazy(() =>
  import('./gitlab/TodoList').then((module) => ({ default: module.TaskPageGitLabTodoList }))
)
const TaskPageGitLabItemList = lazy(() =>
  import('./gitlab/ItemList').then((module) => ({ default: module.TaskPageGitLabItemList }))
)
const TaskPageJiraContent = lazy(() =>
  import('./jira/Content').then((module) => ({ default: module.TaskPageJiraContent }))
)
const TaskPageLinearContent = lazy(() =>
  import('./linear/Content').then((module) => ({ default: module.TaskPageLinearContent }))
)

export function TaskPageContent({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element | null {
  const t = useTranslate()
  const {
    repoSelection,
    taskSource,
    githubMode,
    gitlabView,
    dialogInitialTab,
    dialogWorkItem,
    dialogRepoPath,
    dialogSourceContext,
    accountBackedTaskSourceHostId,
    setDialogWorkItem,
    handleDialogReviewRequestsChange,
    closeTaskDetailPage,
    handleUseWorkItem
  } = model
  const body =
    taskSource === 'github' && dialogWorkItem ? (
      dialogWorkItem.type === 'pr' ? (
        <PullRequestPage
          workItem={dialogWorkItem}
          initialTab={dialogInitialTab}
          repoPath={dialogRepoPath}
          repoId={dialogWorkItem.repoId}
          sourceContext={dialogSourceContext}
          backLabel={t('auto.components.TaskPage.backToPullRequests', 'Pull requests')}
          onUse={(item) => {
            setDialogWorkItem(null)
            handleUseWorkItem(item)
          }}
          onReviewRequestsChange={handleDialogReviewRequestsChange}
          onClose={closeTaskDetailPage}
        />
      ) : (
        <GitHubItemDialog
          workItem={dialogWorkItem}
          initialTab={dialogInitialTab}
          repoPath={dialogRepoPath}
          repoId={dialogWorkItem.repoId}
          sourceContext={dialogSourceContext}
          backLabel={t('auto.components.TaskPage.backToGitHubList', 'GitHub list')}
          onUse={(item) => {
            setDialogWorkItem(null)
            handleUseWorkItem(item)
          }}
          onReviewRequestsChange={handleDialogReviewRequestsChange}
          onClose={closeTaskDetailPage}
        />
      )
    ) : taskSource === 'github' && githubMode === 'project' ? (
      <div className="mt-3 flex min-h-0 min-w-0 max-h-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs">
        <ProjectViewWrapper
          selectedRepoIds={repoSelection}
          sourceHostId={accountBackedTaskSourceHostId}
        />
      </div>
    ) : taskSource === 'github' ? (
      // Join the table shell to the filter chrome without a doubled seam.
      <TaskPageGitHubList model={model} />
    ) : taskSource === 'gitlab' && gitlabView === 'todos' ? (
      <TaskPageGitLabTodoList model={model} />
    ) : taskSource === 'gitlab' ? (
      <TaskPageGitLabItemList model={model} />
    ) : taskSource === 'jira' ? (
      <TaskPageJiraContent model={model} />
    ) : (
      <TaskPageLinearContent model={model} />
    )

  return <Suspense fallback={null}>{body}</Suspense>
}
