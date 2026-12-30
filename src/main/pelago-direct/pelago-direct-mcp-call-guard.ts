// Pre-call live revocation and vault-binding guard for `PelagoDirectMcpBridge.callTool`.
import type { Bot } from '../../shared/bot-types'
import type {
  PelagoCredentialVaultStore,
  VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import type { PelagoDirectMcpServerHandle } from './pelago-direct-mcp-client'
import { isDirectMcpHandleRevoked } from './pelago-direct-mcp-status'
import { verifyLiveMcpVaultBindings } from './pelago-direct-mcp-vault-scope'

export async function verifyDirectMcpHandleBeforeCall(args: {
  serverName: string
  handle: PelagoDirectMcpServerHandle
  handles: Map<string, PelagoDirectMcpServerHandle>
  boundBotId: string | null
  liveBot: Bot | null
  actsForOwner: boolean
  liveSessionId: string | undefined
  vaultStore?: PelagoCredentialVaultStore
  resolveLiveCallerScope: (bot: Bot | null, actsForOwner: boolean) => Promise<VaultProxyCallerScope>
}): Promise<string | null> {
  const { serverName, handle, handles, boundBotId, liveBot, actsForOwner, liveSessionId } = args
  if (
    boundBotId !== null &&
    isDirectMcpHandleRevoked({
      boundBotId,
      liveBot,
      actsForOwner,
      handle,
      sessionId: liveSessionId
    })
  ) {
    handles.delete(serverName)
    await handle.close()
    return `MCP access for "${serverName}" was revoked.`
  }
  if (handle.boundVaultBindings.length > 0) {
    const liveScope = await args.resolveLiveCallerScope(liveBot, actsForOwner)
    const check = await verifyLiveMcpVaultBindings({
      boundVaultBindings: handle.boundVaultBindings,
      boundVaultRevision: handle.vaultRevision,
      callerScope: liveScope,
      serverName,
      vaultStore: args.vaultStore
    })
    if (!check.ok || handles.get(serverName) !== handle || !handle.isAlive()) {
      if (handles.get(serverName) === handle) {
        handles.delete(serverName)
      }
      await handle.close()
      return check.ok ? `MCP server "${serverName}" was closed.` : check.reason
    }
  }
  return null
}
