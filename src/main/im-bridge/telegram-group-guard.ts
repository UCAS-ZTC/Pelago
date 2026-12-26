// Telegram 10.1 group-chat anti-spam guard (`NO_REPLY` sentinel suppression & `/continue` continuity window).

// 100% ASCII-safe regex (uses \uXXXX for CJK brackets/punctuation so server bundles stay ASCII-clean).
const SILENT_REPLY_RE =
  /^[\s"'`*_~([\uff08\u3010]*(?:NO_REPLY|SILENT_REPLY)[\s"'`*_~)\]\uff09\u3011\u3002.]*$/i

const DEFAULT_CONTINUE_WINDOW_MS = 120_000

/**
 * Returns true when an AI reply is an intentional silence sentinel (`NO_REPLY` / `SILENT_REPLY`),
 * optionally wrapped in quotes, brackets, or markdown emphasis. Group bridges MUST suppress it.
 */
export function isSilentReplySentinel(text: string | null | undefined): boolean {
  if (typeof text !== 'string') {
    return false
  }
  const trimmed = text.trim()
  return trimmed.length > 0 && SILENT_REPLY_RE.test(trimmed)
}

/**
 * Returns true when an upstream error represents an empty LLM stream that should be suppressed
 * in group chats rather than posting noisy error messages into shared channels.
 */
export function isGroupEmptyStreamError(rawError: string | null | undefined): boolean {
  if (typeof rawError !== 'string') {
    return false
  }
  const lower = rawError.trim().toLowerCase()
  return lower.includes('llm_empty_stream') || lower.includes('llm returned empty response')
}

export type TelegramGroupGuardDecision =
  | { allow: true; reason: 'private_chat' | 'mentioned' | 'reply_to_bot' | 'continue_command' | 'continuity_window' }
  | { allow: false; reason: 'other_bot_addressed' | 'unaddressed_group_chatter' }

export class TelegramGroupContinueGuard {
  private readonly lastBotReplyAt = new Map<string, number>()
  private readonly now: () => number

  constructor(options?: { now?: () => number }) {
    this.now = options?.now ?? Date.now
  }

  /** Records when the bot last replied in a group chat (arms the `/continue` continuity window). */
  recordBotReply(chatId: string, at = this.now()): void {
    if (chatId) {
      this.lastBotReplyAt.set(chatId, at)
    }
  }

  /** Explicitly extends or clears the continuity window via `/continue`. */
  handleContinueCommand(input: {
    chatId: string
    isPrivateChat: boolean
    args?: string
  }): { replyText: string; activated: boolean } {
    if (input.isPrivateChat) {
      return {
        activated: true,
        replyText: 'Direct message conversation is already active; send any message to continue.'
      }
    }
    const arg = (input.args ?? '').trim().toLowerCase()
    if (arg === 'off' || arg === 'stop') {
      this.lastBotReplyAt.delete(input.chatId)
      return {
        activated: false,
        replyText: 'Group follow-up window paused. Mention the bot or send /continue to resume.'
      }
    }
    this.recordBotReply(input.chatId)
    return {
      activated: true,
      replyText:
        'Group follow-up window active for 120s — follow-up messages in this thread will be heard without re-mentioning.'
    }
  }

  /** Evaluates whether a Telegram message should trigger a bot turn without causing group spam. */
  shouldRespond(input: {
    chatId: string
    isPrivateChat: boolean
    text: string
    botUsername?: string
    isReplyToBot?: boolean
    continueWindowMs?: number
  }): TelegramGroupGuardDecision {
    if (input.isPrivateChat) {
      return { allow: true, reason: 'private_chat' }
    }
    const text = input.text.trim()
    const ownHandle = input.botUsername?.replace(/^@/, '').toLowerCase()
    if (/^\/continue(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(text)) {
      return { allow: true, reason: 'continue_command' }
    }
    const mentionedHandles = [...text.matchAll(/@([a-zA-Z0-9_]{3,64})/g)].map((m) =>
      m[1]!.toLowerCase()
    )
    const mentionsBot = Boolean(ownHandle && mentionedHandles.includes(ownHandle))
    const mentionsOtherBot = mentionedHandles.some(
      (handle) => handle.endsWith('bot') && handle !== ownHandle
    )

    if (mentionsBot) {
      return { allow: true, reason: 'mentioned' }
    }
    if (input.isReplyToBot) {
      return { allow: true, reason: 'reply_to_bot' }
    }
    if (mentionsOtherBot) {
      return { allow: false, reason: 'other_bot_addressed' }
    }
    const windowMs =
      typeof input.continueWindowMs === 'number' && Number.isFinite(input.continueWindowMs)
        ? Math.max(0, input.continueWindowMs)
        : DEFAULT_CONTINUE_WINDOW_MS
    const lastReply = this.lastBotReplyAt.get(input.chatId)
    if (windowMs > 0 && lastReply !== undefined && this.now() - lastReply <= windowMs) {
      return { allow: true, reason: 'continuity_window' }
    }
    return { allow: false, reason: 'unaddressed_group_chatter' }
  }

  clear(): void {
    this.lastBotReplyAt.clear()
  }
}
