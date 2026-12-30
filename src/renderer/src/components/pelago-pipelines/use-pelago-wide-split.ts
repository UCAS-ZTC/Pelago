// Whether the workflow page has room for the runs beside the workflows.
import { useEffect, useRef, useState } from 'react'

const WIDE_SPLIT_PX = 896

export function usePelagoWideSplit(onWide: () => void, remeasure: unknown) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [isWide, setIsWide] = useState(true)
  const isWideRef = useRef(true)
  const becameWide = useRef(onWide)
  useEffect(() => {
    becameWide.current = onWide
  }, [onWide])
  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') {
      return
    }
    const update = (width: number) => {
      const nextWide = width >= WIDE_SPLIT_PX
      isWideRef.current = nextWide
      setIsWide(nextWide)
      if (nextWide) {
        becameWide.current()
      }
    }
    update(el.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) {
        update(entry.contentRect.width)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [remeasure])
  return { containerRef, isWide, isWideRef }
}
