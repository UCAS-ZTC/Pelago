// Text of a few lines; the rest opens on demand.
import { useState } from 'react'
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { botChatPreviewText } from '../../../../shared/bots/bot-chat-preview-text'

const FOLDED_CHARS = 120
const FOLDED_LINES = 3

export function PelagoFoldedText({
  text,
  className,
  formatted = false
}: {
  text: string
  className?: string
  /** An employee's answer with headings, lists and tables; folded, it is shown as plain words. */
  formatted?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const long = text.length > FOLDED_CHARS || text.split('\n').length > FOLDED_LINES
  return (
    <div className={cn('min-w-0', className)}>
      {formatted && (open || !long) ? (
        <CommentMarkdown content={text} className="min-w-0 break-words" />
      ) : (
        <p
          className={cn(
            'whitespace-pre-wrap [overflow-wrap:anywhere]',
            long && !open && 'line-clamp-3'
          )}
        >
          {formatted ? botChatPreviewText(text) || text : text}
        </p>
      )}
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
