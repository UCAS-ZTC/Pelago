// Collapsible "Archived (N)" section at the bottom of BotChatsPanel with 20-item paging.
import type React from 'react'
import { useId, useRef, useState } from 'react'
import { Archive, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export const ARCHIVED_CHATS_PAGE_SIZE = 20

export function ArchivedChatsSection<T>({
  items,
  renderItem
}: {
  items: readonly T[]
  renderItem: (item: T) => React.ReactNode
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [shownCount, setShownCount] = useState(ARCHIVED_CHATS_PAGE_SIZE)
  const listId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  if (items.length === 0) {
    return null
  }

  const label = t('bots.chats.archivedGroup', 'Archived ({{count}})', { count: items.length })
  const visible = open ? items.slice(0, shownCount) : []
  const remaining = items.length - visible.length
  const nextBatch = Math.min(ARCHIVED_CHATS_PAGE_SIZE, remaining)

  const handleToggle = (): void => {
    if (open && document.activeElement && listRef.current?.contains(document.activeElement)) {
      buttonRef.current?.focus()
    }
    setOpen((prev) => !prev)
  }

  return (
    <div className="flex min-w-0 flex-col">
      <div className="mt-1.5 flex min-w-0 items-center border-t border-border/60 pt-1.5">
        <button
          ref={buttonRef}
          type="button"
          data-archived-chats-toggle=""
          aria-expanded={open}
          aria-controls={listId}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={handleToggle}
        >
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-150',
              open && 'rotate-90'
            )}
            aria-hidden
          />
          <Archive className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{label}</span>
        </button>
      </div>
      {open ? (
        <div
          ref={listRef}
          id={listId}
          role="region"
          aria-label={t('bots.chats.archivedListAria', 'Archived chats')}
          data-archived-chats-list=""
          className="flex flex-col"
        >
          {visible.map((item) => renderItem(item))}
          {remaining > 0 ? (
            <div className="px-2 py-1 text-xs text-muted-foreground">
              <Button
                type="button"
                variant="link"
                size="inlineText"
                data-archived-chats-show-more=""
                onClick={() => setShownCount((count) => count + ARCHIVED_CHATS_PAGE_SIZE)}
              >
                {remaining > ARCHIVED_CHATS_PAGE_SIZE
                  ? t('bots.chats.archivedShowMore', 'Show {{count}} more ({{remaining}} left)', {
                      count: nextBatch,
                      remaining
                    })
                  : t('bots.chats.archivedShowRemaining', 'Show {{count}} more', {
                      count: remaining
                    })}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
