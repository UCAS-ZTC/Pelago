import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  listTeams,
  getTeamStates,
  getTeamLabels,
  getTeamMembers
} from '../../linear/teams/linear-team-queries'
import { normalizeWorkspaceId, normalizeWorkspaceSelection } from './ipc-args'
import type { LinearWorkspaceSelection } from '../../../shared/linear/workspace-types'

export function registerLinearTeamHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle(
    'linear:listTeams',
    'main-only',
    async (_event, args?: { workspaceId?: LinearWorkspaceSelection }) => {
      return listTeams(normalizeWorkspaceSelection(args?.workspaceId))
    }
  )

  trustedIpc.handle(
    'linear:teamStates',
    'main-only',
    async (_event, args: { teamId: string; workspaceId?: string }) => {
      if (typeof args?.teamId !== 'string' || !args.teamId.trim()) {
        return []
      }
      return getTeamStates(args.teamId.trim(), normalizeWorkspaceId(args.workspaceId))
    }
  )

  trustedIpc.handle(
    'linear:teamLabels',
    'main-only',
    async (_event, args: { teamId: string; workspaceId?: string }) => {
      if (typeof args?.teamId !== 'string' || !args.teamId.trim()) {
        return []
      }
      return getTeamLabels(args.teamId.trim(), normalizeWorkspaceId(args.workspaceId))
    }
  )

  trustedIpc.handle(
    'linear:teamMembers',
    'main-only',
    async (_event, args: { teamId: string; workspaceId?: string }) => {
      if (typeof args?.teamId !== 'string' || !args.teamId.trim()) {
        return []
      }
      return getTeamMembers(args.teamId.trim(), normalizeWorkspaceId(args.workspaceId))
    }
  )
}
