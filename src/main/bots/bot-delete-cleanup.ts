// Shared full security & link teardown helper for deleting a bot (used by `bots.delete` RPC and governance rollback).
import type { BotDeleteParams } from '../../shared/rpc-contract/bots-params'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { googleSetupRuns } from '../google/google-setup-runs'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { refuseUnsavedFolderDrafts } from '../runtime/repositories/folder-workspace-deletion'
import { composioBotsOf } from '../runtime/rpc/methods/bots-composio'
import { releaseDeletedBotLinks } from '../runtime/rpc/methods/bots-home-release'
import { forgetDeletedBotTools } from '../runtime/rpc/methods/bots-tools'
import { dropUnreadBotRequests } from '../runtime/rpc/methods/orchestration/messaging/bot-request-outcome'
import { revokeBotCliAuthSession } from '../runtime/rpc/server/bot-cli-auth-tokens'
import { getHostPelagoCredentialVaultStore } from './pelago-vault/pelago-credential-vault-store'

export type DeleteBotWithSecurityCleanupOptions = {
  checkUnsavedDrafts?: boolean
}

/** Deletes a bot and runs full tool, vault ACL, org, link, Composio, unread mail, and Google setup cleanup. */
export async function deleteBotWithSecurityCleanup(
  runtime: OrcaRuntimeService,
  botIdOrParams: string | BotDeleteParams,
  options: DeleteBotWithSecurityCleanupOptions = {}
) {
  const params: BotDeleteParams =
    typeof botIdOrParams === 'string' ? { botId: botIdOrParams } : botIdOrParams
  const bot = runtime.bots.list().find((entry) => entry.id === params.botId)
  const sessionsToRevoke = new Set<string>()
  if (bot) {
    if (options.checkUnsavedDrafts !== false) {
      // Before anything goes: its home's purge would drop unsaved editor text, as on the desktop.
      refuseUnsavedFolderDrafts(runtime.requireStore(), bot.folderWorkspaceId)
    }
    if (bot.chatSessionId) {
      sessionsToRevoke.add(bot.chatSessionId)
    }
    try {
      const homeKey = folderWorkspaceKey(bot.folderWorkspaceId)
      const host = getStructuredAgentSessionHost()
      for (const conversation of host?.deps?.store?.listConversations?.() ?? []) {
        if (conversation.location.workspaceId === homeKey) {
          sessionsToRevoke.add(conversation.sessionId)
        }
      }
    } catch {
      // Best-effort session discovery during teardown.
    }
    // Listed first so a crash mid-delete still cleans up; nothing goes while the bot is here.
    await composioBotsOf(runtime).willDelete(bot.id)
    await forgetDeletedBotTools(runtime, bot)
  }
  const deleted = await runtime.bots.delete(params)
  for (const sessionId of sessionsToRevoke) {
    revokeBotCliAuthSession(sessionId)
  }
  if (bot) {
    await runtime.pelagoOrg.onBotDeleted(bot.id, bot.name).catch(() => {})
    await runtime.pelagoPipelines?.onBotDeleted(bot.id).catch(() => {})
    await getHostPelagoCredentialVaultStore()
      .pruneDeletedBotAcl(bot.id)
      .catch(() => {})
    releaseDeletedBotLinks(runtime, bot)
    await composioBotsOf(runtime).forget(bot.id)
  }
  await dropUnreadBotRequests(runtime, params.botId, 'deleted')
  googleSetupRuns().forget(params.botId)
  return deleted
}
