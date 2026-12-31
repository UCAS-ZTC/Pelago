// Guards high-impact confirmation and approval buttons against accidental clicks without
// locking out intentional clicks during streaming chat updates or breaking keyboard focus order.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ACTION_SETTLE_GUARD_MS,
  ACTION_SHIFT_POINTER_MIN_MS,
  attachActionSettleGuardObservers,
  findButtonAtPointer,
  isPointerCurrentlyOnButton,
  readElementPoint,
  USER_SCROLL_IDLE_MS,
  type ElementRectPoint,
  type PointerPosition
} from './action-settle-guard-helpers'

export { ACTION_SETTLE_GUARD_MS, ACTION_SHIFT_POINTER_MIN_MS }

export type ActionSettleGuardOptions = {
  /** Re-arms the appear settle window whenever this identity changes (e.g. proposalId or pipelineId:revision). */
  resetKey: string
  /** Settle delay in ms (default 700). */
  delayMs?: number
  /** Disable guarding when the control is already inactive or offline. */
  enabled?: boolean
}

export type ActionSettleGuard = {
  containerRef: (node: HTMLElement | null) => void
  /** True during initial 700ms appearance settle or while showing brief blocked-click dim feedback. */
  guarded: boolean
  /** True briefly (<= 700ms) right after an activation is intercepted, so UI shows non-silent feedback. */
  blockedFeedback: boolean
  isGuarded: () => boolean
  guardClick: <
    E extends {
      preventDefault: () => void
      stopPropagation: () => void
      currentTarget?: EventTarget | null
      detail?: number
      clientX?: number
      clientY?: number
    }
  >(
    handler: (event: E) => void
  ) => (event: E) => void
  guardKeyDown: (event: {
    key: string
    currentTarget?: EventTarget | null
    preventDefault: () => void
    stopPropagation: () => void
  }) => void
}

export function useActionSettleGuard({
  resetKey,
  delayMs = ACTION_SETTLE_GUARD_MS,
  enabled = true
}: ActionSettleGuardOptions): ActionSettleGuard {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [appearGuarded, setAppearGuarded] = useState<boolean>(enabled && delayMs > 0)
  const [blockedFeedback, setBlockedFeedback] = useState<boolean>(false)

  const appearUntilRef = useRef<number>(enabled && delayMs > 0 ? Number.POSITIVE_INFINITY : 0)
  const appearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const shiftWindowStartRef = useRef<number>(0)
  const shiftUntilRef = useRef<number>(0)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const anchorPointRef = useRef<ElementRectPoint | null>(null)
  const pointerMovedSinceShiftRef = useRef<boolean>(false)
  const lastPointerPosRef = useRef<PointerPosition | null>(null)
  const pointerOverButtonRef = useRef<HTMLElement | null>(null)
  const lastPointerTypeRef = useRef<string>('mouse')
  const focusedBeforeShiftRef = useRef<HTMLElement | null>(null)
  const userScrollingRef = useRef<boolean>(false)
  const userScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimers = useCallback((): void => {
    for (const ref of [appearTimerRef, feedbackTimerRef, userScrollTimerRef]) {
      if (ref.current !== null) {
        clearTimeout(ref.current)
        ref.current = null
      }
    }
  }, [])

  const flashBlockedFeedback = useCallback(
    (remainingMs: number): void => {
      if (feedbackTimerRef.current !== null) {
        clearTimeout(feedbackTimerRef.current)
      }
      setBlockedFeedback(true)
      const duration = Math.min(Math.max(250, remainingMs), delayMs)
      feedbackTimerRef.current = setTimeout(() => {
        feedbackTimerRef.current = null
        setBlockedFeedback(false)
      }, duration)
    },
    [delayMs]
  )

  const armAppear = useCallback((): void => {
    if (appearTimerRef.current !== null) {
      clearTimeout(appearTimerRef.current)
      appearTimerRef.current = null
    }
    if (!enabled || delayMs <= 0) {
      appearUntilRef.current = 0
      shiftUntilRef.current = 0
      setAppearGuarded(false)
      setBlockedFeedback(false)
      return
    }
    appearUntilRef.current = Date.now() + delayMs
    setAppearGuarded(true)
    appearTimerRef.current = setTimeout(() => {
      appearTimerRef.current = null
      // Not checked against the clock: a timer may fire a millisecond early, and no other would come to free the button.
      appearUntilRef.current = 0
      setAppearGuarded(false)
    }, delayMs)
  }, [delayMs, enabled])

  const recordSignificantShift = useCallback(
    (container: HTMLElement): void => {
      if (!enabled || delayMs <= 0) {
        return
      }
      const now = Date.now()
      const activeEl =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      const inActiveShift = now < shiftUntilRef.current
      if (!inActiveShift) {
        focusedBeforeShiftRef.current = activeEl && container.contains(activeEl) ? activeEl : null
      }
      // Keep the intentional pointer window alive during continuous streaming once the user has
      // already steered onto a button; reset if the pointer was stationary or off the card.
      if (!inActiveShift || !pointerMovedSinceShiftRef.current || pointerOverButtonRef.current === null) {
        shiftWindowStartRef.current = now
        pointerMovedSinceShiftRef.current = false
      }
      shiftUntilRef.current = now + delayMs
    },
    [delayMs, enabled]
  )

  useEffect(() => {
    armAppear()
    return clearTimers
  }, [armAppear, clearTimers, resetKey])

  useEffect(() => {
    if (!enabled || delayMs <= 0 || !element) {
      return undefined
    }
    return attachActionSettleGuardObservers({
      element,
      isUserScrolling: () => userScrollingRef.current,
      markUserScrolling: () => {
        userScrollingRef.current = true
        if (userScrollTimerRef.current !== null) {
          clearTimeout(userScrollTimerRef.current)
        }
        userScrollTimerRef.current = setTimeout(() => {
          userScrollTimerRef.current = null
          userScrollingRef.current = false
          anchorPointRef.current = readElementPoint(element)
        }, USER_SCROLL_IDLE_MS)
      },
      onSignificantShift: () => recordSignificantShift(element),
      onViewportEnter: armAppear,
      onPointerMove: (event) => {
        const pe = event as Partial<PointerEvent>
        const pType = pe.pointerType ?? 'mouse'
        if (pType === 'touch') {
          lastPointerTypeRef.current = 'touch'
          return
        }
        lastPointerTypeRef.current = pType
        const clientX = typeof pe.clientX === 'number' ? pe.clientX : 0
        const clientY = typeof pe.clientY === 'number' ? pe.clientY : 0
        const hasCoords = clientX !== 0 || clientY !== 0
        lastPointerPosRef.current = { x: clientX, y: clientY, hasCoords }
        pointerOverButtonRef.current = findButtonAtPointer(
          element,
          event.target,
          clientX,
          clientY,
          hasCoords
        )
        if (Date.now() < shiftUntilRef.current && pointerOverButtonRef.current !== null) {
          pointerMovedSinceShiftRef.current = true
        }
      },
      onPointerDownDoc: (event) => {
        const pe = event as Partial<PointerEvent>
        if (pe.pointerType) {
          lastPointerTypeRef.current = pe.pointerType
        }
      },
      onTouchStart: () => {
        lastPointerTypeRef.current = 'touch'
      },
      onFocusOut: () => {
        focusedBeforeShiftRef.current = null
      },
      getAnchor: () => anchorPointRef.current,
      setAnchor: (pt) => {
        anchorPointRef.current = pt
      }
    })
  }, [armAppear, delayMs, element, enabled, recordSignificantShift])

  const isGuarded = useCallback((): boolean => {
    if (!enabled || delayMs <= 0) {
      return false
    }
    const now = Date.now()
    return now < appearUntilRef.current || now < shiftUntilRef.current
  }, [delayMs, enabled])

  const guardClick = useCallback(
    <
      E extends {
        preventDefault: () => void
        stopPropagation: () => void
        currentTarget?: EventTarget | null
        detail?: number
        clientX?: number
        clientY?: number
      }
    >(
      handler: (event: E) => void
    ) =>
      (event: E): void => {
        if (!enabled || delayMs <= 0) {
          handler(event)
          return
        }
        const now = Date.now()
        if (now < appearUntilRef.current) {
          event.preventDefault()
          event.stopPropagation()
          flashBlockedFeedback(appearUntilRef.current - now)
          return
        }
        if (now < shiftUntilRef.current) {
          const buttonEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
          const isKeyboardActivation =
            event.detail === 0 &&
            typeof document !== 'undefined' &&
            buttonEl !== null &&
            document.activeElement === buttonEl &&
            focusedBeforeShiftRef.current === buttonEl
          const intentionalPointerClick =
            lastPointerTypeRef.current !== 'touch' &&
            pointerMovedSinceShiftRef.current &&
            now - shiftWindowStartRef.current >= ACTION_SHIFT_POINTER_MIN_MS &&
            isPointerCurrentlyOnButton(
              buttonEl,
              event,
              lastPointerPosRef.current,
              pointerOverButtonRef.current
            )
          if (!isKeyboardActivation && !intentionalPointerClick) {
            event.preventDefault()
            event.stopPropagation()
            flashBlockedFeedback(shiftUntilRef.current - now)
            return
          }
        }
        handler(event)
      },
    [delayMs, enabled, flashBlockedFeedback]
  )

  const guardKeyDown = useCallback(
    (event: {
      key: string
      currentTarget?: EventTarget | null
      preventDefault: () => void
      stopPropagation: () => void
    }): void => {
      if ((event.key !== 'Enter' && event.key !== ' ') || !enabled || delayMs <= 0) {
        return
      }
      const now = Date.now()
      if (now < appearUntilRef.current) {
        event.preventDefault()
        event.stopPropagation()
        flashBlockedFeedback(appearUntilRef.current - now)
        return
      }
      if (now < shiftUntilRef.current) {
        const buttonEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
        const hadFocusBeforeShift =
          buttonEl !== null &&
          focusedBeforeShiftRef.current === buttonEl &&
          typeof document !== 'undefined' &&
          document.activeElement === buttonEl
        if (!hadFocusBeforeShift) {
          event.preventDefault()
          event.stopPropagation()
          flashBlockedFeedback(shiftUntilRef.current - now)
        }
      }
    },
    [delayMs, enabled, flashBlockedFeedback]
  )

  return {
    containerRef: setElement,
    guarded: appearGuarded || blockedFeedback,
    blockedFeedback,
    isGuarded,
    guardClick,
    guardKeyDown
  }
}
