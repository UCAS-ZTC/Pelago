// Collapsible per-task groups for folded routine scheduled & event-triggered run chats.
import type React from 'react'
import { useId, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { RoutineRunTaskGroup } from '../../../../shared/bots/bot-routine-run-chats'

function RoutineRunTaskGroupRow<T>({
  group,
  variant,
  listClassName,
  renderItem
}: {
  group: RoutineRunTaskGroup<T>
  variant: 'panel' | 'sidebar'
  listClassName?: string
  renderItem: (item: T) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const label = t('bots.chats.routineTaskGroup', '{{task}} ({{count}})', {
    task: group.taskName,
    count: group.items.length
  })

  const handleToggle = (): void => {
    if (open && document.activeElement && listRef.current?.contains(document.activeElement)) {
      buttonRef.current?.focus()
    }
    setOpen((prev) => !prev)
  }

  return (
    <div className="flex min-w-0 flex-col">
      <div
        className={cn(
          'flex min-w-0 items-center',
          variant === 'panel' ? 'mt-1 border-t border-border/60 pt-1' : 'pt-0.5 pr-2 pl-1'
        )}
      >
        <button
          ref={buttonRef}
          type="button"
          data-routine-run-group-toggle={group.taskKey}
          aria-expanded={open}
          aria-controls={listId}
          className={cn(
            'flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md text-left text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
            variant === 'panel' ? 'px-2 py-1 text-xs font-medium' : 'py-0.5 pr-1 text-2xs'
          )}
          onClick={handleToggle}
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
      {open ? (
        <div
          ref={listRef}
          id={listId}
          role="region"
          aria-label={t('bots.chats.routineTaskGroupAria', '{{task}} runs', {
            task: group.taskName
          })}
          data-routine-run-group-list={group.taskKey}
          className={cn('flex flex-col pl-2', listClassName)}
        >
          {group.items.map((item) => renderItem(item))}
        </div>
      ) : null}
    </div>
  )
}

export function RoutineRunChatsSection<T>({
  groups,
  variant = 'panel',
  listClassName,
  renderItem
}: {
  groups: readonly RoutineRunTaskGroup<T>[]
  variant?: 'panel' | 'sidebar'
  listClassName?: string
  renderItem: (item: T) => React.ReactNode
}): React.JSX.Element | null {
  if (groups.length === 0) {
    return null
  }
  return (
    <>
      {groups.map((group) => (
        <RoutineRunTaskGroupRow
          key={group.taskKey}
          group={group}
          variant={variant}
          listClassName={listClassName}
          renderItem={renderItem}
        />
      ))}
    </>
  )
}
