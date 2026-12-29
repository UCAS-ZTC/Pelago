// Empty-team card, flat/indented bot lists, and signal-aggregating "Hidden but Active" fold for PelagoTeamOrgSidebar.
import { Bot as BotIcon, ChevronDown, ChevronRight, EyeOff, Plus, Sparkles } from 'lucide-react'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { PelagoTeamOrgNodeRow } from './PelagoTeamOrgNodeRow'
import type { SidebarRowCallbacks } from './PelagoTeamSidebarDeptTree'
import { resolveSidebarBotDeptLabel } from './pelago-team-sidebar-sorting'

export function PelagoTeamSidebarEmptyState({
  chiefLabel,
  onNewBot
}: {
  chiefLabel: string
  onNewBot: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-worktree-sidebar-border px-3 py-5 text-center">
      <BotIcon className="size-5 text-muted-foreground" />
      <div className="text-xs font-medium text-foreground">
        {t('ztc.team.sidebar.emptyTitle', 'No bots yet')}
      </div>
      <div className="text-3xs text-muted-foreground">
        {t(
          'ztc.team.sidebar.emptyDescNamed',
          'Create your {{label}} or pick a ready-made template.',
          { label: chiefLabel }
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-1.5 pt-1">
        <Button size="xs" onClick={onNewBot}>
          <Plus className="size-3" />
          <span>{t('ztc.team.sidebar.newBot', 'New Bot')}</span>
        </Button>
        <Button size="xs" variant="outline" onClick={() => openBotTemplates()}>
          <Sparkles className="size-3" />
          <span>{t('ztc.home.askChief.browseTemplates', 'Browse employee templates')}</span>
        </Button>
      </div>
    </div>
  )
}

export function PelagoTeamSidebarFlatList({
  bots,
  rowCb
}: {
  bots: readonly Bot[]
  rowCb: SidebarRowCallbacks
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-0.5">
      {bots.map((bot) => (
        <PelagoTeamOrgNodeRow
          key={botRefKey(bot)}
          bot={bot}
          depth={0}
          departmentName={resolveSidebarBotDeptLabel(
            bot,
            rowCb.deptNameById,
            rowCb.ledDeptNameByBotId
          )}
          needsYou={rowCb.needsYouByBotId.get(bot.id) ?? 0}
          terms={rowCb.terms}
          active={rowCb.isBotActive(bot)}
          hidden={false}
          isUnread={rowCb.unreadByBotKey.get(botRefKey(bot)) === true}
          taskBadge={rowCb.taskStatsByBotId.get(bot.id)}
          onOpenChat={() => rowCb.onOpenChat(bot)}
          onOpenSettings={() => rowCb.onOpenSettings(bot)}
          onToggleHidden={() => rowCb.onToggleHidden(bot)}
        />
      ))}
    </div>
  )
}

export function PelagoTeamSidebarIndentedList({
  rows,
  rowCb
}: {
  rows: readonly { bot: Bot; depth: number }[]
  rowCb: SidebarRowCallbacks
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-0.5">
      {rows.map(({ bot, depth }) => (
        <PelagoTeamOrgNodeRow
          key={botRefKey(bot)}
          bot={bot}
          depth={depth}
          departmentName={resolveSidebarBotDeptLabel(
            bot,
            rowCb.deptNameById,
            rowCb.ledDeptNameByBotId
          )}
          needsYou={rowCb.needsYouByBotId.get(bot.id) ?? 0}
          terms={rowCb.terms}
          active={rowCb.isBotActive(bot)}
          hidden={false}
          isUnread={rowCb.unreadByBotKey.get(botRefKey(bot)) === true}
          taskBadge={rowCb.taskStatsByBotId.get(bot.id)}
          onOpenChat={() => rowCb.onOpenChat(bot)}
          onOpenSettings={() => rowCb.onOpenSettings(bot)}
          onToggleHidden={() => rowCb.onToggleHidden(bot)}
        />
      ))}
    </div>
  )
}

export function PelagoTeamHiddenBotsFold({
  hiddenBots,
  expanded,
  onToggle,
  rowCb
}: {
  hiddenBots: readonly Bot[]
  expanded: boolean
  onToggle: () => void
  rowCb: SidebarRowCallbacks
}): React.JSX.Element {
  const t = useTranslate()
  let totalNeedsYou = 0
  let hasStalled = false
  let hasUnread = false
  for (const bot of hiddenBots) {
    totalNeedsYou += rowCb.needsYouByBotId.get(bot.id) ?? 0
    if (!rowCb.hostOffline) {
      if (!bot.paused && (rowCb.taskStatsByBotId.get(bot.id)?.stalled ?? 0) > 0) {
        hasStalled = true
      }
      if (rowCb.unreadByBotKey.get(botRefKey(bot)) === true) {
        hasUnread = true
      }
    }
  }

  return (
    <div className="flex flex-col gap-0.5 border-t border-worktree-sidebar-border/80 pt-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex items-center gap-1.5 rounded px-1.5 py-1 text-left text-3xs font-medium text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
      >
        {expanded ? (
          <ChevronDown className="size-3 shrink-0" />
        ) : (
          <ChevronRight className="size-3 shrink-0" />
        )}
        <EyeOff className="size-3 shrink-0" />
        <span className="flex-1 truncate">
          {t('ztc.team.sidebar.hiddenActive', 'Hidden but Active ({{count}})', {
            count: hiddenBots.length
          })}
        </span>
        {!expanded && totalNeedsYou > 0 ? (
          <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold text-primary-foreground tabular-nums">
            {totalNeedsYou > 99 ? '99+' : totalNeedsYou}
            <span className="sr-only">
              {t('ztc.org.pyramid.needsYouSr', ' items need your attention')}
            </span>
          </span>
        ) : null}
        {!expanded && hasStalled ? (
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
        ) : !expanded && hasUnread ? (
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
        ) : null}
      </button>
      {expanded
        ? hiddenBots.map((bot) => (
            <PelagoTeamOrgNodeRow
              key={botRefKey(bot)}
              bot={bot}
              depth={0}
              departmentName={resolveSidebarBotDeptLabel(
                bot,
                rowCb.deptNameById,
                rowCb.ledDeptNameByBotId
              )}
              needsYou={rowCb.needsYouByBotId.get(bot.id) ?? 0}
              terms={rowCb.terms}
              active={rowCb.isBotActive(bot)}
              hidden
              isUnread={rowCb.unreadByBotKey.get(botRefKey(bot)) === true}
              taskBadge={rowCb.taskStatsByBotId.get(bot.id)}
              onOpenChat={() => rowCb.onOpenChat(bot)}
              onOpenSettings={() => rowCb.onOpenSettings(bot)}
              onToggleHidden={() => rowCb.onToggleHidden(bot)}
            />
          ))
        : null}
    </div>
  )
}
