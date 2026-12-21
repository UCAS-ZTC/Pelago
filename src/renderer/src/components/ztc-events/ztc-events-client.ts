// Typed renderer RPC client and live subscription hook for the ZTC Result-Driven Event Engine.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  ZtcEventDispatchRecord,
  ZtcEventEnvelope,
  ZtcEventRule,
  ZtcEventTrace,
  ZtcLocalWebhookStatus
} from '../../../../shared/ztc-events/ztc-event-types'

export type ZtcEventsRpcTarget = Parameters<typeof callRuntimeRpc>[0]
const defaultTarget = (): ZtcEventsRpcTarget => ownBotHost().target

export function listZtcEventRules(
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ rules: ZtcEventRule[] }> {
  return callRuntimeRpc(target, 'events.rules.list', {})
}

export function upsertZtcEventRule(
  rule: Record<string, unknown>,
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ rule: ZtcEventRule }> {
  return callRuntimeRpc(target, 'events.rules.upsert', rule)
}

export function toggleZtcEventRule(
  params: { id: string; enabled: boolean; resetCircuitBreaker?: boolean },
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ rule: ZtcEventRule }> {
  return callRuntimeRpc(target, 'events.rules.toggle', params)
}

export function deleteZtcEventRule(
  id: string,
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ removed: boolean }> {
  return callRuntimeRpc(target, 'events.rules.delete', { id })
}

export function emitZtcEvent(
  params: {
    type: string
    subject?: string
    payload?: Record<string, unknown>
    result?: Record<string, unknown>
  },
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }> {
  return callRuntimeRpc(target, 'events.emit', params)
}

export function listZtcEventLog(
  filter: { type?: string; correlationId?: string; limit?: number } = {},
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ events: ZtcEventEnvelope[]; total?: number }> {
  return callRuntimeRpc(target, 'events.log.list', filter)
}

export function getZtcEventTrace(
  correlationId: string,
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ trace: ZtcEventTrace }> {
  return callRuntimeRpc(target, 'events.trace.get', { correlationId })
}

export function replayZtcEvent(
  eventId: string,
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }> {
  return callRuntimeRpc(target, 'events.replay', { eventId })
}

export function getZtcWebhookStatus(
  revealToken = false,
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ webhook: ZtcLocalWebhookStatus }> {
  return callRuntimeRpc(target, 'events.webhook.status', { revealToken })
}

export function configureZtcWebhook(
  params: { enabled: boolean; port?: number; rotateToken?: boolean },
  target: ZtcEventsRpcTarget = defaultTarget()
): Promise<{ webhook: ZtcLocalWebhookStatus }> {
  return callRuntimeRpc(target, 'events.webhook.set', params)
}

export function useZtcEventsData(options?: {
  hostId?: ExecutionHostId
  target?: ZtcEventsRpcTarget
  enabled?: boolean
}): {
  rules: ZtcEventRule[]
  events: ZtcEventEnvelope[]
  totalEvents?: number
  webhook: ZtcLocalWebhookStatus | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
} {
  const t = useTranslate()
  const hostId = options?.hostId ?? ownBotHost().hostId
  const enabled = options?.enabled !== false
  const rawTarget = options?.target ?? defaultTarget()
  const envId = rawTarget.kind === 'environment' ? rawTarget.environmentId : null
  const target = useMemo<ZtcEventsRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const [rules, setRules] = useState<ZtcEventRule[]>([])
  const [log, setLog] = useState<{ events: ZtcEventEnvelope[]; total?: number }>({ events: [] })
  const [webhook, setWebhook] = useState<ZtcLocalWebhookStatus | null>(null)
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)
  const scope = JSON.stringify([hostId, envId])
  const stateKey = enabled ? scope : null
  const [previousStateKey, setPreviousStateKey] = useState(stateKey)
  if (previousStateKey !== stateKey) {
    setPreviousStateKey(stateKey)
    setRules([])
    setLog({ events: [] })
    setWebhook(null)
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
          const [rulesRes, logRes, webhookRes] = await Promise.all([
            listZtcEventRules(target),
            listZtcEventLog({ limit: 50 }, target),
            getZtcWebhookStatus(false, target)
          ])
          if (seq !== seqRef.current || activeScope.current !== scope) {
            return
          }
          setRules(rulesRes.rules)
          setLog(logRes)
          setWebhook(webhookRes.webhook)
          setError(null)
        } catch (err) {
          if (seq !== seqRef.current || activeScope.current !== scope) {
            return
          }
          setError(
            err instanceof Error
              ? err.message
              : t('ztc.events.loadFailed', 'Failed to load event engine state.')
          )
        }
      },
      () => {
        if (seq === seqRef.current && activeScope.current === scope) {
          setLoading(false)
        }
      }
    )
  }, [enabled, scope, t, target])

  useEffect(() => {
    if (!enabled) {
      setLoading(false)
      return undefined
    }
    void refresh()
    return onBotsChanged(() => void refresh(), hostId, { kinds: ['events'] })
  }, [enabled, hostId, refresh])

  return { rules, events: log.events, totalEvents: log.total, webhook, loading, error, refresh }
}
