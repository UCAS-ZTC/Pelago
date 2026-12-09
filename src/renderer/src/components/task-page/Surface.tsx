import { Suspense, useEffect, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import type { TaskPageComposerActionsModel } from './use-task-page-composer-actions'
import { TaskPageFrame } from './Frame'

const DIALOG_CLOSE_UNMOUNT_DELAY_MS = 250

const TaskPageGitHubIssueDialog = lazy(() =>
  import('./github/issue-creation/IssueDialog').then((module) => ({
    default: module.TaskPageGitHubIssueDialog
  }))
)
const TaskPageLinearProjectDialog = lazy(() =>
  import('./linear/creation/ProjectDialog').then((module) => ({
    default: module.TaskPageLinearProjectDialog
  }))
)
const TaskPageLinearIssueDialog = lazy(() =>
  import('./linear/creation/IssueDialog').then((module) => ({
    default: module.TaskPageLinearIssueDialog
  }))
)
const TaskPageJiraIssueDialog = lazy(() =>
  import('./jira/creation/IssueDialog').then((module) => ({
    default: module.TaskPageJiraIssueDialog
  }))
)
const TaskPageGitLabDialog = lazy(() =>
  import('./gitlab/Dialog').then((module) => ({ default: module.TaskPageGitLabDialog }))
)
const TaskPageLinearConnectDialog = lazy(() =>
  import('./linear/ConnectDialog').then((module) => ({
    default: module.TaskPageLinearConnectDialog
  }))
)
const TaskPageJiraConnectDialog = lazy(() =>
  import('./jira/ConnectDialog').then((module) => ({ default: module.TaskPageJiraConnectDialog }))
)

// Mounts lazily on first open and waits past Radix's 200ms exit transition before unmounting.
function useDeferredDialogMount(open: boolean): boolean {
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) {
      setMounted(true)
      return
    }
    const timer = setTimeout(() => setMounted(false), DIALOG_CLOSE_UNMOUNT_DELAY_MS)
    return () => clearTimeout(timer)
  }, [open])
  return open || mounted
}

// Stays lazy until first open, then latches to preserve local user-picker display labels across draft reopens.
function useLatchedDialogMount(open: boolean): boolean {
  const [hasOpened, setHasOpened] = useState(open)
  useEffect(() => {
    if (open) {
      setHasOpened(true)
    }
  }, [open])
  return open || hasOpened
}

export function TaskPageSurface({
  model
}: {
  model: TaskPageComposerActionsModel
}): React.JSX.Element {
  const mountGitHubIssueDialog = useDeferredDialogMount(model.newIssueOpen)
  const mountLinearProjectDialog = useDeferredDialogMount(model.newLinearProjectOpen)
  const mountLinearIssueDialog = useDeferredDialogMount(model.newLinearIssueOpen)
  const mountJiraIssueDialog = useLatchedDialogMount(model.newJiraIssueOpen)
  const mountGitLabDialog = useDeferredDialogMount(model.gitlabDialogItem !== null)
  const mountLinearConnectDialog = useDeferredDialogMount(model.linearConnectOpen)
  const mountJiraConnectDialog = useDeferredDialogMount(model.jiraConnectOpen)

  return (
    <div
      data-task-page=""
      className="relative flex h-full min-h-0 flex-1 overflow-hidden bg-background text-foreground"
    >
      <TaskPageFrame model={model} />

      <Suspense fallback={null}>
        {mountGitHubIssueDialog ? <TaskPageGitHubIssueDialog model={model} /> : null}
      </Suspense>
      <Suspense fallback={null}>
        {mountLinearProjectDialog ? <TaskPageLinearProjectDialog model={model} /> : null}
      </Suspense>
      <Suspense fallback={null}>
        {mountLinearIssueDialog ? <TaskPageLinearIssueDialog model={model} /> : null}
      </Suspense>
      <Suspense fallback={null}>
        {mountJiraIssueDialog ? <TaskPageJiraIssueDialog model={model} /> : null}
      </Suspense>
      <Suspense fallback={null}>
        {mountGitLabDialog ? <TaskPageGitLabDialog model={model} /> : null}
      </Suspense>
      <Suspense fallback={null}>
        {mountLinearConnectDialog ? <TaskPageLinearConnectDialog model={model} /> : null}
      </Suspense>
      <Suspense fallback={null}>
        {mountJiraConnectDialog ? <TaskPageJiraConnectDialog model={model} /> : null}
      </Suspense>
    </div>
  )
}
