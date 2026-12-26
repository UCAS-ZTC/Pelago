// Topic-scoped bot chat session resolution & strict DM/group target verification for IM Bridge.
import type { Bot } from '../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { runtimeBotChats, startBotSession } from '../bots/bot-chat-session'
import { requireStructuredHost } from '../bots/bot-structured-host'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const MAX_SCOPED_SESSIONS = 500
const MAX_APPROVED_DM_CHATS_PER_CHANNEL = 500

export type ImOwnerTargetChannelConfig = {
  enabled: boolean
  pairedOwner: { dmChatId: string } | null
  allowedChatIds?: readonly string[]
  allowedUserIds?: readonly string[]
}

/** Tracks verified P2P DM chat IDs bound to allowlisted users (e.g., Feishu `oc_*` DM chats for `ou_*` users). */
export class ApprovedDmChatRegistry {
  private readonly byChannel = new Map<ImBridgeChannelId, Map<string, string>>()

  record(channel: ImBridgeChannelId, dmChatId: string, senderUserId: string): void {
    const cleanChat = dmChatId.trim()
    const cleanSender = senderUserId.trim()
    if (!cleanChat || !cleanSender) {
      return
    }
    let map = this.byChannel.get(channel)
    if (!map) {
      map = new Map<string, string>()
      this.byChannel.set(channel, map)
    }
    map.set(cleanChat, cleanSender)
    if (map.size > MAX_APPROVED_DM_CHATS_PER_CHANNEL) {
      const oldest = map.keys().next().value
      if (oldest) {
        map.delete(oldest)
      }
    }
  }

  getApprovedSender(channel: ImBridgeChannelId, dmChatId: string): string | undefined {
    return this.byChannel.get(channel)?.get(dmChatId)
  }

  clearChannel(channel: ImBridgeChannelId): void {
    this.byChannel.delete(channel)
  }
}

/**
 * Strict fail-closed owner target verifier: approves ONLY the paired owner's DM chat,
 * explicitly allowlisted chats (`allowedChatIds`), direct user-ID-equals-DM-ID allowlist entries
 * (Telegram), or recorded approved DM chat IDs whose sender is still in `allowedUserIds`.
 */
export function verifyImOwnerTarget(args: {
  channel: ImBridgeChannelId
  dmChatId: string
  channelConfig: ImOwnerTargetChannelConfig
  approvedDmChats?: Pick<ApprovedDmChatRegistry, 'getApprovedSender'>
}): boolean {
  const { channel, dmChatId, channelConfig, approvedDmChats } = args
  if (!channelConfig.enabled || !dmChatId) {
    return false
  }
  if (channelConfig.pairedOwner?.dmChatId === dmChatId) {
    return true
  }
  if (channelConfig.allowedChatIds?.includes(dmChatId)) {
    return true
  }
  if (channelConfig.allowedUserIds?.includes(dmChatId)) {
    return true
  }
  const recordedSender = approvedDmChats?.getApprovedSender(channel, dmChatId)
  return Boolean(recordedSender && channelConfig.allowedUserIds?.includes(recordedSender))
}

/**
 * Resolves a bot's home chat session when `scopeKey` is absent, or creates/reuses an isolated
 * topic-scoped bot chat session per `(botId, scopeKey)` so parallel Feishu topics never collide.
 */
export function createScopedBotChatEnsurer(args: {
  runtime: () => OrcaRuntimeService
  ensureHomeSession?: (botId: string) => Promise<string>
  hasSession?: (sessionId: string) => Promise<boolean>
  createScopedSession?: (bot: Bot, scopeKey: string) => Promise<string>
}): (botId: string, scopeKey?: string) => Promise<string> {
  const scopedSessions = new Map<string, string>()
  const queues = new Map<string, Promise<void>>()

  const ensureHome =
    args.ensureHomeSession ?? ((botId: string) => runtimeBotChats(args.runtime()).ensure(botId))
  const hasSession =
    args.hasSession ??
    (async (sessionId: string) => {
      const host = await requireStructuredHost(args.runtime())
      return Boolean(host.deps.store.getConversation(sessionId))
    })
  const createScoped =
    args.createScopedSession ??
    ((bot: Bot, scopeKey: string) =>
      startBotSession(args.runtime(), bot, {
        background: true,
        actsFor: { actsFor: [...OWNER_ACTS_FOR] },
        userConversationName: `IM Topic - ${scopeKey.slice(-24)}`
      }))

  return (botId: string, scopeKey?: string): Promise<string> => {
    const cleanScope = scopeKey?.trim()
    if (!cleanScope) {
      return ensureHome(botId)
    }
    const compositeKey = `${botId}\0${cleanScope}`
    return runKeyedSerializedOperation(queues, compositeKey, async () => {
      const existing = scopedSessions.get(compositeKey)
      if (existing && (await hasSession(existing).catch(() => false))) {
        return existing
      }
      const bot = args.runtime().bots.list().find((entry) => entry.id === botId)
      if (!bot) {
        throw new Error('bot_not_found')
      }
      const createdId = await createScoped(bot, cleanScope)
      scopedSessions.set(compositeKey, createdId)
      if (scopedSessions.size > MAX_SCOPED_SESSIONS) {
        const oldest = scopedSessions.keys().next().value
        if (oldest) {
          scopedSessions.delete(oldest)
        }
      }
      return createdId
    })
  }
}
