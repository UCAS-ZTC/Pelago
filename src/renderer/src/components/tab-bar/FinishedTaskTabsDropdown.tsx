// Collapsed "Finished tasks (N)" dropdown placed in a bot desk's top tab bar.
import { useId, useState } from 'react'
import { Archive, CheckCircle2, ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export type FoldedFinishedTaskTabEntry = {
  chatId: string
  title: string
  finishedAt: number
  lastActiveAt: number
  unifiedTabId?: string
  visibleTabId?: string
}

export function FinishedTaskTabsDropdown({
  entries,
  archivedCount = 0,
  onSelect,
  onOpenArchivedChats
}: {
  entries: readonly FoldedFinishedTaskTabEntry[]
  archivedCount?: number
  onSelect: (entry: FoldedFinishedTaskTabEntry) => void
  onOpenArchivedChats?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const listId = useId()
  if (entries.length === 0) {
    return null
  }
  const label = t('bots.chats.finishedTasksGroup', 'Finished tasks ({{count}})', {
    count: entries.length
  })
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-tab-bar-finished-tasks-trigger=""
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="ml-1.5 my-auto inline-flex h-6 max-w-[9.5rem] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-muted/40 px-2 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-[12rem]"
        >
          <ChevronDown
            className={cn('size-3 shrink-0 transition-transform duration-150', open && 'rotate-180')}
            aria-hidden
          />
          <span className="min-w-0 truncate">{label}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        id={listId}
        align="end"
        aria-label={t('bots.chats.finishedTasksListAria', 'Finished task chats')}
        data-tab-bar-finished-tasks-menu=""
        className="w-64 max-w-[calc(100vw-2rem)]"
      >
        <DropdownMenuLabel>
          <span className="block truncate">{label}</span>
        </DropdownMenuLabel>
        <div className="scrollbar-sleek max-h-72 overflow-y-auto">
          {entries.map((entry) => {
            const title = entry.title || t('bots.chats.untitled', 'New chat')
            const when =
              entry.finishedAt > 0 ? formatUiShortTimeAgo(entry.finishedAt, undefined, t) : null
            return (
              <DropdownMenuItem
                key={entry.chatId}
                data-tab-bar-finished-task-item={entry.chatId}
                onSelect={() => onSelect(entry)}
              >
                <CheckCircle2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{title}</span>
                {when ? (
                  <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                    {when}
                  </span>
                ) : null}
              </DropdownMenuItem>
            )
          })}
        </div>
        {archivedCount > 0 && onOpenArchivedChats ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-tab-bar-archived-hint=""
              onSelect={() => onOpenArchivedChats()}
            >
              <Archive className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {t('bots.chats.archivedMenuHint', '{{count}} archived — View in Chats', {
                  count: archivedCount
                })}
              </span>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
