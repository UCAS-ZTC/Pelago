// Accessible collapsible group toggle for folded finished-task chats across sidebar and chats panel.
import type React from 'react'
import { useId, useRef } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export function FinishedTaskChatsToggle({
  count,
  open,
  controlsId,
  onToggle,
  variant = 'panel',
  expandedContainsFocus,
  dataAttr = 'data-finished-tasks-toggle'
}: {
  count: number
  open: boolean
  controlsId: string
  onToggle: () => void
  variant?: 'panel' | 'sidebar'
  /** Returns true when focus is currently inside the expanded finished-task list so collapse returns focus here. */
  expandedContainsFocus?: () => boolean
  dataAttr?: string
}): React.JSX.Element {
  const t = useTranslate()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const label = t('bots.chats.finishedTasksGroup', 'Finished tasks ({{count}})', { count })

  const handleClick = (): void => {
    if (open && expandedContainsFocus?.()) {
      buttonRef.current?.focus()
    }
    onToggle()
  }

  return (
    <div
      className={cn(
        'flex min-w-0 items-center',
        variant === 'panel' ? 'mt-1.5 border-t border-border/60 pt-1.5' : 'pt-0.5 pr-2 pl-1'
      )}
    >
      <button
        ref={buttonRef}
        type="button"
        {...{ [dataAttr]: '' }}
        aria-expanded={open}
        aria-controls={controlsId}
        className={cn(
          'flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md text-left text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
          variant === 'panel' ? 'px-2 py-1 text-xs font-medium' : 'py-0.5 pr-1 text-2xs'
        )}
        onClick={handleClick}
      >
        <ChevronRight
          className={cn(
            'shrink-0 transition-transform duration-150',
            variant === 'panel' ? 'size-3.5' : 'size-3',
            open && 'rotate-90'
          )}
          aria-hidden
        />
        <span className="min-w-0 truncate">{label}</span>
      </button>
    </div>
  )
}

/** Collapsible finished-task toggle paired with its accessible region, restoring focus on collapse. */
export function FinishedTaskChatsSection({
  count,
  open,
  onToggle,
  variant = 'panel',
  toggleDataAttr,
  listDataAttr = 'data-finished-tasks-list',
  listClassName,
  children
}: {
  count: number
  open: boolean
  onToggle: () => void
  variant?: 'panel' | 'sidebar'
  toggleDataAttr?: string
  listDataAttr?: string
  listClassName?: string
  children: React.ReactNode
}): React.JSX.Element | null {
  const t = useTranslate()
  const listId = useId()
  const listRef = useRef<HTMLDivElement>(null)
  if (count === 0) {
    return null
  }
  return (
    <>
      <FinishedTaskChatsToggle
        count={count}
        open={open}
        controlsId={listId}
        onToggle={onToggle}
        variant={variant}
        dataAttr={toggleDataAttr}
        expandedContainsFocus={() =>
          Boolean(document.activeElement && listRef.current?.contains(document.activeElement))
        }
      />
      {open ? (
        <div
          ref={listRef}
          id={listId}
          role="region"
          aria-label={t('bots.chats.finishedTasksListAria', 'Finished task chats')}
          {...{ [listDataAttr]: '' }}
          className={cn('flex flex-col', listClassName)}
        >
          {children}
        </div>
      ) : null}
    </>
  )
}
