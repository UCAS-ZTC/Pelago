import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  listCreateFields,
  listIssueTypes,
  listPriorities
} from '../../jira/jira-issue-create-metadata'
import { listProjects } from '../../jira/jira-project-queries'
import type { JiraSiteSelection } from '../../../shared/jira/jira-types'

export function registerJiraProjectMetadataHandlers(
  normalizeSiteId: (value: unknown) => string | undefined,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('jira:listProjects', 'main-only', async (_event, args?: { siteId?: JiraSiteSelection }) => {
    return listProjects(normalizeSiteId(args?.siteId))
  })

  trustedIpc.handle(
    'jira:listIssueTypes',
    'main-only',
    async (_event, args: { projectIdOrKey: string; siteId?: string }) => {
      if (typeof args?.projectIdOrKey !== 'string' || !args.projectIdOrKey.trim()) {
        return []
      }
      return listIssueTypes(args.projectIdOrKey.trim(), normalizeSiteId(args.siteId))
    }
  )

  trustedIpc.handle(
    'jira:listCreateFields',
    'main-only',
    async (_event, args: { projectIdOrKey: string; issueTypeId: string; siteId?: string }) => {
      if (typeof args?.projectIdOrKey !== 'string' || !args.projectIdOrKey.trim()) {
        return []
      }
      if (typeof args?.issueTypeId !== 'string' || !args.issueTypeId.trim()) {
        return []
      }
      return listCreateFields(
        args.projectIdOrKey.trim(),
        args.issueTypeId.trim(),
        normalizeSiteId(args.siteId)
      )
    }
  )

  trustedIpc.handle('jira:listPriorities', 'main-only', async (_event, args?: { siteId?: string }) => {
    return listPriorities(normalizeSiteId(args?.siteId))
  })
}
