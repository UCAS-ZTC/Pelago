// Resolves colleague-reply grouping options and temporary jump-highlight state for a transcript.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { BotChatIdentity } from '../../../bots/use-bot-chat-identity'
import { readMessageColleagueFacts } from './native-chat-colleague-message-facts'
import type { NativeChatColleagueRepliesConfig } from './native-chat-colleague-thread-types'
import { useDelegationStates } from './use-delegation-states'

const JUMP_HIGHLIGHT_MS = 1800

/** The tasks this chat handed out, oldest first, as one string that stays the same while an answer streams. */
function useAskedDelegationIds(messages: readonly NativeChatMessage[], enabled: boolean): string {
  return useMemo(() => {
    if (!enabled) {
      return ''
    }
    const ids = new Set<string>()
    for (const message of messages) {
      const refId = readMessageColleagueFacts(message).askNotice?.refId
      if (refId?.startsWith('D-')) {
        ids.add(refId)
      }
    }
    return [...ids].join(' ')
  }, [enabled, messages])
}

/** Enables colleague-reply thread merging only on 1-on-1 employee chats (never group rooms or subagents). */
export function useNativeChatColleagueReplyConfig(
  turnBot: BotChatIdentity | null | undefined,
  sessionId: string | null | undefined,
  subagentId: string | null,
  messages: readonly NativeChatMessage[]
): NativeChatColleagueRepliesConfig {
  const enabled = Boolean(turnBot) && subagentId === null && !isBotGroupMemberSession(sessionId)
  const bots = useBots(enabled)
  const { delegationOpenById, canceledDelegationIds } = useDelegationStates(
    useAskedDelegationIds(messages, enabled),
    enabled
  )
  const botNameById = useMemo<ReadonlyMap<string, string> | undefined>(() => {
    if (!enabled || bots.length === 0) {
      return undefined
    }
    const map = new Map<string, string>()
    for (const bot of bots) {
      map.set(bot.id, bot.name)
    }
    return map
  }, [enabled, bots])
  return useMemo<NativeChatColleagueRepliesConfig>(
    () =>
      enabled
        ? { enabled: true, botNameById, delegationOpenById, canceledDelegationIds }
        : { enabled: false },
    [enabled, botNameById, delegationOpenById, canceledDelegationIds]
  )
}

/** Jumps to a referenced origin message and applies a short highlight pulse to orient the reader. */
export function useNativeChatJumpHighlight(revealItem: (id: string) => void): {
  highlightedMessageId: string | null
  jumpToMessage: (messageId: string) => void
} {
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
      }
    }
  }, [])
  const jumpToMessage = useCallback(
    (messageId: string) => {
      revealItem(messageId)
      setHighlightedMessageId(messageId)
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
      }
      timerRef.current = setTimeout(() => {
        setHighlightedMessageId((current) => (current === messageId ? null : current))
        timerRef.current = null
      }, JUMP_HIGHLIGHT_MS)
    },
    [revealItem]
  )
  return { highlightedMessageId, jumpToMessage }
}
