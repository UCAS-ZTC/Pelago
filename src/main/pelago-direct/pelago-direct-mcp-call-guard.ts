// Pre-call live revocation and vault-binding guard for `PelagoDirectMcpBridge.callTool`.
import type { Bot } from '../../shared/bot-types'
import type {
  PelagoCredentialVaultStore,
  VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { botToolEntries } from '../bots/bot-tools-file'
import { botToolsEpoch } from '../bots/bot-tools-revision'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { isHostToolFor } from '../mcp-servers/mcp-host-list-audience'
import { mcpHostListFolder } from '../mcp-servers/mcp-host-list-folder'
import { mcpHostListAtEpoch } from '../mcp-servers/mcp-host-list-launch'
import type { PelagoDirectMcpServerHandle } from './pelago-direct-mcp-client'
import { isDirectMcpHandleRevoked } from './pelago-direct-mcp-status'
import { verifyLiveMcpVaultBindings } from './pelago-direct-mcp-vault-scope'

/** Whether the owner took the tool away from this employee while the turn ran. A saved key is checked on its own;
 *  a server without one is checked only here. */
async function isNoLongerFor(
  botId: string,
  { source, serverId }: PelagoDirectMcpServerHandle,
  sessionId: string | undefined
): Promise<boolean> {
  const isGranted =
    serverId && sessionId
      ? hasMatterOutsideToolGrant({ actorBotId: botId, sessionId, targetKind: 'tool_mcp', canonicalTarget: serverId })
      : false
  if (source !== 'host' || !serverId || isGranted) {
    return false
  }
  const folder = mcpHostListFolder()
  const snapshot = await mcpHostListAtEpoch(folder, botToolsEpoch(folder)).catch(() => null)
  if (!snapshot) {
    // Nobody can say that it is still allowed.
    return true
  }
  const entry = botToolEntries(snapshot).find(({ extras }) => extras.id === serverId)
  return entry !== undefined && !(await isHostToolFor(entry.extras, botId))
}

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
    (isDirectMcpHandleRevoked({
      boundBotId,
      liveBot,
      actsForOwner,
      handle,
      sessionId: liveSessionId
    }) ||
      (await isNoLongerFor(boundBotId, handle, liveSessionId)))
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
