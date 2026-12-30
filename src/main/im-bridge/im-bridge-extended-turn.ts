// Live employee turn dispatch & completion reply helper for DingTalk Stream & WeChat iLink channels.
import { randomUUID } from 'node:crypto'
import type { ImBridgeOwnerBinding } from '../../shared/im-bridge/im-bridge-schemas'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { requireStructuredHost } from '../bots/bot-structured-host'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { parseImAtMentionPrefix, resolveDefaultImBot } from './im-bridge-inbound-types'
import {
  formatCompletedImTurnText,
  readCompletedImTurnSnapshot,
  sendVerifiedOwnerConnectorTurn
} from './im-bridge-turn-reply'

const TURN_REPLY_TIMEOUT_MS = 10 * 60_000

export async function dispatchExtendedImEmployeeTurn(args: {
  runtime: () => OrcaRuntimeService
  collectSecrets: () => Promise<string[]>
  channel: 'dingtalk' | 'weixinIlink'
  owner: ImBridgeOwnerBinding
  messageId: string
  text: string
  defaultBotId?: string
  deliverReply: (reply: { title: string; text: string; failed?: boolean }) => Promise<void>
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const rt = args.runtime()
  const bots = rt.bots.list()
  const departments = await rt.pelagoOrg.listDepartments().catch(() => [])
  const mention = parseImAtMentionPrefix(args.text)
  const bot = resolveDefaultImBot(bots, {
    overrideSelector: mention?.selector,
    activeBotId: args.owner.activeBotId,
    defaultBotId: args.defaultBotId,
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
  const promptText = mention ? mention.body : args.text
  const sessionId = await runtimeBotChats(rt).ensure(bot.id)
  const host = await requireStructuredHost(rt)
  const fence = host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence
  const messageRef = `${args.channel}:${args.messageId || randomUUID()}`
  const asker = {
    source: 'feishu' as const,
    userId: args.owner.ownerUserId,
    ...(args.owner.ownerDisplayName ? { name: args.owner.ownerDisplayName } : {}),
    role: 'owner' as const,
    place: { kind: 'direct_message' as const, id: args.owner.dmChatId },
    messageRef
  }

  let unsub: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const cleanup = () => {
    if (timer) { clearTimeout(timer); timer = null }
    unsub?.(); unsub = null
  }
  unsub = host.subscribeTurnCompletions({
    id: `pelago-ext-im:${randomUUID()}`,
    includeHeld: true,
    includePrompts: true,
    emit: (event) => {
      if (
        event.type !== 'completion' ||
        event.completion.sessionId !== sessionId ||
        event.completion.automationResult
      ) {
        return
      }
      if (event.completion.awaitingUser && event.completion.outcome === 'success') { return }
      void (async () => {
        const read = await readCompletedImTurnSnapshot(
          (sid) => host.journalReads(sid),
          sessionId,
          event.completion.turnId,
          event.completion.journalCursor
        )
        if (!read.ok || !read.matchedRefs.has(messageRef)) { return }
        cleanup()
        const { text: combined, failed } = formatCompletedImTurnText(event.completion, read.rawReply)
        const secrets = await args.collectSecrets().catch(() => [])
        const safeText = scrubDirectToolText(combined, secrets)
        await args.deliverReply({
          title: failed ? `${bot.name} · Error` : bot.name,
          text: safeText,
          failed
        }).catch(() => undefined)
      })()
    },
    onClosed: (closedSid) => {
      if (closedSid === sessionId) { cleanup() }
    }
  })
  timer = setTimeout(cleanup, TURN_REPLY_TIMEOUT_MS)
  timer.unref?.()

  const outcome = await sendVerifiedOwnerConnectorTurn({
    host,
    sessionId,
    channel: 'feishu',
    botId: bot.id,
    promptText,
    asker,
    runtimeFence: fence
  })
  if (outcome.kind === 'refused') {
    cleanup()
    return { ok: false, error: `Failed to deliver to ${bot.name}: ${outcome.refusal.message}` }
  }
  return { ok: true }
}
