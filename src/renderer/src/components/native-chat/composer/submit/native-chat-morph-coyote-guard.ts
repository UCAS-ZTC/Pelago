import { useCallback, useEffect, useRef, useState } from 'react'

/** Grace window blocking pointer clicks after Stop morphs into Send at turn completion. */
export const STOP_TO_SEND_CLICK_GUARD_MS = 350

/** Grace window blocking keyboard Enter after Stop morphs into Send at turn completion. */
export const STOP_TO_SEND_ENTER_GUARD_MS = 500

export type MorphCoyoteSubmitSource = 'pointer' | 'keyboard'

/** Returns the coyote-time guard window in milliseconds for the given submission source. */
export function morphCoyoteWindowMs(source: MorphCoyoteSubmitSource): number {
  return source === 'keyboard' ? STOP_TO_SEND_ENTER_GUARD_MS : STOP_TO_SEND_CLICK_GUARD_MS
}

/** Pure check: whether a submission at `now` falls inside the post-turn-end morph guard window. */
export function isMorphCoyoteGuarded(
  morphEndedAt: number | null,
  source: MorphCoyoteSubmitSource,
  now: number = Date.now()
): boolean {
  if (morphEndedAt === null) {
    return false
  }
  const elapsed = now - morphEndedAt
  return elapsed >= 0 && elapsed < morphCoyoteWindowMs(source)
}

export type NativeChatMorphCoyoteGuard = {
  /** True while the 350ms pointer click grace window is active (useful for data attributes/a11y). */
  pointerGuarded: boolean
  /** Synchronous check called inside click/Enter handlers so same-frame events are blocked reliably. */
  shouldBlock: (source: MorphCoyoteSubmitSource, now?: number) => boolean
  /** Clears any active guard window (e.g. when switching scope or starting a new turn). */
  reset: () => void
}

/**
 * Arms a brief coyote-time guard (350ms click / 500ms Enter) whenever an active turn finishes
 * (`isWorking: true -> false`) and the primary action morphs from Stop to Send.
 */
export function useNativeChatMorphCoyoteGuard(
  isWorking: boolean,
  scopeKey?: string,
  transitionReason?: string
): NativeChatMorphCoyoteGuard {
  const prevRef = useRef<{ isWorking: boolean; scopeKey: string | undefined }>({
    isWorking,
    scopeKey
  })
  const morphEndedAtRef = useRef<number | null>(null)
  const [pointerGuarded, setPointerGuarded] = useState(false)

  useEffect(() => {
    const prev = prevRef.current
    const scopeChanged = prev.scopeKey !== scopeKey
    prevRef.current = { isWorking, scopeKey }

    // Bare `reason: 'reset'` syncs are state replacements, never turn-completion transitions.
    if (scopeChanged || isWorking || transitionReason === 'reset') {
      morphEndedAtRef.current = null
      setPointerGuarded(false)
      return
    }

    if (prev.isWorking && !isWorking) {
      morphEndedAtRef.current = Date.now()
      setPointerGuarded(true)
      const timer = window.setTimeout(() => {
        setPointerGuarded(false)
      }, STOP_TO_SEND_CLICK_GUARD_MS)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [isWorking, scopeKey, transitionReason])

  const shouldBlock = useCallback(
    (source: MorphCoyoteSubmitSource, now: number = Date.now()): boolean => {
      if (isWorking) {
        return false
      }
      const guarded = isMorphCoyoteGuarded(morphEndedAtRef.current, source, now)
      if (!guarded && morphEndedAtRef.current !== null) {
        const maxWindow = Math.max(STOP_TO_SEND_CLICK_GUARD_MS, STOP_TO_SEND_ENTER_GUARD_MS)
        if (now - morphEndedAtRef.current >= maxWindow) {
          morphEndedAtRef.current = null
        }
      }
      return guarded
    },
    [isWorking]
  )

  const reset = useCallback(() => {
    morphEndedAtRef.current = null
    setPointerGuarded(false)
  }, [])

  return { pointerGuarded, shouldBlock, reset }
}
