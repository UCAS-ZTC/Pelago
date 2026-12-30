// Guards high-impact confirmation and approval buttons for 1s after mount, viewport entry, or scroll/layout shift
// without removing the buttons from keyboard Tab focus order.
import { useCallback, useEffect, useRef, useState } from 'react'

export const ACTION_SETTLE_GUARD_MS = 1_000
const SHIFT_THRESHOLD_PX = 1

export type ActionSettleGuardOptions = {
  /** Re-arms the settle window whenever this identity changes (e.g. proposalId or pipelineId:revision). */
  resetKey: string
  /** Settle delay in ms (default 1000). */
  delayMs?: number
  /** Disable guarding when the control is already inactive or offline. */
  enabled?: boolean
}

export type ActionSettleGuard = {
  /** Attach to the card or action container to watch scroll, viewport entry, and position shifts. */
  containerRef: (node: HTMLElement | null) => void
  /** True while clicks and Enter/Space activations are held back. */
  guarded: boolean
  /** Live synchronous check safe inside click/keydown handlers on the exact tick of a shift. */
  isGuarded: () => boolean
  /** Wraps a click handler so clicks during the settle window are ignored. */
  guardClick: <E extends { preventDefault: () => void; stopPropagation: () => void }>(
    handler: (event: E) => void
  ) => (event: E) => void
  /** Blocks Enter and Space keyboard activations during the settle window while preserving focus/Tab. */
  guardKeyDown: (event: {
    key: string
    preventDefault: () => void
    stopPropagation: () => void
  }) => void
}

function findScrollContainer(el: HTMLElement): HTMLElement | null {
  const chatScroll = el.closest('[data-native-chat-scroll]')
  if (chatScroll instanceof HTMLElement) {
    return chatScroll
  }
  let cur = el.parentElement
  while (cur) {
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(cur) : null
    if (style && /(?:auto|scroll)/.test(`${style.overflowY} ${style.overflowX}`)) {
      return cur
    }
    cur = cur.parentElement
  }
  return null
}

function readRect(el: HTMLElement): { top: number; left: number } {
  const rect = el.getBoundingClientRect()
  return { top: rect.top, left: rect.left }
}

export function useActionSettleGuard({
  resetKey,
  delayMs = ACTION_SETTLE_GUARD_MS,
  enabled = true
}: ActionSettleGuardOptions): ActionSettleGuard {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [guarded, setGuarded] = useState<boolean>(enabled && delayMs > 0)
  const untilRef = useRef<number>(enabled && delayMs > 0 ? Number.POSITIVE_INFINITY : 0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastRectRef = useRef<{ top: number; left: number } | null>(null)

  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const arm = useCallback((): void => {
    clearTimer()
    if (!enabled || delayMs <= 0) {
      untilRef.current = 0
      setGuarded(false)
      return
    }
    const deadline = Date.now() + delayMs
    untilRef.current = deadline
    setGuarded(true)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      if (Date.now() >= untilRef.current) {
        untilRef.current = 0
        setGuarded(false)
      }
    }, delayMs)
  }, [clearTimer, delayMs, enabled])

  useEffect(() => {
    arm()
    return clearTimer
  }, [arm, clearTimer, resetKey])

  useEffect(() => {
    if (!enabled || delayMs <= 0 || !element) {
      return undefined
    }
    lastRectRef.current = readRect(element)

    const checkPositionShift = (): void => {
      const next = readRect(element)
      const prev = lastRectRef.current
      lastRectRef.current = next
      if (
        prev &&
        (Math.abs(next.top - prev.top) > SHIFT_THRESHOLD_PX ||
          Math.abs(next.left - prev.left) > SHIFT_THRESHOLD_PX)
      ) {
        arm()
      }
    }

    const onScroll = (): void => {
      lastRectRef.current = readRect(element)
      arm()
    }

    const scrollHost = findScrollContainer(element)
    scrollHost?.addEventListener('scroll', onScroll, { passive: true })

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(checkPositionShift)
      resizeObserver.observe(element)
      if (scrollHost) {
        resizeObserver.observe(scrollHost)
      }
      if (element.parentElement && element.parentElement !== scrollHost) {
        resizeObserver.observe(element.parentElement)
      }
    }

    let wasVisible: boolean | null = null
    let intersectionObserver: IntersectionObserver | null = null
    if (typeof IntersectionObserver === 'function') {
      intersectionObserver = new IntersectionObserver((entries) => {
        const visible = entries.some((entry) => entry.isIntersecting)
        if (visible && wasVisible === false) {
          lastRectRef.current = readRect(element)
          arm()
        }
        wasVisible = visible
      })
      intersectionObserver.observe(element)
    }

    return () => {
      scrollHost?.removeEventListener('scroll', onScroll)
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
    }
  }, [arm, delayMs, element, enabled])

  const isGuarded = useCallback((): boolean => {
    if (!enabled || delayMs <= 0) {
      return false
    }
    return Date.now() < untilRef.current
  }, [delayMs, enabled])

  const guardClick = useCallback(
    <E extends { preventDefault: () => void; stopPropagation: () => void }>(
      handler: (event: E) => void
    ) =>
      (event: E): void => {
        if (isGuarded()) {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        handler(event)
      },
    [isGuarded]
  )

  const guardKeyDown = useCallback(
    (event: { key: string; preventDefault: () => void; stopPropagation: () => void }): void => {
      if ((event.key === 'Enter' || event.key === ' ') && isGuarded()) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
    [isGuarded]
  )

  return {
    containerRef: setElement,
    guarded,
    isGuarded,
    guardClick,
    guardKeyDown
  }
}
