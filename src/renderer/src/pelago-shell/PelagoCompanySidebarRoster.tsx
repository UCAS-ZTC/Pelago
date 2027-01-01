// Pinned primary navigation + filter bar and collapsible department roster for PelagoCompanySidebar.
import React, { useState } from 'react'
import { ChevronDown, ChevronRight, KeyRound, Plus, Search, X } from 'lucide-react'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { openPelagoModelConnectDialog } from '@/components/settings/navigation/open-model-connect-dialog'
import { StatusBarAttentionPill } from '@/components/status-bar/attention/StatusBarAttentionPill'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../shared/bot-types'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import type { PelagoPrimaryNavItem } from './PelagoCompanySidebarRail'
import { SidebarShortcutKbd } from './PelagoCompanySidebarWorkingSection'
import {
  PelagoSidebarEmployeeInspectorSheet,
  usePelagoSidebarEmployeeActions
} from './PelagoSidebarEmployeeInspectorSheet'
import { PelagoSidebarBotRow, type PelagoRosterGroup } from './PelagoSidebarRosterRows'
import { usePelagoRovingNav } from './use-pelago-roving-nav'
import { useActiveEmployees } from './use-active-employees'

export function PelagoCompanySidebarPinnedNav({
  primaryItems,
  badgeIndexById,
  showSearch,
  searchQuery,
  onSearchChange
}: {
  primaryItems: readonly PelagoPrimaryNavItem[]
  badgeIndexById?: ReadonlyMap<string, number>
  showSearch: boolean
  searchQuery: string
  onSearchChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { toolbarRef, tabStopId, onKeyDownCapture, onFocus } = usePelagoRovingNav(primaryItems)
  return (
    <div className="shrink-0 border-b border-sidebar-border/60 px-2.5 pt-1.5 pb-2">
      <nav aria-label={t('pelago.sidebar.primaryAria', 'Main')}>
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-orientation="vertical"
          aria-label={t('pelago.sidebar.primaryAria', 'Main')}
          className="flex flex-col gap-0.5"
          onKeyDownCapture={onKeyDownCapture}
          onFocus={onFocus}
        >
          {primaryItems.map((item) => {
            const Icon = item.icon
            return (
              <React.Fragment key={item.id}>
                <button
                  type="button"
                  data-pelago-nav={item.id}
                  aria-current={item.active ? 'page' : undefined}
                  tabIndex={tabStopId === item.id ? 0 : -1}
                  onClick={item.onClick}
                  className={cn(
                    'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                    item.active
                      ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/75'
                      : 'text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                  )}
                >
                  <Icon className="size-3.5 shrink-0 opacity-85" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <SidebarShortcutKbd index={badgeIndexById?.get(`nav:${item.id}`)} />
                  {item.badge ? (
                    <Badge variant="secondary">{item.badge}</Badge>
                  ) : item.meta ? (
                    <span
                      className={cn(
                        'text-2xs tabular-nums',
                        item.active
                          ? 'text-sidebar-accent-foreground/90'
                          : 'text-sidebar-foreground/75'
                      )}
                    >
                      {item.meta}
                    </span>
                  ) : null}
                </button>
                {item.id === 'briefing' ? (
                  <StatusBarAttentionPill align="start" side="right" variant="sidebar-row" />
                ) : null}
              </React.Fragment>
            )
          })}
        </div>
      </nav>

      {showSearch ? (
        <div className="relative mt-2">
          <Search
            className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-sidebar-foreground/55"
            aria-hidden
          />
          <input
            type="text"
            data-pelago-sidebar-search=""
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            aria-label={t('pelago.sidebar.filterRosterAria', 'Filter employees and channels')}
            placeholder={t('pelago.sidebar.filterRosterPlaceholder', 'Filter roster…')}
            className="h-7 w-full rounded-md border border-sidebar-border/80 bg-sidebar-accent/35 pr-6 pl-6 text-2xs text-sidebar-foreground placeholder:text-sidebar-foreground/50 focus:border-primary/50 focus:outline-none focus:ring-1 focus:ring-sidebar-ring"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label={t('pelago.sidebar.clearFilterAria', 'Clear roster filter')}
              onClick={() => onSearchChange('')}
              className="absolute top-1/2 right-1 flex size-5 -translate-y-1/2 items-center justify-center rounded text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground"
            >
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function PelagoCompanySidebarRoster({
  hostId,
  bots,
  rosterGroups,
  departments,
  terms,
  activeView,
  activeBotId,
  needsYouByBotId,
  unreadByBotKey,
  collapsedGroupIds,
  badgeIndexById,
  isSearching,
  onToggleCollapseGroup,
  onOpenBot,
  onHireClick,
  onAfterNavigate
}: {
  hostId: ExecutionHostId
  bots: readonly Bot[]
  rosterGroups: readonly PelagoRosterGroup[]
  departments?: readonly PelagoDepartmentRecord[]
  terms: ResolvedPelagoOrgTerminology
  activeView: string
  activeBotId: string | null
  needsYouByBotId: ReadonlyMap<string, number>
  unreadByBotKey: ReadonlyMap<string, boolean>
  collapsedGroupIds: ReadonlySet<string>
  badgeIndexById?: ReadonlyMap<string, number>
  isSearching: boolean
  onToggleCollapseGroup: (groupId: string) => void
  onOpenBot: (bot: Bot) => void
  onHireClick: () => void
  onAfterNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [inspectedBotId, setInspectedBotId] = useState<string | null>(null)
  const employeeActions = usePelagoSidebarEmployeeActions()
  const { count: onlineCount, waitingForModel, readyLabel } = useActiveEmployees(hostId)
  const inspectedBot = inspectedBotId ? (bots.find((b) => b.id === inspectedBotId) ?? null) : null

  const visibleEntries: {
    group: PelagoRosterGroup
    collapsed: boolean
    collapsedBotCount: number
  }[] = []
  let hiddenUntilDepth: number | null = null
  for (let i = 0; i < rosterGroups.length; i += 1) {
    const group = rosterGroups[i]!
    const depth = Math.min(group.depth ?? 0, 4)
    if (!isSearching && hiddenUntilDepth !== null) {
      if (depth > hiddenUntilDepth) {
        continue
      }
      hiddenUntilDepth = null
    }
    const collapsed = !isSearching && Boolean(group.label) && collapsedGroupIds.has(group.id)
    let collapsedBotCount = group.bots.length
    if (collapsed) {
      hiddenUntilDepth = depth
      for (let j = i + 1; j < rosterGroups.length; j += 1) {
        const nextGroup = rosterGroups[j]!
        if (Math.min(nextGroup.depth ?? 0, 4) <= depth) {
          break
        }
        collapsedBotCount += nextGroup.bots.length
      }
    }
    visibleEntries.push({ group, collapsed, collapsedBotCount })
  }

  return (
    <>
      <section className="flex flex-col gap-2">
        <div className="flex min-w-0 items-center justify-between gap-1.5 px-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 text-2xs font-semibold uppercase tracking-wider text-sidebar-foreground/75">
              {t('pelago.sidebar.employees', 'Employees')}
            </span>
            {waitingForModel > 0 ? (
              <button
                type="button"
                data-pelago-sidebar-connect-model=""
                onClick={() => openPelagoModelConnectDialog()}
                title={t('pelago.connectModel.action', 'Connect a model')}
                className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-2xs font-medium text-primary transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none"
              >
                <KeyRound className="size-3 shrink-0" aria-hidden />
                <span className="truncate tabular-nums">{readyLabel}</span>
              </button>
            ) : bots.length > 0 ? (
              <span
                data-pelago-sidebar-online-count=""
                className="inline-flex min-w-0 items-center gap-1 text-2xs text-sidebar-foreground/70 tabular-nums"
              >
                <span
                  aria-hidden
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    onlineCount > 0 ? 'bg-status-success' : 'bg-muted-foreground/50'
                  )}
                />
                <span className="truncate">
                  {t('pelago.sidebar.onlineCount', '{{count}} online', { count: onlineCount })}
                </span>
              </span>
            ) : null}
          </div>
          <button
            type="button"
            aria-label={t('pelago.sidebar.hireEmployee', 'Hire employee')}
            onClick={onHireClick}
            className="shrink-0 rounded p-0.5 text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Plus className="size-3.5" aria-hidden />
          </button>
        </div>

        {bots.length === 0 && !isSearching ? (
          <button
            type="button"
            data-pelago-hire-first=""
            onClick={onHireClick}
            className="mx-0.5 flex items-center gap-2 rounded-xl border border-dashed border-sidebar-border px-2.5 py-2 text-left text-2xs font-medium text-sidebar-foreground/80 transition-colors hover:border-primary/45 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Plus className="size-3.5 shrink-0" aria-hidden />
            <span>{t('pelago.sidebar.hireFirst', 'Hire first employee')}</span>
          </button>
        ) : null}

        {visibleEntries.map(({ group, collapsed, collapsedBotCount }) => {
          const depth = Math.min(group.depth ?? 0, 4)
          const deptId = group.id.startsWith('dept:id:') ? group.id.slice('dept:id:'.length) : null
          const isEmpty = group.bots.length === 0
          const deptLabel = group.label ?? ''
          const addLabel = t('pelago.dept.newEmployeeTooltip', 'Create employee in {{dept}}', {
            dept: deptLabel
          })
          const handleAdd = () => {
            if (!deptId) {
              return
            }
            openBotTemplates(undefined, {
              departmentId: deptId,
              departmentName: deptLabel || undefined,
              hostId
            })
            onAfterNavigate?.()
          }
          return (
            <div
              key={group.id}
              style={depth > 0 ? { marginLeft: depth * 10 } : undefined}
              className={cn(
                'flex flex-col gap-0.5',
                depth > 0 && 'border-l border-sidebar-border/70 pl-1.5'
              )}
            >
              {group.label ? (
                <div className="flex flex-col gap-0.5">
                  <div className="group/dept flex items-center justify-between gap-1 px-1.5 pb-0.5 text-3xs font-medium text-sidebar-foreground/70">
                    <button
                      type="button"
                      data-pelago-dept-collapse={group.id}
                      aria-expanded={!collapsed}
                      onClick={() => onToggleCollapseGroup(group.id)}
                      className="flex min-w-0 flex-1 items-center gap-1 rounded px-0.5 py-0.5 text-left transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                    >
                      {collapsed ? (
                        <ChevronRight className="size-3 shrink-0 opacity-75" aria-hidden />
                      ) : (
                        <ChevronDown className="size-3 shrink-0 opacity-75" aria-hidden />
                      )}
                      <span className="min-w-0 flex-1 truncate">{group.label}</span>
                      {collapsed || collapsedBotCount > 0 ? (
                        <span className="shrink-0 text-3xs tabular-nums opacity-70">
                          {collapsedBotCount}
                        </span>
                      ) : null}
                    </button>
                    {!isEmpty && deptId ? (
                      <button
                        type="button"
                        aria-label={addLabel}
                        title={addLabel}
                        onClick={handleAdd}
                        className="rounded p-0.5 opacity-0 transition-opacity group-hover/dept:opacity-100 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                      >
                        <Plus className="size-3" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                  {!collapsed && isEmpty && deptId ? (
                    <button
                      type="button"
                      data-pelago-empty-dept-add={deptId}
                      aria-label={addLabel}
                      onClick={handleAdd}
                      className="mx-0.5 flex items-center gap-1.5 rounded-lg border border-dashed border-sidebar-border/80 px-2 py-1 text-left text-3xs text-sidebar-foreground/70 transition-colors hover:border-primary/45 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                    >
                      <Plus className="size-3 shrink-0" aria-hidden />
                      <span className="truncate">
                        {t('pelago.dept.emptyAddEmployee', 'Create employee')}
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : null}
              {!collapsed
                ? group.bots.map((bot) => (
                    <PelagoSidebarBotRow
                      key={`${bot.hostId}:${bot.id}`}
                      bot={bot}
                      terms={terms}
                      isActive={activeView === 'terminal' && activeBotId === bot.id}
                      needsYouCount={needsYouByBotId.get(bot.id) ?? 0}
                      isUnread={unreadByBotKey.get(botRefKey(bot)) === true}
                      shortcutBadge={badgeIndexById?.get(`bot:${bot.id}`)}
                      onOpen={() => onOpenBot(bot)}
                      onInspect={() => setInspectedBotId(bot.id)}
                      onTogglePause={() => void employeeActions.togglePause(bot)}
                      onDelete={() => void employeeActions.deleteEmployee(bot)}
                    />
                  ))
                : null}
            </div>
          )
        })}
      </section>

      <PelagoSidebarEmployeeInspectorSheet
        hostId={hostId}
        bot={inspectedBot}
        bots={bots}
        departments={departments}
        terms={terms}
        onClose={() => setInspectedBotId(null)}
      />
    </>
  )
}
