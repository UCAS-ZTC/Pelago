// Executive-only focus mode for PelagoTeamOrgSidebar: pins Chief(s) and surfaces urgent subordinates/approvals so nothing is missed.
import { AlertTriangle, Crown, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { PelagoTeamOrgNodeRow } from './PelagoTeamOrgNodeRow'
import type { SidebarRowCallbacks } from './PelagoTeamSidebarDeptTree'
import { resolveSidebarBotDeptLabel } from './pelago-team-sidebar-sorting'

export function PelagoTeamChiefFocusView({
  chiefBots,
  urgentSubordinates,
  pendingProposalCount,
  otherBotCount,
  deptCount,
  isBotHidden,
  onOpenOrgChart,
  onShowAll,
  rowCb
}: {
  chiefBots: readonly Bot[]
  urgentSubordinates: readonly Bot[]
  pendingProposalCount: number
  otherBotCount: number
  deptCount: number
  isBotHidden: (bot: Bot) => boolean
  onOpenOrgChart: () => void
  onShowAll: () => void
  rowCb: SidebarRowCallbacks
}): React.JSX.Element {
  const t = useTranslate()
  const totalAttentionCount = urgentSubordinates.length + pendingProposalCount

  return (
    <div className="flex flex-col gap-2.5">
      {chiefBots.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          <div className="px-1.5 text-3xs font-medium text-muted-foreground">
            {rowCb.terms.chiefLabel}
          </div>
          {chiefBots.map((chief) => (
            <PelagoTeamOrgNodeRow
              key={botRefKey(chief)}
              bot={chief}
              depth={0}
              departmentName={null}
              needsYou={rowCb.needsYouByBotId.get(chief.id) ?? 0}
              terms={rowCb.terms}
              active={rowCb.isBotActive(chief)}
              hidden={isBotHidden(chief)}
              isUnread={rowCb.unreadByBotKey.get(botRefKey(chief)) === true}
              taskBadge={rowCb.taskStatsByBotId.get(chief.id)}
              onOpenChat={() => rowCb.onOpenChat(chief)}
              onOpenSettings={() => rowCb.onOpenSettings(chief)}
              onToggleHidden={() => rowCb.onToggleHidden(chief)}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-worktree-sidebar-border px-3 py-4 text-center">
          <Crown className="size-4 text-muted-foreground" />
          <div className="text-xs font-medium text-foreground">
            {t('ztc.team.sidebar.noChiefTitle', 'No {{label}} assigned', {
              label: rowCb.terms.chiefLabel
            })}
          </div>
          <Button size="xs" variant="outline" onClick={onOpenOrgChart}>
            {t('ztc.team.sidebar.assignChiefBtn', 'Assign in Org Chart')}
          </Button>
        </div>
      )}

      {totalAttentionCount > 0 ? (
        <div className="flex flex-col gap-1 rounded-lg border border-primary/30 bg-primary/5 p-1.5">
          <div className="flex items-center gap-1 px-1 text-3xs font-semibold text-foreground">
            <AlertTriangle className="size-3 shrink-0 text-ztc-chart-3" />
            <span>
              {t('ztc.team.sidebar.needsYouCallout', 'Needs Your Attention ({{count}})', {
                count: totalAttentionCount
              })}
            </span>
          </div>
          {pendingProposalCount > 0 ? (
            <button
              type="button"
              onClick={onOpenOrgChart}
              className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-2xs font-medium text-foreground transition-colors outline-none hover:bg-worktree-sidebar-foreground/8 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring motion-reduce:transition-none"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <ShieldAlert className="size-3.5 shrink-0 text-primary" />
                <span className="truncate">
                  {t('ztc.org.strip.pending', '{{count}} pending approval', {
                    count: pendingProposalCount
                  })}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-3xs font-semibold text-primary-foreground tabular-nums">
                {pendingProposalCount}
              </span>
            </button>
          ) : null}
          {urgentSubordinates.map((bot) => (
            <PelagoTeamOrgNodeRow
              key={`urgent:${botRefKey(bot)}`}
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
              hidden={isBotHidden(bot)}
              isUnread={rowCb.unreadByBotKey.get(botRefKey(bot)) === true}
              taskBadge={rowCb.taskStatsByBotId.get(bot.id)}
              onOpenChat={() => rowCb.onOpenChat(bot)}
              onOpenSettings={() => rowCb.onOpenSettings(bot)}
              onToggleHidden={() => rowCb.onToggleHidden(bot)}
            />
          ))}
        </div>
      ) : null}

      {otherBotCount > 0 ? (
        <div className="flex flex-col items-start gap-1 rounded-md border border-worktree-sidebar-border/60 bg-background/40 px-2.5 py-2 text-3xs text-muted-foreground">
          <span>
            {deptCount > 0
              ? t(
                  'ztc.team.sidebar.quietSummaryWithDepts',
                  '{{bots}} other {{member}} · {{depts}} {{unit}} running quietly',
                  {
                    bots: otherBotCount,
                    member: rowCb.terms.memberLabel,
                    depts: deptCount,
                    unit: rowCb.terms.departmentLabel
                  }
                )
              : t(
                  'ztc.team.sidebar.quietSummaryBotsOnly',
                  '{{bots}} other {{member}} running quietly',
                  {
                    bots: otherBotCount,
                    member: rowCb.terms.memberLabel
                  }
                )}
          </span>
          <button
            type="button"
            onClick={onShowAll}
            className="rounded-xs px-0.5 text-3xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
          >
            {t('ztc.team.sidebar.viewAllAction', 'View full team')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
