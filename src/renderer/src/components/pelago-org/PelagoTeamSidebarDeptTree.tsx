// Department hierarchy tree view for PelagoTeamOrgSidebar with offline-aware collapsed signal aggregation.
import { ChevronDown, ChevronRight, MessageSquare, UserPlus } from 'lucide-react'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { DepartmentTreeNode } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { PyramidTaskBadge } from './PelagoOrgPyramidEmployeePill'
import { PelagoTeamOrgNodeRow } from './PelagoTeamOrgNodeRow'
import { departmentAccentBarClass } from './pelago-org-display'

export type SidebarRowCallbacks = {
  hostId?: ExecutionHostId
  terms: ResolvedPelagoOrgTerminology
  hostOffline: boolean
  needsYouByBotId: ReadonlyMap<string, number>
  unreadByBotKey: ReadonlyMap<string, boolean>
  taskStatsByBotId: ReadonlyMap<string, PyramidTaskBadge>
  deptNameById: ReadonlyMap<string, string>
  ledDeptNameByBotId: ReadonlyMap<string, string>
  isBotActive: (bot: Bot) => boolean
  onOpenChat: (bot: Bot) => void
  onOpenSettings: (bot: Bot) => void
  onToggleHidden: (bot: Bot) => void
}

function aggregateDeptSignals(
  node: DepartmentTreeNode,
  visibleBotById: ReadonlyMap<string, Bot>,
  pinnedChiefIds: ReadonlySet<string>,
  rowCb: SidebarRowCallbacks,
  seen = new Set<string>()
): { needsYou: number; hasUnread: boolean; hasActive: boolean; hasStalled: boolean } {
  let needsYou = 0
  let hasUnread = false
  let hasActive = false
  let hasStalled = false
  const visitBot = (botId: string | null) => {
    if (!botId || seen.has(botId) || pinnedChiefIds.has(botId)) {
      return
    }
    seen.add(botId)
    const bot = visibleBotById.get(botId)
    if (!bot) {
      return
    }
    needsYou += rowCb.needsYouByBotId.get(bot.id) ?? 0
    if (rowCb.hostOffline) {
      return
    }
    if (rowCb.unreadByBotKey.get(botRefKey(bot)) === true) {
      hasUnread = true
    }
    const stats = rowCb.taskStatsByBotId.get(bot.id)
    if (!bot.paused && stats && stats.active > 0) {
      hasActive = true
      if (stats.stalled > 0) {
        hasStalled = true
      }
    }
  }
  visitBot(node.headBotId)
  for (const id of node.directMemberBotIds) {
    visitBot(id)
  }
  for (const child of node.children) {
    const sub = aggregateDeptSignals(child, visibleBotById, pinnedChiefIds, rowCb, seen)
    needsYou += sub.needsYou
    hasUnread = hasUnread || sub.hasUnread
    hasActive = hasActive || sub.hasActive
    hasStalled = hasStalled || sub.hasStalled
  }
  return { needsYou, hasUnread, hasActive, hasStalled }
}

function countNonPinnedSubtreeBots(
  node: DepartmentTreeNode,
  visibleBotById: ReadonlyMap<string, Bot>,
  pinnedChiefIds: ReadonlySet<string>,
  out = new Set<string>()
): number {
  if (node.headBotId && visibleBotById.has(node.headBotId) && !pinnedChiefIds.has(node.headBotId)) {
    out.add(node.headBotId)
  }
  for (const id of node.directMemberBotIds) {
    if (visibleBotById.has(id) && !pinnedChiefIds.has(id)) {
      out.add(id)
    }
  }
  for (const child of node.children) {
    countNonPinnedSubtreeBots(child, visibleBotById, pinnedChiefIds, out)
  }
  return out.size
}

function DepartmentTreeBranch({
  node,
  depth,
  visibleBotById,
  pinnedChiefIds,
  groupById,
  activeGroupId,
  collapsedIds,
  onToggleCollapse,
  onOpenGroup,
  onOpenOrgChart,
  rowCb
}: {
  node: DepartmentTreeNode
  depth: number
  visibleBotById: ReadonlyMap<string, Bot>
  pinnedChiefIds: ReadonlySet<string>
  groupById: ReadonlyMap<string, BotGroup>
  activeGroupId: string | null
  collapsedIds: ReadonlySet<string>
  onToggleCollapse: (deptId: string) => void
  onOpenGroup: (group: BotGroup) => void
  onOpenOrgChart: () => void
  rowCb: SidebarRowCallbacks
}): React.JSX.Element {
  const t = useTranslate()
  const { department: dept } = node
  const collapsed = collapsedIds.has(dept.deptId)
  const linkedGroup = dept.linkedGroupId ? (groupById.get(dept.linkedGroupId) ?? null) : null
  const isChannelActive = linkedGroup !== null && activeGroupId === linkedGroup.id
  const headBot =
    node.headBotId && !pinnedChiefIds.has(node.headBotId)
      ? (visibleBotById.get(node.headBotId) ?? null)
      : null
  const actingChiefHead =
    node.headBotId && pinnedChiefIds.has(node.headBotId)
      ? (visibleBotById.get(node.headBotId) ?? null)
      : null
  const members = node.directMemberBotIds
    .map((id) => visibleBotById.get(id))
    .filter((b): b is Bot => b !== undefined && !pinnedChiefIds.has(b.id))
  const displayCount = countNonPinnedSubtreeBots(node, visibleBotById, pinnedChiefIds)
  const signals = aggregateDeptSignals(node, visibleBotById, pinnedChiefIds, rowCb)
  const indentPx = Math.min(depth, 4) * 12

  return (
    <div className="flex flex-col gap-0.5">
      <div
        className={cn(
          'group flex items-center gap-0.5 rounded-md pr-1.5 transition-colors motion-reduce:transition-none',
          isChannelActive
            ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
            : 'text-worktree-sidebar-foreground/90 hover:bg-worktree-sidebar-foreground/8'
        )}
        style={{ paddingLeft: `${indentPx + 2}px` }}
      >
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? t('ztc.org.pyramid.expand', 'Expand') : t('ztc.org.pyramid.collapse', 'Collapse')}: ${dept.name}`}
          onClick={() => onToggleCollapse(dept.deptId)}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
        >
          {collapsed ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}
        </button>

        <button
          type="button"
          aria-current={isChannelActive ? 'page' : undefined}
          onClick={() => (linkedGroup ? onOpenGroup(linkedGroup) : onOpenOrgChart())}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
        >
          <span
            aria-hidden
            className={cn(
              'h-3 w-0.5 shrink-0 rounded-full',
              departmentAccentBarClass(dept.accentToken)
            )}
          />
          <span className="min-w-0 flex-1 truncate text-xs font-semibold">{dept.name}</span>
          {linkedGroup ? (
            <>
              <MessageSquare
                aria-hidden
                className="size-3 shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100"
              />
              <span className="sr-only">
                {` (${t('ztc.org.dept.openChannel', 'Open Channel')})`}
              </span>
            </>
          ) : (
            <span className="sr-only">
              {` (${t('ztc.team.sidebar.openOrgChartSr', 'Open org chart')})`}
            </span>
          )}
          <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
            {displayCount}
            <span className="sr-only">{` ${t('ztc.team.sidebar.memberCountSr', 'members')}`}</span>
          </span>
          {collapsed && signals.needsYou > 0 ? (
            <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold text-primary-foreground tabular-nums">
              {signals.needsYou > 99 ? '99+' : signals.needsYou}
              <span className="sr-only">
                {t('ztc.org.pyramid.needsYouSr', ' items need your attention')}
              </span>
            </span>
          ) : null}
          {collapsed && signals.hasStalled ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
          ) : collapsed && signals.hasUnread ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
          ) : collapsed && signals.hasActive ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-status-success" />
          ) : null}
        </button>
        <button
          type="button"
          disabled={rowCb.hostOffline}
          aria-label={t('pelago.dept.newEmployeeTooltip', 'Create employee in {{dept}}', {
            dept: dept.name
          })}
          title={t('pelago.dept.newEmployeeTooltip', 'Create employee in {{dept}}', {
            dept: dept.name
          })}
          onClick={(e) => {
            e.stopPropagation()
            openBotTemplates(undefined, {
              departmentId: dept.deptId,
              departmentName: dept.name,
              ...(rowCb.hostId ? { hostId: rowCb.hostId } : {})
            })
          }}
          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 outline-none transition-opacity group-hover:opacity-100 hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring disabled:pointer-events-none disabled:opacity-40"
        >
          <UserPlus className="size-3" aria-hidden />
        </button>
      </div>

      {!collapsed ? (
        <div className="flex flex-col gap-0.5">
          {actingChiefHead ? (
            <div
              className="truncate py-0.5 text-3xs text-muted-foreground"
              style={{ paddingLeft: `${Math.min(depth + 1, 5) * 12 + 8}px` }}
            >
              {t('ztc.team.sidebar.actingLeadNote', '{{lead}}: {{name}}', {
                lead: rowCb.terms.leadLabel,
                name: actingChiefHead.name
              })}
            </div>
          ) : null}
          {headBot ? (
            <PelagoTeamOrgNodeRow
              key={`${dept.deptId}:head:${botRefKey(headBot)}`}
              bot={headBot}
              depth={depth + 1}
              isDeptHead
              departmentName={null}
              needsYou={rowCb.needsYouByBotId.get(headBot.id) ?? 0}
              terms={rowCb.terms}
              active={rowCb.isBotActive(headBot)}
              hidden={false}
              isUnread={rowCb.unreadByBotKey.get(botRefKey(headBot)) === true}
              taskBadge={rowCb.taskStatsByBotId.get(headBot.id)}
              onOpenChat={() => rowCb.onOpenChat(headBot)}
              onOpenSettings={() => rowCb.onOpenSettings(headBot)}
              onToggleHidden={() => rowCb.onToggleHidden(headBot)}
            />
          ) : null}
          {members.map((bot) => (
            <PelagoTeamOrgNodeRow
              key={`${dept.deptId}:${botRefKey(bot)}`}
              bot={bot}
              depth={depth + 1}
              departmentName={null}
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
          {node.children.map((child) => (
            <DepartmentTreeBranch
              key={child.department.deptId}
              node={child}
              depth={depth + 1}
              visibleBotById={visibleBotById}
              pinnedChiefIds={pinnedChiefIds}
              groupById={groupById}
              activeGroupId={activeGroupId}
              collapsedIds={collapsedIds}
              onToggleCollapse={onToggleCollapse}
              onOpenGroup={onOpenGroup}
              onOpenOrgChart={onOpenOrgChart}
              rowCb={rowCb}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function PelagoTeamDeptTreeView({
  chiefBots,
  deptRoots,
  unassignedBots,
  visibleBotById,
  groupById,
  activeGroupId,
  collapsedIds,
  onToggleCollapse,
  onOpenGroup,
  onOpenOrgChart,
  rowCb
}: {
  chiefBots: readonly Bot[]
  deptRoots: readonly DepartmentTreeNode[]
  unassignedBots: readonly Bot[]
  visibleBotById: ReadonlyMap<string, Bot>
  groupById: ReadonlyMap<string, BotGroup>
  activeGroupId: string | null
  collapsedIds: ReadonlySet<string>
  onToggleCollapse: (deptId: string) => void
  onOpenGroup: (group: BotGroup) => void
  onOpenOrgChart: () => void
  rowCb: SidebarRowCallbacks
}): React.JSX.Element {
  const t = useTranslate()
  const visibleChiefs = chiefBots.filter((b) => visibleBotById.has(b.id))
  const pinnedChiefIds = new Set(visibleChiefs.map((b) => b.id))

  return (
    <div className="flex flex-col gap-1.5">
      {visibleChiefs.length > 0 ? (
        <div className="flex flex-col gap-0.5">
          <div className="px-1.5 text-3xs font-medium text-muted-foreground">
            {rowCb.terms.chiefLabel}
          </div>
          {visibleChiefs.map((chief) => (
            <PelagoTeamOrgNodeRow
              key={botRefKey(chief)}
              bot={chief}
              depth={0}
              departmentName={null}
              needsYou={rowCb.needsYouByBotId.get(chief.id) ?? 0}
              terms={rowCb.terms}
              active={rowCb.isBotActive(chief)}
              hidden={false}
              isUnread={rowCb.unreadByBotKey.get(botRefKey(chief)) === true}
              taskBadge={rowCb.taskStatsByBotId.get(chief.id)}
              onOpenChat={() => rowCb.onOpenChat(chief)}
              onOpenSettings={() => rowCb.onOpenSettings(chief)}
              onToggleHidden={() => rowCb.onToggleHidden(chief)}
            />
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        {deptRoots.map((root) => (
          <DepartmentTreeBranch
            key={root.department.deptId}
            node={root}
            depth={0}
            visibleBotById={visibleBotById}
            pinnedChiefIds={pinnedChiefIds}
            groupById={groupById}
            activeGroupId={activeGroupId}
            collapsedIds={collapsedIds}
            onToggleCollapse={onToggleCollapse}
            onOpenGroup={onOpenGroup}
            onOpenOrgChart={onOpenOrgChart}
            rowCb={rowCb}
          />
        ))}
      </div>

      {unassignedBots.length > 0 ? (
        <div className="flex flex-col gap-0.5 border-t border-worktree-sidebar-border/60 pt-1.5">
          <div className="px-1.5 text-3xs font-medium text-muted-foreground">
            {t('ztc.team.sidebar.unassignedHeading', 'Unassigned ({{count}})', {
              count: unassignedBots.length
            })}
          </div>
          {unassignedBots.map((bot) => (
            <PelagoTeamOrgNodeRow
              key={botRefKey(bot)}
              bot={bot}
              depth={0}
              departmentName={null}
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
      ) : null}
    </div>
  )
}
