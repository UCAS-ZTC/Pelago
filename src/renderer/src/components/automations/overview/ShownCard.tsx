// Brings one card of a list into view and marks it for a moment, after another page asked for it.
import { useEffect, useRef } from 'react'
import { cn } from '@/lib/class-names'

const MARKED_MS = 2_500

export function ShownCard({
  shown,
  onSeen,
  children
}: {
  shown: boolean
  onSeen: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const card = useRef<HTMLDivElement>(null)
  const seen = useRef(onSeen)
  useEffect(() => {
    seen.current = onSeen
  }, [onSeen])
  useEffect(() => {
    if (!shown) {
      return undefined
    }
    card.current?.scrollIntoView({ block: 'center' })
    const timer = setTimeout(() => seen.current(), MARKED_MS)
    return () => clearTimeout(timer)
  }, [shown])
  return (
    <div
      ref={card}
      data-shown-card={shown ? '' : undefined}
      className={cn('rounded-xl', shown && 'ring-2 ring-primary/60 ring-offset-2 ring-offset-background')}
    >
      {children}
    </div>
  )
}
