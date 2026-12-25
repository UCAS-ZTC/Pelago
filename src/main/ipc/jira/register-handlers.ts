import { taskProviderFailure } from '../../../shared/work-items/task-provider-failure'
import { JiraIssueListFiltersParam } from '../../../shared/rpc-contract/jira/jira-quick-filter-params'
import { JiraFavouriteFilterParams } from '../../../shared/rpc-contract/jira/jira-favourite-filter-params'
import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import type { JiraMediaFormat } from '../../../shared/jira/jira-attachment-image'
import { connect, disconnect, getStatus, selectSite, testConnection } from '../../jira/client'
import { listFavouriteFilters } from '../../jira/favourite-filters'
import { _resetPreflightCache } from '../../preflight/agent-detection'
import { JiraCancellableRequests } from './cancellable-requests'
import { registerJiraUserSearchHandlers } from './user-search'
import { registerJiraProjectMetadataHandlers } from './project-metadata'
import {
  clampJiraIssueLimit,
  normalizeJiraIssueUpdate,
  normalizeJiraSiteId,
  normalizeJiraSiteSelection
} from './ipc-params'
import { addIssueComment, createIssue, updateIssue } from '../../jira/jira-issue-mutations'
import { getIssue, getIssueSummary } from '../../jira/jira-issue-read'
import { getIssueComments } from '../../jira/jira-issue-comments'
import { getProjectStatusOrder, listTransitions } from '../../jira/jira-transition-queries'
import { listIssues, searchIssues } from '../../jira/jira-issue-search'
import type {
  JiraConnectArgs,
  JiraCreateIssueArgs,
  JiraIssueFilter,
  JiraIssueListFilters,
  JiraIssueUpdate,
  JiraSiteSelection
} from '../../../shared/jira/jira-types'

const VALID_FILTERS = new Set<JiraIssueFilter>(['assigned', 'reported', 'all', 'done'])
const issueSummaryRequests = new JiraCancellableRequests()
const searchRequests = new JiraCancellableRequests()

export function registerJiraHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('jira:connect', 'main-only', async (_event, args: JiraConnectArgs) => {
    if (
      typeof args?.siteUrl !== 'string' ||
      typeof args?.email !== 'string' ||
      typeof args?.apiToken !== 'string'
    ) {
      return taskProviderFailure(
        'jira.credentialsRequired',
        'Site URL, email, and API token are required.'
      )
    }
    const result = await connect({
      siteUrl: args.siteUrl,
      email: args.email,
      apiToken: args.apiToken,
      authType: args.authType === 'server' ? 'server' : 'cloud'
    })
    if (result.ok) {
      _resetPreflightCache()
    }
    return result
  })

  trustedIpc.handle('jira:disconnect', 'main-only', async (_event, args?: { siteId?: string }) => {
    await disconnect(normalizeJiraSiteId(args?.siteId))
    _resetPreflightCache()
  })

  trustedIpc.handle(
    'jira:selectSite',
    'main-only',
    async (_event, args: { siteId: JiraSiteSelection }) => {
      const siteId = normalizeJiraSiteSelection(args?.siteId)
      if (!siteId) {
        return getStatus()
      }
      return selectSite(siteId)
    }
  )

  trustedIpc.handle('jira:status', 'main-only', () => getStatus())

  trustedIpc.handle('jira:readStatus', 'main-only', () => getStatus())

  trustedIpc.handle(
    'jira:testConnection',
    'main-only',
    async (_event, args?: { siteId?: string }) => {
      return testConnection(normalizeJiraSiteId(args?.siteId))
    }
  )

  trustedIpc.handle(
    'jira:searchIssues',
    'main-only',
    async (
      _event,
      args: { jql: string; limit?: number; siteId?: JiraSiteSelection; requestId?: string }
    ) => {
      if (typeof args?.jql !== 'string') {
        return []
      }
      return searchRequests.run(args.requestId, (signal) =>
        searchIssues(
          args.jql,
          clampJiraIssueLimit(args.limit),
          normalizeJiraSiteSelection(args.siteId),
          signal
        )
      )
    }
  )

  trustedIpc.handle(
    'jira:cancelSearchIssues',
    'main-only',
    (_event, args: { requestId?: string }) => {
      searchRequests.cancel(args?.requestId)
    }
  )

  trustedIpc.handle(
    'jira:listIssues',
    'main-only',
    async (
      _event,
      args?: {
        filter?: JiraIssueFilter
        limit?: number
        siteId?: JiraSiteSelection
        filters?: JiraIssueListFilters
      }
    ) => {
      const filter = VALID_FILTERS.has(args?.filter as JiraIssueFilter)
        ? (args!.filter as JiraIssueFilter)
        : undefined
      return listIssues(
        filter,
        clampJiraIssueLimit(args?.limit),
        normalizeJiraSiteSelection(args?.siteId),
        false,
        args?.filters ? JiraIssueListFiltersParam.parse(args.filters) : undefined
      )
    }
  )

  trustedIpc.handle(
    'jira:getIssue',
    'main-only',
    async (_event, args: { key: string; siteId?: string; mediaFormat?: JiraMediaFormat }) => {
      if (typeof args?.key !== 'string' || !args.key.trim()) {
        return null
      }
      return getIssue(
        args.key.trim(),
        normalizeJiraSiteId(args.siteId),
        false,
        args.mediaFormat === 'reference' ? 'reference' : undefined
      )
    }
  )

  trustedIpc.handle(
    'jira:lookupIssueSummary',
    'main-only',
    async (_event, args: { key: string; siteId: string; requestId?: string }) => {
      if (
        typeof args?.key !== 'string' ||
        !args.key.trim() ||
        typeof args?.siteId !== 'string' ||
        !args.siteId.trim()
      ) {
        return null
      }
      return issueSummaryRequests.run(args.requestId, (signal) =>
        getIssueSummary(args.key.trim(), args.siteId.trim(), signal)
      )
    }
  )

  trustedIpc.handle(
    'jira:cancelIssueSummary',
    'main-only',
    (_event, args: { requestId?: string }) => {
      issueSummaryRequests.cancel(args?.requestId)
    }
  )

  trustedIpc.handle('jira:createIssue', 'main-only', async (_event, args: JiraCreateIssueArgs) => {
    if (typeof args?.projectId !== 'string' || !args.projectId.trim()) {
      return taskProviderFailure('jira.projectRequired', 'Project is required.')
    }
    if (typeof args?.issueTypeId !== 'string' || !args.issueTypeId.trim()) {
      return taskProviderFailure('jira.issueTypeRequired', 'Issue type is required.')
    }
    if (typeof args?.title !== 'string' || !args.title.trim()) {
      return taskProviderFailure('jira.titleRequired', 'Title is required.')
    }
    return createIssue({
      siteId: normalizeJiraSiteId(args.siteId),
      projectId: args.projectId.trim(),
      issueTypeId: args.issueTypeId.trim(),
      title: args.title.trim(),
      description: args.description?.trim() || undefined,
      customFields:
        args.customFields && typeof args.customFields === 'object' ? args.customFields : undefined,
      userFieldKeys: Array.isArray(args.userFieldKeys)
        ? args.userFieldKeys.filter((key): key is string => typeof key === 'string')
        : undefined
    })
  })

  trustedIpc.handle(
    'jira:updateIssue',
    'main-only',
    async (_event, args: { key: string; updates: JiraIssueUpdate; siteId?: string }) => {
      if (typeof args?.key !== 'string' || !args.key.trim()) {
        return taskProviderFailure('jira.issueKeyRequired', 'Issue key is required.')
      }
      const updates = normalizeJiraIssueUpdate(args.updates)
      if (!updates) {
        return taskProviderFailure('jira.updatesRequired', 'Updates object is required.')
      }
      return updateIssue(args.key.trim(), updates, normalizeJiraSiteId(args.siteId))
    }
  )

  trustedIpc.handle(
    'jira:addIssueComment',
    'main-only',
    async (_event, args: { key: string; body: string; siteId?: string }) => {
      if (typeof args?.key !== 'string' || !args.key.trim()) {
        return taskProviderFailure('jira.issueKeyRequired', 'Issue key is required.')
      }
      if (typeof args?.body !== 'string' || !args.body.trim()) {
        return taskProviderFailure('jira.commentBodyRequired', 'Comment body is required.')
      }
      return addIssueComment(args.key.trim(), args.body.trim(), normalizeJiraSiteId(args.siteId))
    }
  )

  trustedIpc.handle(
    'jira:issueComments',
    'main-only',
    async (_event, args: { key: string; siteId?: string; mediaFormat?: JiraMediaFormat }) => {
      if (typeof args?.key !== 'string' || !args.key.trim()) {
        return []
      }
      return getIssueComments(
        args.key.trim(),
        normalizeJiraSiteId(args.siteId),
        false,
        args.mediaFormat === 'reference' ? 'reference' : undefined
      )
    }
  )

  registerJiraProjectMetadataHandlers(normalizeJiraSiteId, ipc)

  trustedIpc.handle('jira:listFavouriteFilters', 'main-only', async (_event, args: unknown) => {
    return listFavouriteFilters(JiraFavouriteFilterParams.parse(args).siteId)
  })

  registerJiraUserSearchHandlers(ipc)

  trustedIpc.handle(
    'jira:listTransitions',
    'main-only',
    async (_event, args: { key: string; siteId?: string; strict?: boolean }) => {
      if (typeof args?.key !== 'string' || !args.key.trim()) {
        return []
      }
      return listTransitions(
        args.key.trim(),
        normalizeJiraSiteId(args.siteId),
        args.strict === true
      )
    }
  )

  trustedIpc.handle(
    'jira:getProjectStatusOrder',
    'main-only',
    async (_event, args: { projectKey: string; siteId?: string }) => {
      if (typeof args?.projectKey !== 'string' || !args.projectKey.trim()) {
        return { statusIdsByColumn: [] }
      }
      return getProjectStatusOrder(args.projectKey.trim(), normalizeJiraSiteId(args.siteId))
    }
  )
}
