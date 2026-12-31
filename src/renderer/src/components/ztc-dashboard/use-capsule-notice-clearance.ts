// Lifts toasts and notification cards above the capsule where they would lie on its send button.
import { useEffect, type RefObject } from 'react'
import { setNotificationCardLayoutVar } from '@/lib/notifications/notification-card-layout-vars'
import { NOTIFICATION_PAGE_CLEARANCE_VAR } from '@/lib/notifications/notification-card-stack-height'

/** The toaster's width, its distance from the window's edge, and a little air. */
const NOTICE_COLUMN_PX = 416 + 16 + 8
/** Notices start this low; a capsule dragged higher up is not in their way. */
const NOTICE_REACH_PX = 160
const GAP_PX = 8

export function capsuleNoticeClearance(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'right' | 'width'>,
  viewport: { width: number; height: number }
): number | null {
  if (
    rect.width === 0 ||
    rect.right <= viewport.width - NOTICE_COLUMN_PX ||
    viewport.height - rect.bottom > NOTICE_REACH_PX
  ) {
    return null
  }
  return Math.ceil(viewport.height - rect.top + GAP_PX)
}

/** `place` is anything that changes when the capsule moves. */
export function useCapsuleNoticeClearance(ref: RefObject<HTMLElement | null>, place: string): void {
  useEffect(() => {
    const element = ref.current
    if (!element) {
      return
    }
    const update = (): void => {
      const clearance = capsuleNoticeClearance(element.getBoundingClientRect(), {
        width: window.innerWidth,
        height: window.innerHeight
      })
      setNotificationCardLayoutVar(
        NOTIFICATION_PAGE_CLEARANCE_VAR,
        clearance === null ? null : `${clearance}px`
      )
    }
    update()
    window.addEventListener('resize', update)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    return () => {
      window.removeEventListener('resize', update)
      observer?.disconnect()
      setNotificationCardLayoutVar(NOTIFICATION_PAGE_CLEARANCE_VAR, null)
    }
  }, [place, ref])
}
