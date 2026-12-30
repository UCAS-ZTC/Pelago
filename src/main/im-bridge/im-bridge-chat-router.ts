// Bidirectional IM employee chat router: durable SQLite pending replies, attachments & progress heartbeats.
import { randomUUID } from 'node:crypto'
import type { AgentSessionTurnCompletionEvent } from '../../shared/agent-session/view/agent-session-turn-completion-wire'
import type { Bot } from '../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { ImBridgeChannelId, ImBridgeOwnerBinding } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import type { StructuredAgentTurnHost } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import type { InboundAttachmentDownloader } from './im-bridge-attachments'
import { stageAndAdmitImOwnerTurn, type ImTurnRouteResolver } from './im-bridge-chat-dispatch'
import {
  DEFAULT_PROGRESS_INTERVAL_MS,
  emitLongTaskProgressHeartbeats,
  processCompletedImTurnEvent
} from './im-bridge-chat-progress'
import {
  hydratePendingRepliesFromDb,
  reconcileSessionPendingReplies,
  type OwnerTargetVerifier
} from './im-bridge-chat-recovery'
import type { FeishuTopicSessionRouter } from './feishu-topic-isolation'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import {
  IM_UNSUPPORTED_ATTACHMENT_NOTICE,
  parseImAtMentionPrefix,
  resolveDefaultImBot,
  type ImInboundMessage
} from './im-bridge-inbound-types'
import { isVerifiedPairedOwnerMessage, type ImSenderAllowlist } from './im-bridge-pairing-store'
import type { ImBridgeDbRemote } from './im-bridge-sqlite-ops'
import {
  PENDING_TURN_TTL_MS,
  type ImReplyDeliverFn,
  type ImTurnJournalReader,
  type PendingImDelivery
} from './im-bridge-turn-reply'

export { buildVerifiedOwnerImAsker } from './im-bridge-turn-reply'

const MAX_MESSAGE_ID_CHARS = 2000
const PROGRESS_POLL_TICK_MS = 60_000

export type ImChatRouterHost = StructuredAgentTurnHost &
  Pick<StructuredAgentSessionHost, 'subscribeTurnCompletions'> & {
    journalReads: (sessionId: string) => Promise<ImTurnJournalReader>
    deps: { store: { requireWritableRecord: (sessionId: string) => { lease: { runtimeFence: number } } } }
  }

export type ImChatRouterDeps = {
  listBots: () => readonly Bot[]
  listDepartments: () => Promise<readonly PelagoDepartmentRecord[]>
  ensureBotChatSession: (botId: string, scopeKey?: string) => Promise<string>
  topicRouter?: FeishuTopicSessionRouter
  requireHost: () => Promise<ImChatRouterHost>
  getHost?: () => ImChatRouterHost | null
  onHostChanged?: (listener: () => void) => () => void
  deliverReply: ImReplyDeliverFn
  downloadAttachment?: InboundAttachmentDownloader
  storeAttachmentFile?: (name: string, bytes: Uint8Array) => Promise<string>
  collectSecrets?: () => Promise<string[]>
  verifyOwnerTarget?: OwnerTargetVerifier
  getLocale?: () => ImBridgeLocale
  db?: ImBridgeDbRemote
  isSessionAwaitingPrompt?: (sessionId: string) => boolean
  resolveTurnRoute?: ImTurnRouteResolver
  progressIntervalMs?: number
  onPendingChanged?: () => void
}

export class ImBridgeChatRouter {
  private readonly pendingBySession = new Map<string, PendingImDelivery[]>()
  private readonly completionQueues = new Map<string, Promise<void>>()
  private readonly subscriberId = `pelago-im-chat:${randomUUID()}`
  private attachedHost: ImChatRouterHost | null = null
  private unsubscribeCompletions: (() => void) | null = null
  private stopHostWatch: (() => void) | null = null
  private progressTimer: ReturnType<typeof setInterval> | null = null
  private hydratedPromise: Promise<void> | null = null
  private disposed = false

  constructor(private readonly deps: ImChatRouterDeps) {}

  start(): void {
    if (this.disposed) { return }
    void this.ensureHydratedAndRecover()
    this.attachToHost((this.deps.getHost ?? getStructuredAgentSessionHost)())
    const watch = this.deps.onHostChanged ?? onStructuredAgentSessionHostChanged
    if (!this.stopHostWatch) {
      this.stopHostWatch = watch(() => {
        if (!this.disposed) {
          this.attachToHost((this.deps.getHost ?? getStructuredAgentSessionHost)())
          void this.reconcilePendingNow().catch(() => undefined)
        }
      })
    }
    this.armProgressTimer()
  }

  dispose(): void {
    this.disposed = true
    if (this.progressTimer) { clearInterval(this.progressTimer); this.progressTimer = null }
    this.stopHostWatch?.(); this.stopHostWatch = null
    this.unsubscribeCompletions?.(); this.unsubscribeCompletions = null
    this.attachedHost = null
    this.pendingBySession.clear()
  }

  invalidateChannel(channel: ImBridgeChannelId): void {
    for (const [sid, list] of this.pendingBySession.entries()) {
      const kept = list.filter((e) => e.channel !== channel)
      if (kept.length === 0) { this.pendingBySession.delete(sid) } else { this.pendingBySession.set(sid, kept) }
    }
    void this.deps.db?.deletePendingRepliesForChannel(channel).catch(() => undefined)
    this.deps.onPendingChanged?.()
  }

  findActiveTargetForSession(sessionId: string): { channel: ImBridgeChannelId; dmChatId: string; replyToMessageId?: string } | null {
    const latest = this.pendingBySession.get(sessionId)?.at(-1)
    if (!latest) { return null }
    return { channel: latest.channel, dmChatId: latest.dmChatId, ...(latest.replyToMessageId ? { replyToMessageId: latest.replyToMessageId } : {}) }
  }

  getPendingReplyCounts(now = Date.now()): Record<ImBridgeChannelId, number> {
    const counts: Record<ImBridgeChannelId, number> = { feishu: 0, telegram: 0 }
    for (const list of this.pendingBySession.values()) {
      for (const item of list) {
        if (now - item.createdAt <= PENDING_TURN_TTL_MS) { counts[item.channel] += 1 }
      }
    }
    return counts
  }

  async reconcilePendingNow(now = Date.now()): Promise<number> {
    await this.ensureHydrated()
    const host = this.attachedHost ?? (this.deps.getHost ?? getStructuredAgentSessionHost)()
    if (!host || this.disposed) { return 0 }
    this.attachToHost(host)
    let delivered = 0
    for (const sessionId of Array.from(this.pendingBySession.keys())) {
      if (this.disposed) { break }
      delivered += await runKeyedSerializedOperation(this.completionQueues, sessionId, () =>
        reconcileSessionPendingReplies({
          sessionId, host, pendingBySession: this.pendingBySession, db: this.deps.db,
          deliverReply: this.deps.deliverReply, verifyOwnerTarget: this.deps.verifyOwnerTarget,
          locale: this.deps.getLocale?.(),
          collectSecrets: () => (this.deps.collectSecrets ?? collectActiveModelFabricVaultSecrets)().catch(() => []),
          ensureBotChatSession: this.deps.ensureBotChatSession,
          isDisposed: () => this.disposed, onPendingChanged: this.deps.onPendingChanged
        })
      ).catch(() => 0)
    }
    await this.runProgressCheck(now)
    return delivered
  }

  async runProgressCheck(now = Date.now()): Promise<number> {
    if (this.disposed || this.pendingBySession.size === 0) { return 0 }
    return emitLongTaskProgressHeartbeats({
      pendingBySession: this.pendingBySession, db: this.deps.db,
      deliverProgress: async (r) => { await this.deps.deliverReply(r) },
      verifyOwnerTarget: this.deps.verifyOwnerTarget,
      isSessionAwaitingPrompt: this.deps.isSessionAwaitingPrompt,
      locale: this.deps.getLocale?.(),
      progressIntervalMs: this.deps.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS,
      now, isDisposed: () => this.disposed
    })
  }

  private ensureHydrated(): Promise<void> {
    if (!this.hydratedPromise) {
      const p = hydratePendingRepliesFromDb(this.deps.db, this.pendingBySession)
        .then((n) => { if (n > 0) { this.deps.onPendingChanged?.() } })
        .catch(() => { if (this.hydratedPromise === p) { this.hydratedPromise = null } })
      this.hydratedPromise = p
    }
    return this.hydratedPromise
  }

  private async ensureHydratedAndRecover(): Promise<void> {
    await this.ensureHydrated()
    if (!this.disposed && this.pendingBySession.size > 0) { await this.reconcilePendingNow().catch(() => undefined) }
  }

  private armProgressTimer(): void {
    if (this.progressTimer || this.disposed) { return }
    const interval = this.deps.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS
    if (interval <= 0) { return }
    const tickMs = Math.max(5_000, Math.min(PROGRESS_POLL_TICK_MS, interval))
    this.progressTimer = setInterval(() => { void this.reconcilePendingNow().catch(() => undefined) }, tickMs)
    this.progressTimer.unref?.()
  }

  private attachToHost(host: ImChatRouterHost | null): void {
    if (this.disposed || (host && this.attachedHost === host && this.unsubscribeCompletions)) {
      return
    }
    this.unsubscribeCompletions?.()
    this.unsubscribeCompletions = null
    this.attachedHost = host
    if (!host) {
      return
    }
    this.unsubscribeCompletions = host.subscribeTurnCompletions({
      id: this.subscriberId, includeHeld: true, includePrompts: true,
      emit: (event) => {
        if (event.type === 'end') {
          if (this.attachedHost === host) {
            this.unsubscribeCompletions = null
            this.attachedHost = null
          }
          return
        }
        if (event.type !== 'completion' || event.completion.automationResult) {
          return
        }
        void runKeyedSerializedOperation(this.completionQueues, event.completion.sessionId, () =>
          this.handleTurnCompletionEvent(host, event)
        ).catch((err: unknown) => {
          console.warn('[im-bridge] turn completion delivery failed', err)
        })
      },
      onClosed: (sessionId) => {
        this.pendingBySession.delete(sessionId)
        void this.deps.db?.deletePendingRepliesForSession(sessionId).catch(() => undefined)
        this.deps.onPendingChanged?.()
      }
    })
  }

  async dispatchOwnerMessage(input: {
    msg: ImInboundMessage
    owner: ImBridgeOwnerBinding
    allowlist?: ImSenderAllowlist
    replyInThread?: boolean
    defaultBotId?: string
    voiceChatPrefix?: string
  }): Promise<{ ok: true; bot: Bot; sessionId: string; attachmentWarnings?: string[] } | { ok: false; error: string }> {
    if (!isVerifiedPairedOwnerMessage(input.owner, input.msg, input.allowlist)) {
      return { ok: false, error: 'Unauthorized sender.' }
    }
    await this.ensureHydrated()
    const hasText = input.msg.text.trim().length > 0
    if (!hasText && !(input.msg.attachments && input.msg.attachments.length > 0)) {
      const explicitLocale = this.deps.getLocale?.()
      return {
        ok: false,
        error: explicitLocale
          ? imCopy(explicitLocale).unsupportedAttachmentNotice
          : IM_UNSUPPORTED_ATTACHMENT_NOTICE
      }
    }
    const cleanMsgId = input.msg.messageId.trim()
    if (!cleanMsgId || cleanMsgId.length > MAX_MESSAGE_ID_CHARS) {
      return { ok: false, error: 'Invalid inbound message id.' }
    }
    const bots = this.deps.listBots()
    const departments = await this.deps.listDepartments().catch(() => [])
    const mention = hasText ? parseImAtMentionPrefix(input.msg.text) : null
    const bot = resolveDefaultImBot(bots, {
      overrideSelector: mention?.selector, activeBotId: input.owner.activeBotId,
      defaultBotId: input.defaultBotId, departments
    })
    if (!bot) {
      return {
        ok: false,
        error: mention
          ? `Employee not found: @${mention.selector}`
          : 'No active Pelago employee found. Create one in Pelago Desktop first.'
      }
    }
    if (bot.paused) {
      return { ok: false, error: `Employee "${bot.name}" is currently paused.` }
    }
    const basePrompt = mention ? mention.body : input.msg.text
    const promptText =
      input.voiceChatPrefix && basePrompt.trim().length > 0
        ? `${input.voiceChatPrefix} ${basePrompt}`
        : basePrompt
    return stageAndAdmitImOwnerTurn({
      msg: input.msg, owner: input.owner, bot, promptText,
      cleanMsgId, pendingBySession: this.pendingBySession, db: this.deps.db,
      downloadAttachment: this.deps.downloadAttachment, storeAttachmentFile: this.deps.storeAttachmentFile,
      locale: this.deps.getLocale?.(),
      ensureBotChatSession: this.deps.ensureBotChatSession,
      topicRouter: this.deps.topicRouter,
      replyInThread: input.replyInThread,
      requireHost: this.deps.requireHost,
      attachToHost: (h) => this.attachToHost(h), resolveTurnRoute: this.deps.resolveTurnRoute,
      isDisposed: () => this.disposed, onPendingChanged: this.deps.onPendingChanged
    })
  }

  private async handleTurnCompletionEvent(
    host: ImChatRouterHost,
    event: Extract<AgentSessionTurnCompletionEvent, { type: 'completion' }>
  ): Promise<void> {
    await this.ensureHydrated()
    await processCompletedImTurnEvent({
      host, event, pendingBySession: this.pendingBySession, db: this.deps.db,
      deliverReply: this.deps.deliverReply, verifyOwnerTarget: this.deps.verifyOwnerTarget,
      collectSecrets: () => (this.deps.collectSecrets ?? collectActiveModelFabricVaultSecrets)(),
      isDisposed: () => this.disposed, onPendingChanged: this.deps.onPendingChanged
    })
  }
}
