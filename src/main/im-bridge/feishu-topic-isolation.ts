// Group-chat topic/thread isolation (`group:topic:<thread_id>`) for Feishu / Lark parallel threads.

/**
 * Extracts Feishu's `thread_id` (present on topic-group posts and in-thread replies).
 * Plain quote replies carry only `parent_id`/`root_id` without `thread_id` and return undefined.
 */
export function extractFeishuTopicId(
  message: { thread_id?: unknown } | null | undefined
): string | undefined {
  const raw = message?.thread_id
  if (typeof raw !== 'string') {
    return undefined
  }
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Builds the deterministic conversation scope key so parallel topics inside the same group
 * never share context:
 * - DM: `senderUserId`
 * - Group with `thread_id`: `group:topic:<thread_id>`
 * - Group starting a new thread (`replyInThread` on plain group message): `group:msg:<messageId>`
 * - Plain group message: `group`
 */
export function feishuConversationScopeKey(input: {
  isPrivateChat: boolean
  senderUserId: string
  topicId?: string
  messageId?: string
  replyInThread?: boolean
}): string {
  if (input.isPrivateChat) {
    return input.senderUserId
  }
  if (input.topicId) {
    return `group:topic:${input.topicId}`
  }
  if (input.replyInThread && input.messageId) {
    return `group:msg:${input.messageId}`
  }
  return 'group'
}

/**
 * Tracks isolated conversation/session bindings per `(chatId, scopeKey)` with rebind support
 * when a plain group message opens a new topic (`group:msg:<msgId>` -> `group:topic:<threadId>`).
 */
export class FeishuTopicSessionRouter {
  private readonly bindings = new Map<string, string>()

  private compositeKey(chatId: string, scopeKey: string): string {
    return `${chatId}::${scopeKey}`
  }

  getOrCreateSessionKey(
    chatId: string,
    scopeKey: string,
    createKey: () => string
  ): string {
    const key = this.compositeKey(chatId, scopeKey)
    const existing = this.bindings.get(key)
    if (existing) {
      return existing
    }
    const created = createKey()
    this.bindings.set(key, created)
    return created
  }

  getSessionKey(chatId: string, scopeKey: string): string | undefined {
    return this.bindings.get(this.compositeKey(chatId, scopeKey))
  }

  /** Rebinds an initial `group:msg:<msgId>` scope to the server-assigned `group:topic:<threadId>`. */
  rebindMessageToTopic(chatId: string, messageId: string, topicId: string): string | undefined {
    const fromKey = this.compositeKey(chatId, `group:msg:${messageId}`)
    const toKey = this.compositeKey(chatId, `group:topic:${topicId}`)
    const sessionKey = this.bindings.get(fromKey)
    if (!sessionKey) {
      return undefined
    }
    this.bindings.set(toKey, sessionKey)
    this.bindings.delete(fromKey)
    return sessionKey
  }

  clear(): void {
    this.bindings.clear()
  }
}
