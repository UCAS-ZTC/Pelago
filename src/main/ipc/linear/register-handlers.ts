import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import {
  connect,
  disconnect,
  getStatus,
  selectWorkspace,
  testConnection
} from '../../linear/accounts/linear-account-client'
import { _resetPreflightCache } from '../../preflight/agent-detection'
import { normalizeWorkspaceId, normalizeWorkspaceSelection } from './ipc-args'
import { registerLinearIssueHandlers } from './issue-handlers'
import { registerLinearProjectHandlers } from './project-handlers'
import { registerLinearCustomViewHandlers } from './custom-view-handlers'
import { registerLinearTeamHandlers } from './team-handlers'

export function registerLinearHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('linear:connect', 'main-only', async (_event, args: { apiKey: string }) => {
    if (typeof args?.apiKey !== 'string' || !args.apiKey.trim()) {
      return { ok: false, error: 'Invalid API key' }
    }
    const result = await connect(args.apiKey.trim())
    if (result.ok) {
      _resetPreflightCache()
    }
    return result
  })

  trustedIpc.handle(
    'linear:disconnect',
    'main-only',
    async (_event, args?: { workspaceId?: string }) => {
      await disconnect(normalizeWorkspaceId(args?.workspaceId))
      _resetPreflightCache()
    }
  )

  trustedIpc.handle(
    'linear:selectWorkspace',
    'main-only',
    async (_event, args: { workspaceId: string }) => {
      const workspaceId = normalizeWorkspaceSelection(args?.workspaceId)
      if (!workspaceId) {
        return getStatus()
      }
      return selectWorkspace(workspaceId)
    }
  )

  trustedIpc.handle('linear:status', 'main-only', async () => {
    return getStatus()
  })

  trustedIpc.handle(
    'linear:testConnection',
    'main-only',
    async (_event, args?: { workspaceId?: string }) => {
      return testConnection(normalizeWorkspaceId(args?.workspaceId))
    }
  )

  registerLinearIssueHandlers(ipc)
  registerLinearProjectHandlers(ipc)
  registerLinearCustomViewHandlers(ipc)
  registerLinearTeamHandlers(ipc)
}
