import { useEffect, useRef } from 'react'
import { markPelagoApprovalSeen } from './pelago-approval-alert'

/** Marks an approval as seen once its card is really in view: not in a hidden tab, scrolled away, or minimized. */
export function useMarkApprovalSeen(approvalId: string): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ref.current) {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          markPelagoApprovalSeen(approvalId)
        }
      },
      { threshold: 0.3 }
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [approvalId])
  return ref
}
