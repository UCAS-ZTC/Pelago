// Text of a few lines; the rest opens on demand.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

const FOLDED_CHARS = 120
const FOLDED_LINES = 3

export function PelagoFoldedText({
  text,
  className
}: {
  text: string
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const long = text.length > FOLDED_CHARS || text.split('\n').length > FOLDED_LINES
  return (
    <div className={cn('min-w-0', className)}>
      <p
        className={cn(
          'whitespace-pre-wrap [overflow-wrap:anywhere]',
          long && !open && 'line-clamp-3'
        )}
      >
        {text}
      </p>
      {long ? (
        <Button
          type="button"
          size="inlineText"
          variant="link-muted"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open
            ? t('pelago.workflows.showLess', 'Show less')
            : t('pelago.workflows.showAll', 'Show all of it')}
        </Button>
      ) : null}
    </div>
  )
}
