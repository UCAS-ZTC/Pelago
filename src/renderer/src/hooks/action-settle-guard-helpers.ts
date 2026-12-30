// Pure DOM geometry, pointer-targeting, and event-listener helpers for `useActionSettleGuard`.

export const ACTION_SETTLE_GUARD_MS = 700
export const ACTION_SHIFT_POINTER_MIN_MS = 250
export const DEFAULT_HALF_BUTTON_HEIGHT_PX = 16
export const USER_SCROLL_IDLE_MS = 180

export type ElementRectPoint = { top: number; left: number }
export type PointerPosition = { x: number; y: number; hasCoords: boolean }

export function findActionGuardScrollContainer(el: HTMLElement): HTMLElement | null {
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

export function readElementPoint(el: HTMLElement): ElementRectPoint {
  const rect = el.getBoundingClientRect()
  return { top: rect.top, left: rect.left }
}

/** Half the height of a guarded button inside `el`, falling back to 16px when unmeasured (e.g. happy-dom). */
export function halfButtonHeightPx(el: HTMLElement): number {
  const btn = el.querySelector('button')
  const height = btn ? btn.getBoundingClientRect().height : 0
  return height > 0 ? Math.max(1, height / 2) : DEFAULT_HALF_BUTTON_HEIGHT_PX
}

export function exceededShiftThreshold(
  prev: ElementRectPoint | null,
  next: ElementRectPoint,
  thresholdPx: number
): boolean {
  if (!prev) {
    return false
  }
  return Math.abs(next.top - prev.top) > thresholdPx || Math.abs(next.left - prev.left) > thresholdPx
}

/** Resolves the guarded button under a pointer move, checking both DOM target and live bounding boxes. */
export function findButtonAtPointer(
  container: HTMLElement,
  target: EventTarget | null,
  x: number,
  y: number,
  hasCoords: boolean
): HTMLElement | null {
  if (target instanceof HTMLElement && container.contains(target)) {
    const closest = target.closest('button')
    if (closest instanceof HTMLElement) {
      return closest
    }
  }
  if (!hasCoords) {
    return null
  }
  for (const btn of container.querySelectorAll('button')) {
    const r = btn.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return btn
    }
  }
  return null
}

/** Checks whether the pointer currently rests on `buttonEl`, honoring real rects when available and target fallback in happy-dom. */
export function isPointerCurrentlyOnButton(
  buttonEl: HTMLElement | null,
  event: { clientX?: number; clientY?: number },
  lastPointer: PointerPosition | null,
  pointerOverButton: HTMLElement | null
): boolean {
  if (!buttonEl) {
    return false
  }
  const rect = buttonEl.getBoundingClientRect()
  const hasRealBox = rect.width > 0 && rect.height > 0
  const evHasCoords =
    typeof event.clientX === 'number' &&
    typeof event.clientY === 'number' &&
    (event.clientX !== 0 || event.clientY !== 0)
  if (hasRealBox) {
    const px = evHasCoords ? event.clientX! : lastPointer?.hasCoords ? lastPointer.x : null
    const py = evHasCoords ? event.clientY! : lastPointer?.hasCoords ? lastPointer.y : null
    if (px !== null && py !== null) {
      return px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom
    }
  }
  return pointerOverButton === buttonEl
}

function isScrollNavigationKey(key: string): boolean {
  return (
    key === 'PageUp' ||
    key === 'PageDown' ||
    key === 'Home' ||
    key === 'End' ||
    key === 'ArrowUp' ||
    key === 'ArrowDown'
  )
}

export type ActionGuardObserverBindings = {
  element: HTMLElement
  isUserScrolling: () => boolean
  markUserScrolling: () => void
  onSignificantShift: () => void
  onViewportEnter: () => void
  onPointerMove: (event: Event) => void
  onPointerDownDoc: (event: Event) => void
  onTouchStart: () => void
  onFocusOut: () => void
  getAnchor: () => ElementRectPoint | null
  setAnchor: (pt: ElementRectPoint) => void
}

/** Wires scroll, wheel/touch, ResizeObserver, IntersectionObserver, and pointer/focus listeners; returns cleanup fn. */
export function attachActionSettleGuardObservers(b: ActionGuardObserverBindings): () => void {
  const { element } = b
  b.setAnchor(readElementPoint(element))

  const checkCumulativeShift = (): void => {
    const next = readElementPoint(element)
    if (b.isUserScrolling()) {
      return
    }
    if (exceededShiftThreshold(b.getAnchor(), next, halfButtonHeightPx(element))) {
      b.setAnchor(next)
      b.onSignificantShift()
    }
  }

  const onScroll = (): void => {
    if (b.isUserScrolling()) {
      b.markUserScrolling()
      return
    }
    checkCumulativeShift()
  }

  const scrollHost = findActionGuardScrollContainer(element)
  const onScrollHostPointerDown = (event: PointerEvent): void => {
    b.onPointerDownDoc(event)
    if (event.target === scrollHost) {
      b.markUserScrolling()
    }
  }
  const onKeyDownScroll = (event: KeyboardEvent): void => {
    if (isScrollNavigationKey(event.key) && event.target === scrollHost) {
      b.markUserScrolling()
    }
  }

  scrollHost?.addEventListener('scroll', onScroll, { passive: true })
  scrollHost?.addEventListener('wheel', b.markUserScrolling, { passive: true })
  scrollHost?.addEventListener('touchmove', b.markUserScrolling, { passive: true })
  scrollHost?.addEventListener('pointerdown', onScrollHostPointerDown, { passive: true })
  scrollHost?.addEventListener('keydown', onKeyDownScroll, { passive: true })

  document.addEventListener('pointermove', b.onPointerMove, { passive: true })
  document.addEventListener('mousemove', b.onPointerMove, { passive: true })
  document.addEventListener('pointerdown', b.onPointerDownDoc, { passive: true })
  document.addEventListener('touchstart', b.onTouchStart, { passive: true })
  element.addEventListener('focusout', b.onFocusOut)

  let resizeObserver: ResizeObserver | null = null
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(checkCumulativeShift)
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
        b.setAnchor(readElementPoint(element))
        if (!b.isUserScrolling()) {
          b.onViewportEnter()
        }
      }
      wasVisible = visible
    })
    intersectionObserver.observe(element)
  }

  return () => {
    scrollHost?.removeEventListener('scroll', onScroll)
    scrollHost?.removeEventListener('wheel', b.markUserScrolling)
    scrollHost?.removeEventListener('touchmove', b.markUserScrolling)
    scrollHost?.removeEventListener('pointerdown', onScrollHostPointerDown)
    scrollHost?.removeEventListener('keydown', onKeyDownScroll)
    document.removeEventListener('pointermove', b.onPointerMove)
    document.removeEventListener('mousemove', b.onPointerMove)
    document.removeEventListener('pointerdown', b.onPointerDownDoc)
    document.removeEventListener('touchstart', b.onTouchStart)
    element.removeEventListener('focusout', b.onFocusOut)
    resizeObserver?.disconnect()
    intersectionObserver?.disconnect()
  }
}
