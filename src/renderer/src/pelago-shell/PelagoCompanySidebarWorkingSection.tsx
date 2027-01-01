// Anti-jitter Working section for PelagoCompanySidebar with 2s collapse debounce, active-row pin, and 1-9 badges.
import { Loader2, Pin } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../shared/bot-types'

export function SidebarShortcutKbd({ index }: { index?: number }): React.JSX.Element | null {
  if (index === undefined) {
    return null
  }
  return (
    <kbd
      data-pelago-sidebar-shortcut-badge={index}
      className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded border border-sidebar-border bg-sidebar-accent px-1 font-mono text-3xs font-semibold text-sidebar-accent-foreground tabular-nums shadow-2xs"
    >
      {index}
    </kbd>
  )
}

export function PelagoCompanySidebarWorkingSection({
  workingBots,
  liveWorkingSet,
  activePinnedId,
  activeBotId,
  activeView,
  badgeIndexById,
  onOpenBot
}: {
  workingBots: readonly Bot[]
  liveWorkingSet: ReadonlySet<string>
  activePinnedId: string | null
  activeBotId: string | null
  activeView: string
  badgeIndexById?: ReadonlyMap<string, number>
  onOpenBot: (bot: Bot) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (workingBots.length === 0) {
    return null
  }
  return (
    <section
      data-pelago-sidebar-working-section=""
      aria-label={t('pelago.sidebar.workingSection', 'In progress')}
      className="flex flex-col gap-1"
    >
      <div className="flex items-center justify-between px-2">
        <span className="text-3xs font-semibold uppercase tracking-wider text-sidebar-foreground/75">
          {`${t('pelago.sidebar.workingSection', 'In progress')} · ${workingBots.length}`}
        </span>
      </div>
      <div className="flex flex-col gap-0.5">
        {workingBots.map((bot) => {
          const isActive = activeView === 'terminal' && activeBotId === bot.id
          const isLive = liveWorkingSet.has(bot.id)
          const isPinned = activePinnedId === bot.id
          const badgeIndex = badgeIndexById?.get(`working:${bot.id}`)
          return (
            <button
              key={`working:${bot.hostId}:${bot.id}`}
              type="button"
              data-pelago-working-row={bot.id}
              data-pelago-working-pinned={isPinned ? 'true' : undefined}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onOpenBot(bot)}
              className={cn(
                'flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                isActive
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/80'
                  : 'text-sidebar-foreground hover:bg-sidebar-accent/60'
              )}
            >
              <BotAvatar bot={bot} className="size-6 shrink-0 rounded-md text-2xs" />
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{bot.name}</span>
              {isLive ? (
                <Loader2
                  className="size-3 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                  aria-hidden
                />
              ) : isPinned ? (
                <Pin className="size-3 shrink-0 text-sidebar-foreground/60" aria-hidden />
              ) : null}
              <SidebarShortcutKbd index={badgeIndex} />
            </button>
          )
        })}
      </div>
    </section>
  )
}
