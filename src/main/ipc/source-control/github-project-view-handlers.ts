import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import { runAsDefaultWslCliUserAct } from '../../git/command-runner/hosted-cli/default-wsl-cli-fallback'
import type {
  AddIssueCommentBySlugArgs,
  ClearProjectItemFieldArgs,
  DeleteIssueCommentBySlugArgs,
  GetProjectViewTableArgs,
  ListAccessibleProjectsArgs,
  ListAssignableUsersBySlugArgs,
  ListIssueTypesBySlugArgs,
  ListLabelsBySlugArgs,
  ListProjectViewsArgs,
  ProjectWorkItemDetailsBySlugArgs,
  ResolveProjectRefArgs,
  UpdateIssueBySlugArgs,
  UpdateIssueCommentBySlugArgs,
  UpdateIssueTypeBySlugArgs,
  UpdateProjectItemFieldArgs,
  UpdatePullRequestBySlugArgs,
  WakeWslDistroArg
} from '../../../shared/github/projects/project-request-types'
import {
  addIssueCommentBySlug,
  deleteIssueCommentBySlug,
  updateIssueCommentBySlug
} from '../../github/project-view/issue-comment-mutations'
import {
  clearProjectItemFieldValue,
  updateProjectItemFieldValue
} from '../../github/project-view/project-field-mutations'
import { getProjectViewTable } from '../../github/project-view/project-view-table'
import { getWorkItemDetailsBySlug } from '../../github/project-view/work-item-details'
import { listAccessibleProjects } from '../../github/project-view/project-view-discovery'
import {
  listAssignableUsersBySlug,
  listIssueTypesBySlug,
  listLabelsBySlug
} from '../../github/project-view/repository-field-options'
import { listProjectViews } from '../../github/project-view/project-view-listing'
import { resolveProjectRef } from '../../github/project-view/project-view-reference'
import { updateIssueBySlug } from '../../github/project-view/mutations'
import { updateIssueTypeBySlug } from '../../github/project-view/issue-type-mutation'
import { updatePullRequestBySlug } from '../../github/project-view/pull-request-mutation'

// Only a click (the renderer sets wakeWslDistro) may start the stopped distro gh lives in (E9); the
// same reads also run from mount effects on a restored page, which must stay gated.
function wakeOnClick<T>(args: WakeWslDistroArg | undefined, act: () => Promise<T>): Promise<T> {
  return args?.wakeWslDistro === true ? runAsDefaultWslCliUserAct(act) : act()
}

export function registerGitHubProjectViewHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle(
    'gh:listAccessibleProjects',
    'main-only',
    (_event, args?: ListAccessibleProjectsArgs) => wakeOnClick(args, () => listAccessibleProjects(args))
  )
  trustedIpc.handle('gh:resolveProjectRef', 'main-only', (_event, args: ResolveProjectRefArgs) =>
    wakeOnClick(args, () => resolveProjectRef(args))
  )
  trustedIpc.handle('gh:listProjectViews', 'main-only', (_event, args: ListProjectViewsArgs) =>
    wakeOnClick(args, () => listProjectViews(args))
  )
  trustedIpc.handle('gh:getProjectViewTable', 'main-only', (_event, args: GetProjectViewTableArgs) =>
    getProjectViewTable(args)
  )
  trustedIpc.handle(
    'gh:projectWorkItemDetailsBySlug',
    'main-only',
    (_event, args: ProjectWorkItemDetailsBySlugArgs) =>
      wakeOnClick(args, () => getWorkItemDetailsBySlug(args))
  )
  trustedIpc.handle(
    'gh:updateProjectItemField',
    'main-only',
    (_event, args: UpdateProjectItemFieldArgs) =>
      wakeOnClick(args, () => updateProjectItemFieldValue(args))
  )
  trustedIpc.handle(
    'gh:clearProjectItemField',
    'main-only',
    (_event, args: ClearProjectItemFieldArgs) =>
      wakeOnClick(args, () => clearProjectItemFieldValue(args))
  )
  trustedIpc.handle('gh:updateIssueBySlug', 'main-only', (_event, args: UpdateIssueBySlugArgs) =>
    wakeOnClick(args, () => updateIssueBySlug(args))
  )
  trustedIpc.handle(
    'gh:updatePullRequestBySlug',
    'main-only',
    (_event, args: UpdatePullRequestBySlugArgs) =>
      wakeOnClick(args, () => updatePullRequestBySlug(args))
  )
  trustedIpc.handle(
    'gh:addIssueCommentBySlug',
    'main-only',
    (_event, args: AddIssueCommentBySlugArgs) => wakeOnClick(args, () => addIssueCommentBySlug(args))
  )
  trustedIpc.handle(
    'gh:updateIssueCommentBySlug',
    'main-only',
    (_event, args: UpdateIssueCommentBySlugArgs) =>
      wakeOnClick(args, () => updateIssueCommentBySlug(args))
  )
  trustedIpc.handle(
    'gh:deleteIssueCommentBySlug',
    'main-only',
    (_event, args: DeleteIssueCommentBySlugArgs) =>
      wakeOnClick(args, () => deleteIssueCommentBySlug(args))
  )
  trustedIpc.handle('gh:listLabelsBySlug', 'main-only', (_event, args: ListLabelsBySlugArgs) =>
    listLabelsBySlug(args)
  )
  trustedIpc.handle(
    'gh:listAssignableUsersBySlug',
    'main-only',
    (_event, args: ListAssignableUsersBySlugArgs) => listAssignableUsersBySlug(args)
  )
  trustedIpc.handle(
    'gh:listIssueTypesBySlug',
    'main-only',
    (_event, args: ListIssueTypesBySlugArgs) => listIssueTypesBySlug(args)
  )
  trustedIpc.handle(
    'gh:updateIssueTypeBySlug',
    'main-only',
    (_event, args: UpdateIssueTypeBySlugArgs) => wakeOnClick(args, () => updateIssueTypeBySlug(args))
  )
}
