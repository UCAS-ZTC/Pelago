// Typed renderer RPC client and live subscription hook for Hark-style bot dashboard cards.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Translate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  ZtcCardRecord,
  ZtcCardSpan,
  ZtcCardStatus
} from '../../../../shared/ztc-cards/ztc-card-types'

export type ZtcCardsRuntimeTarget = Parameters<typeof callRuntimeRpc>[0]

const defaultTarget = (): ZtcCardsRuntimeTarget => ownBotHost().target

export function listZtcCards(
  filter: { botId?: string; includeShared?: boolean; tag?: string } = {},
  target: ZtcCardsRuntimeTarget = defaultTarget()
): Promise<{ cards: ZtcCardRecord[] }> {
  return callRuntimeRpc<{ cards: ZtcCardRecord[] }>(target, 'bots.cards.list', filter)
}

export function upsertZtcCard(
  payload: Record<string, unknown>,
  target: ZtcCardsRuntimeTarget = defaultTarget()
): Promise<{ card: ZtcCardRecord }> {
  return callRuntimeRpc<{ card: ZtcCardRecord }>(target, 'bots.cards.upsert', payload)
}

export function updateZtcCardMeta(
  params: {
    cardId: string
    ownerBotId: string
    pinned?: boolean
    sortOrder?: number
    span?: ZtcCardSpan
  },
  target: ZtcCardsRuntimeTarget = defaultTarget()
): Promise<{ card: ZtcCardRecord }> {
  return callRuntimeRpc<{ card: ZtcCardRecord }>(target, 'bots.cards.updateMeta', params)
}

export function removeZtcCard(
  params: { cardId: string; ownerBotId: string },
  target: ZtcCardsRuntimeTarget = defaultTarget()
): Promise<{ removed: boolean }> {
  return callRuntimeRpc<{ removed: boolean }>(target, 'bots.cards.remove', params)
}

export function executeZtcCardAction(
  params: {
    cardId: string
    ownerBotId: string
    actionId: string
    context?: Record<string, unknown>
  },
  target: ZtcCardsRuntimeTarget = defaultTarget()
): Promise<{ executed: boolean; kind: string; eventType?: string; botId?: string }> {
  return callRuntimeRpc(target, 'bots.cards.executeAction', params)
}

export function useZtcCards(options?: {
  botId?: string
  includeShared?: boolean
  tag?: string
  hostId?: ExecutionHostId
  target?: ZtcCardsRuntimeTarget
  enabled?: boolean
}): {
  cards: ZtcCardRecord[]
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
} {
  const botId = options?.botId
  const includeShared = options?.includeShared
  const tag = options?.tag
  const hostId = options?.hostId
  const rawTarget = options?.target ?? defaultTarget()
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const target = useMemo<ZtcCardsRuntimeTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const enabled = options?.enabled !== false
  const [cards, setCards] = useState<ZtcCardRecord[]>([])
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const scope = JSON.stringify([hostId, envId, botId, includeShared, tag])
  const stateKey = enabled ? scope : null
  const [previousStateKey, setPreviousStateKey] = useState(stateKey)
  if (previousStateKey !== stateKey) {
    setPreviousStateKey(stateKey)
    setCards([])
    setError(null)
    setLoading(enabled)
  }
  const activeScope = useRef<string | null>(null)
  useLayoutEffect(() => {
    seqRef.current += 1
    activeScope.current = enabled ? scope : null
    return () => {
      activeScope.current = null
    }
  }, [scope, enabled])

  const refresh = useCallback(async () => {
    if (!enabled || activeScope.current !== scope) {
      return
    }
    const seq = ++seqRef.current
    await runWithFinally(
      async () => {
        try {
          const result = await listZtcCards(
            {
              ...(botId ? { botId } : {}),
              ...(includeShared !== undefined ? { includeShared } : {}),
              ...(tag ? { tag } : {})
            },
            target
          )
          if (seq !== seqRef.current || activeScope.current !== scope) {
            return
          }
          setCards(result.cards)
          setError(null)
        } catch (err) {
          if (seq !== seqRef.current || activeScope.current !== scope) {
            return
          }
          setError(err instanceof Error ? err.message : 'Failed to load dashboard cards.')
        }
      },
      () => {
        if (seq === seqRef.current && activeScope.current === scope) {
          setLoading(false)
        }
      }
    )
  }, [botId, enabled, includeShared, scope, tag, target])

  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return undefined
    }
    void refresh()
    return onBotsChanged(() => void refresh(), hostId, {
      kinds: ['cards']
    })
  }, [enabled, hostId, refresh])

  return { cards, loading, error, refresh }
}

export function cardStatusDotClass(status: ZtcCardStatus): string {
  switch (status) {
    case 'ok':
      return 'bg-status-success'
    case 'warn':
      return 'bg-status-warning'
    case 'error':
      return 'bg-destructive'
    case 'info':
      return 'bg-primary'
    case 'running':
      return 'bg-primary animate-pulse motion-reduce:animate-none'
    case 'neutral':
      return 'bg-muted-foreground/50'
  }
}

export function cardStatusBadgeVariant(
  status: ZtcCardStatus
): 'secondary' | 'warning' | 'destructive' | 'outline' {
  switch (status) {
    case 'warn':
      return 'warning'
    case 'error':
      return 'destructive'
    case 'ok':
    case 'running':
    case 'info':
      return 'secondary'
    case 'neutral':
      return 'outline'
  }
}

export function formatRelativeCardTime(timestamp: number, t?: Translate): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (diffSec < 10) {
    return t ? t('ztc.cards.time.justNow', 'just now') : 'just now'
  }
  if (diffSec < 60) {
    return t
      ? t('ztc.cards.time.secondsAgo', '{{count}}s ago', { count: diffSec })
      : `${diffSec}s ago`
  }
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) {
    return t
      ? t('ztc.cards.time.minutesAgo', '{{count}}m ago', { count: diffMin })
      : `${diffMin}m ago`
  }
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) {
    return t ? t('ztc.cards.time.hoursAgo', '{{count}}h ago', { count: diffHr }) : `${diffHr}h ago`
  }
  const diffDays = Math.floor(diffHr / 24)
  return t ? t('ztc.cards.time.daysAgo', '{{count}}d ago', { count: diffDays }) : `${diffDays}d ago`
}
