// Bidirectional IM employee chat router: verified owner connector stamping + exact turn reply delivery.
import { randomUUID } from 'node:crypto'
import type { AgentSessionTurnCompletionEvent } from '../../shared/agent-session/view/agent-session-turn-completion-wire'
import type { Bot } from '../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type {
  ImBridgeChannelId,
  ImBridgeOwnerBinding
} from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { StructuredAgentTurnHost } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import {
  IM_UNSUPPORTED_ATTACHMENT_NOTICE,
  parseImAtMentionPrefix,
  resolveDefaultImBot,
  type ImInboundMessage
} from './im-bridge-inbound-types'
import { isVerifiedPairedOwnerMessage } from './im-bridge-pairing-store'
import {
  buildVerifiedOwnerImAsker,
  formatCompletedImTurnText,
  prunePendingImDeliveries,
  readCompletedImTurnSnapshot,
  removePendingImDelivery,
  sendVerifiedOwnerConnectorTurn,
  type ImTurnJournalReader,
  type PendingImDelivery
} from './im-bridge-turn-reply'

export { buildVerifiedOwnerImAsker } from './im-bridge-turn-reply'

const MAX_PENDING_PER_SESSION = 16
const MAX_MESSAGE_ID_CHARS = 2000

export type ImChatRouterHost = StructuredAgentTurnHost &
  Pick<StructuredAgentSessionHost, 'subscribeTurnCompletions'> & {
    journalReads: (sessionId: string) => Promise<ImTurnJournalReader>
    deps: {
      store: {
        requireWritableRecord: (sessionId: string) => { lease: { runtimeFence: number } }
      }
    }
  }

export type ImChatRouterDeps = {
  listBots: () => readonly Bot[]
  listDepartments: () => Promise<readonly PelagoDepartmentRecord[]>
  ensureBotChatSession: (botId: string) => Promise<string>
  requireHost: () => Promise<ImChatRouterHost>
  getHost?: () => ImChatRouterHost | null
  onHostChanged?: (listener: () => void) => () => void
  deliverReply: (input: {
    channel: ImBridgeChannelId
    dmChatId: string
    replyToMessageId?: string
    botName: string
    text: string
    failed?: boolean
  }) => Promise<void>
  collectSecrets?: () => Promise<string[]>
}

function isRetryableFenceRefusal(code: string): boolean {
  return code === 'agent_session_conflict' || code === 'continuation_superseded'
}

export class ImBridgeChatRouter {
  private readonly pendingBySession = new Map<string, PendingImDelivery[]>()
  private readonly completionQueues = new Map<string, Promise<void>>()
  private readonly subscriberId = `pelago-im-chat:${randomUUID()}`
  private attachedHost: ImChatRouterHost | null = null
  private unsubscribeCompletions: (() => void) | null = null
  private stopHostWatch: (() => void) | null = null
  private disposed = false

  constructor(private readonly deps: ImChatRouterDeps) {}

  start(): void {
    if (this.disposed) {
      return
    }
    this.attachToHost((this.deps.getHost ?? getStructuredAgentSessionHost)())
    const watch = this.deps.onHostChanged ?? onStructuredAgentSessionHostChanged
    if (!this.stopHostWatch) {
      this.stopHostWatch = watch(() => {
        if (!this.disposed) {
          this.attachToHost((this.deps.getHost ?? getStructuredAgentSessionHost)())
        }
      })
    }
  }

  dispose(): void {
    this.disposed = true
    this.stopHostWatch?.()
    this.stopHostWatch = null
    this.unsubscribeCompletions?.()
    this.unsubscribeCompletions = null
    this.attachedHost = null
    this.pendingBySession.clear()
  }

  private attachToHost(host: ImChatRouterHost | null): void {
    if (this.disposed) {
      return
    }
    if (host && this.attachedHost === host && this.unsubscribeCompletions) {
      return
    }
    this.unsubscribeCompletions?.()
    this.unsubscribeCompletions = null
    this.attachedHost = host
    if (!host) {
      return
    }
    this.unsubscribeCompletions = host.subscribeTurnCompletions({
      id: this.subscriberId,
      includeHeld: true,
      includePrompts: true,
      emit: (event) => {
        if (event.type === 'end') {
          if (this.attachedHost === host) {
            this.unsubscribeCompletions = null
            this.attachedHost = null
          }
          return
        }
        if (event.type !== 'completion') {
          return
        }
        const sid = event.completion.sessionId
        void runKeyedSerializedOperation(this.completionQueues, sid, () =>
          this.handleTurnCompletionEvent(host, event)
        ).catch((err: unknown) => {
          console.warn('[im-bridge] turn completion delivery failed', err)
        })
      },
      onClosed: (sessionId) => {
        this.pendingBySession.delete(sessionId)
      }
    })
  }

  /** Dispatches a verified owner DM to the resolved employee's Home Chat with explicit connector owner stamping. */
  async dispatchOwnerMessage(input: {
    msg: ImInboundMessage
    owner: ImBridgeOwnerBinding
    defaultBotId?: string
  }): Promise<{ ok: true; bot: Bot; sessionId: string } | { ok: false; error: string }> {
    if (!isVerifiedPairedOwnerMessage(input.owner, input.msg)) {
      return { ok: false, error: 'Unauthorized sender.' }
    }
    if (!input.msg.text.trim()) {
      return { ok: false, error: IM_UNSUPPORTED_ATTACHMENT_NOTICE }
    }
    const cleanMsgId = input.msg.messageId.trim()
    if (!cleanMsgId || cleanMsgId.length > MAX_MESSAGE_ID_CHARS) {
      return { ok: false, error: 'Invalid inbound message id.' }
    }
    const bots = this.deps.listBots()
    const departments = await this.deps.listDepartments().catch(() => [])
    const mention = parseImAtMentionPrefix(input.msg.text)
    const bot = resolveDefaultImBot(bots, {
      overrideSelector: mention?.selector,
      activeBotId: input.owner.activeBotId,
      defaultBotId: input.defaultBotId,
      departments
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
    const promptText = mention ? mention.body : input.msg.text
    const asker = buildVerifiedOwnerImAsker(input.msg.channel, input.owner, cleanMsgId)
    const messageRef = asker.messageRef ?? `${input.msg.channel}:${cleanMsgId}`

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let sessionId = ''
      let pendingId = ''
      try {
        sessionId = await this.deps.ensureBotChatSession(bot.id)
        const host = await this.deps.requireHost()
        if (this.disposed) {
          return { ok: false, error: 'IM bridge stopped.' }
        }
        this.attachToHost(host)
        const queue = prunePendingImDeliveries(this.pendingBySession, sessionId)
        if (queue.some((entry) => entry.messageRef === messageRef)) {
          return { ok: true, bot, sessionId }
        }
        if (queue.length >= MAX_PENDING_PER_SESSION) {
          return { ok: false, error: `Too many pending messages queued for "${bot.name}".` }
        }
        const fence = host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence
        pendingId = randomUUID()
        queue.push({
          id: pendingId,
          messageRef,
          channel: input.msg.channel,
          dmChatId: input.owner.dmChatId,
          replyToMessageId: cleanMsgId,
          botId: bot.id,
          botName: bot.name,
          createdAt: Date.now()
        })
        this.pendingBySession.set(sessionId, queue)
        const outcome = await sendVerifiedOwnerConnectorTurn({
          host,
          sessionId,
          channel: input.msg.channel,
          botId: bot.id,
          promptText,
          asker,
          runtimeFence: fence
        })
        if (outcome.kind === 'refused') {
          removePendingImDelivery(this.pendingBySession, sessionId, pendingId)
          if (attempt === 0 && isRetryableFenceRefusal(outcome.refusal.code)) {
            continue
          }
          return {
            ok: false,
            error: `Failed to deliver to ${bot.name}: ${outcome.refusal.message}`
          }
        }
        return { ok: true, bot, sessionId }
      } catch (err) {
        if (sessionId && pendingId) {
          removePendingImDelivery(this.pendingBySession, sessionId, pendingId)
        }
        return {
          ok: false,
          error: `Failed to deliver to ${bot.name}: ${err instanceof Error ? err.message : String(err)}`
        }
      }
    }
    return { ok: false, error: `Failed to deliver to ${bot.name}: session conflict.` }
  }

  private async handleTurnCompletionEvent(
    host: ImChatRouterHost,
    event: Extract<AgentSessionTurnCompletionEvent, { type: 'completion' }>
  ): Promise<void> {
    if (this.disposed) {
      return
    }
    const { completion } = event
    // Do NOT prematurely complete a turn paused on an inline tool approval or question.
    if (completion.awaitingUser && completion.outcome === 'success') {
      return
    }
    const queue = prunePendingImDeliveries(this.pendingBySession, completion.sessionId)
    if (queue.length === 0) {
      return
    }
    const read = await readCompletedImTurnSnapshot(
      (sid) => host.journalReads(sid),
      completion.sessionId,
      completion.turnId,
      completion.journalCursor
    )
    if (!read.ok || this.disposed) {
      return
    }
    const matched = queue.filter((entry) => read.matchedRefs.has(entry.messageRef))
    if (matched.length === 0) {
      return
    }
    for (const entry of matched) {
      removePendingImDelivery(this.pendingBySession, completion.sessionId, entry.id)
    }
    const { text: combined, failed } = formatCompletedImTurnText(completion, read.rawReply)
    const secrets = await (
      this.deps.collectSecrets ?? collectActiveModelFabricVaultSecrets
    )().catch(() => [])
    if (this.disposed) {
      return
    }
    const safeReply = scrubDirectToolText(combined, secrets)
    await Promise.allSettled(
      matched.map((entry) =>
        this.deps.deliverReply({
          channel: entry.channel,
          dmChatId: entry.dmChatId,
          replyToMessageId: entry.replyToMessageId,
          botName: entry.botName,
          text: safeReply,
          failed
        })
      )
    )
  }
}
