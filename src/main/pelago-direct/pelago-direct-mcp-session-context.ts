// Whose chat a turn's tool servers are for, and what a turn without any gets.
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { PelagoDirectMcpTurnSnapshot } from './pelago-direct-mcp-registry'

export type DirectMcpSessionContext = {
  sessionId?: string
  bot: Bot | null
  readBot?: () => Bot | null
  actsForOwner?: boolean
  readActsForOwner?: () => boolean
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  worktreeId: string | null
  readOnlyMode: ReadOnlySessionMode | null
  vaultSecrets?: readonly string[]
  signal?: AbortSignal
}

/** A turn without any tool server. */
export const emptySnap = (): PelagoDirectMcpTurnSnapshot => ({
  tools: [],
  metaByName: new Map(),
  failedServers: [],
  extraSecrets: []
})
