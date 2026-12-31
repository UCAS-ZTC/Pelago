// Resolves colleague-reply grouping options and temporary jump-highlight state for a transcript.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import { usePelagoOrgState } from '@/components/pelago-org/use-pelago-org-state'
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  PELAGO_TERMINAL_DELEGATION_STATUSES
} from '../../../../../../shared/ztc-bots/pelago-delegation-contract'
import type { BotChatIdentity } from '../../../bots/use-bot-chat-identity'
import type { NativeChatColleagueRepliesConfig } from './native-chat-colleague-thread-types'

const JUMP_HIGHLIGHT_MS = 1800

/** Work this chat handed out, by id: open while being done, canceled when explicitly canceled, else over. */
function useDelegationStatesById(
  sessionId: string | null | undefined,
  enabled: boolean
): {
  delegationOpenById: ReadonlyMap<string, boolean>
  canceledDelegationIds: ReadonlySet<string>
} {
  const { state } = usePelagoOrgState({ enabled })
  // A key of words, so a refresh that changed nothing here does not rebuild the transcript.
  const key = enabled
    ? (state?.delegations ?? [])
        .filter((entry) => entry.issuerSessionId === sessionId)
        .flatMap((entry) => {
          if (PELAGO_ACTIVE_DELEGATION_STATUSES.includes(entry.status)) {
            return [`${entry.delegationId} open`]
          }
          if (entry.status === 'canceled') {
            return [`${entry.delegationId} canceled`]
          }
          return PELAGO_TERMINAL_DELEGATION_STATUSES.includes(entry.status)
            ? [`${entry.delegationId} over`]
            : []
        })
        .sort()
        .join('\n')
    : ''
  return useMemo(() => {
    const delegationOpenById = new Map<string, boolean>()
    const canceledDelegationIds = new Set<string>()
    for (const line of key ? key.split('\n') : []) {
      const [id, word] = line.split(' ')
      delegationOpenById.set(id!, word === 'open')
      if (word === 'canceled') {
        canceledDelegationIds.add(id!)
      }
    }
    return { delegationOpenById, canceledDelegationIds }
  }, [key])
}

/** Enables colleague-reply thread merging only on 1-on-1 employee chats (never group rooms or subagents). */
export function useNativeChatColleagueReplyConfig(
  turnBot: BotChatIdentity | null | undefined,
  sessionId: string | null | undefined,
  subagentId: string | null
): NativeChatColleagueRepliesConfig {
  const enabled = Boolean(turnBot) && subagentId === null && !isBotGroupMemberSession(sessionId)
  const bots = useBots(enabled)
  const { delegationOpenById, canceledDelegationIds } = useDelegationStatesById(sessionId, enabled)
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
