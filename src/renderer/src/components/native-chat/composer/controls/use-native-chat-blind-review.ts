import { useCallback, useEffect, useState } from 'react'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store'
import type { SessionOptionsSurface } from '../../../../../../shared/native-chat/input/native-chat-session-options'

// Module-level cache keyed by scope/session so remounting or switching tabs preserves per-session choice.
const blindReviewOverrideByScope = new Map<string, boolean>()

export function resetBlindReviewUiOverrides(): void {
  blindReviewOverrideByScope.clear()
}

export function useNativeChatBlindReview({
  scopeKey,
  sessionId,
  terminalId,
  sessionOptionsSurface
}: {
  scopeKey: string
  sessionId?: string | null
  terminalId?: string | null
  sessionOptionsSurface: SessionOptionsSurface | null
}): { enabled: boolean; onToggle: (next: boolean) => void } {
  const globalDefault = useAppStore((state) => state.settings?.blindReviewMode === true)
  const effectiveKey = (sessionId || terminalId || scopeKey || 'default').trim() || 'default'

  const [override, setOverride] = useState<boolean | undefined>(() =>
    blindReviewOverrideByScope.has(effectiveKey)
      ? blindReviewOverrideByScope.get(effectiveKey)
      : blindReviewOverrideByScope.get(scopeKey)
  )

  useEffect(() => {
    let cancelled = false
    const cached = blindReviewOverrideByScope.has(effectiveKey)
      ? blindReviewOverrideByScope.get(effectiveKey)
      : blindReviewOverrideByScope.get(scopeKey)
    setOverride(cached)
    void callRuntimeRpc(ownBotHost().target, 'agentSession.getBlindReview', {
      sessionKey: effectiveKey
    })
      .then((res) => {
        if (cancelled) {
          return
        }
        const payload = res as { enabled?: boolean } | null | undefined
        if (payload?.enabled === true) {
          blindReviewOverrideByScope.set(effectiveKey, true)
          blindReviewOverrideByScope.set(scopeKey, true)
          setOverride(true)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [effectiveKey, scopeKey])

  const onToggle = useCallback(
    (next: boolean) => {
      blindReviewOverrideByScope.set(effectiveKey, next)
      blindReviewOverrideByScope.set(scopeKey, next)
      setOverride(next)
      // Persist to main-process session blind-review registry for both structured and PTY sessions.
      const keys = new Set<string>([effectiveKey])
      if (sessionId) {
        keys.add(sessionId)
      }
      if (terminalId) {
        keys.add(terminalId)
      }
      for (const key of keys) {
        void callRuntimeRpc(ownBotHost().target, 'agentSession.setBlindReview', {
          sessionKey: key,
          enabled: next
        }).catch(() => undefined)
      }
      // Also persist into structured session options so PelagoDirect turns & reloads remember the toggle.
      if (sessionId && sessionOptionsSurface) {
        void sessionOptionsSurface.setOption('blindReviewMode', next ? 'true' : 'false').catch(() => undefined)
      }
    },
    [effectiveKey, scopeKey, sessionId, terminalId, sessionOptionsSurface]
  )

  return {
    enabled: override !== undefined ? override : globalDefault,
    onToggle
  }
}
