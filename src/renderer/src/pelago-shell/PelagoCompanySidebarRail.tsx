// Compact 64px monogram avatar rail rendered when PelagoCompanySidebar is collapsed to 'rail' mode.
import { useLayoutEffect, useRef } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Code2, PanelLeftOpen, Plus, Settings, Smartphone } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import logo from '../../../../resources/logo.svg'
import {
  formatRailChannelMonogram,
  readSidebarScrollTop,
  writeSidebarScrollTop
} from './pelago-sidebar-scale-state'
import { PelagoShellMoreMenu } from './PelagoShellMoreMenu'
import { PelagoSidebarQuotasPill } from './PelagoSidebarQuotasPill'
import { PelagoSidebarRailBotButton } from './PelagoSidebarRosterRows'
import { usePelagoRovingNav, usePelagoSidebarUnmountFocusHandoff } from './use-pelago-roving-nav'

export type PelagoPrimaryNavItem = {
  id: string
  label: string
  icon: LucideIcon
  active: boolean
  badge?: number | null
  meta?: string | null
  onClick: () => void
}

export function PelagoCompanySidebarRail({
  hostId,
  appVersion,
  primaryItems,
  bots,
  groups,
  terms,
  activeView,
  activeBotId,
  activeGroupRoomId,
  needsYouByBotId,
  unreadByBotKey,
  statusBarRendered,
  isEngineeringMode = false,
  macTrafficLightClearance,
  onOpenBot,
  onOpenGroup,
  onHireEmployee,
  onOpenMobile,
  onOpenSettings,
  onOpenWhatsNew,
  onOpenFeedback,
  onSwitchEngineering,
  onExpand
}: {
  hostId: ExecutionHostId
  appVersion: string
  primaryItems: readonly PelagoPrimaryNavItem[]
  bots: readonly Bot[]
  groups: readonly BotGroup[]
  terms: ResolvedPelagoOrgTerminology
  activeView: string
  activeBotId: string | null
  activeGroupRoomId: string | null
  needsYouByBotId: ReadonlyMap<string, number>
  unreadByBotKey: ReadonlyMap<string, boolean>
  statusBarRendered: boolean
  isEngineeringMode?: boolean
  macTrafficLightClearance: boolean
  onOpenBot: (bot: Bot) => void
  onOpenGroup: (group: BotGroup) => void
  onHireEmployee: () => void
  onOpenMobile: () => void
  onOpenSettings: () => void
  onOpenWhatsNew: () => void
  onOpenFeedback?: () => void
  onSwitchEngineering: () => void
  onExpand: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const railRef = useRef<HTMLElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const { toolbarRef, tabStopId, onKeyDownCapture, onFocus } = usePelagoRovingNav(primaryItems)
  usePelagoSidebarUnmountFocusHandoff(railRef, true)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el) {
      el.scrollTop = readSidebarScrollTop(hostId, 'rail')
    }
  }, [hostId])
  const cleanVersion = appVersion.replace(/^v/i, '').trim()
  const brandTooltip = cleanVersion
    ? `Pelago v${cleanVersion} · ${t('pelago.whatsNew.pill', "What's new")}`
    : `Pelago · ${t('pelago.whatsNew.pill', "What's new")}`

  return (
    <aside
      ref={railRef}
      data-pelago-company-sidebar=""
      data-pelago-sidebar-mode="rail"
      aria-label={t('pelago.sidebar.aria', 'Company workspace navigation')}
      className={cn(
        'flex h-full w-16 shrink-0 flex-col items-center bg-sidebar text-sidebar-foreground select-none',
        isEngineeringMode && 'border-r border-sidebar-border',
        macTrafficLightClearance && 'pt-9'
      )}
    >
      <div
        data-pelago-topbar=""
        className="flex h-11 min-h-11 w-full shrink-0 items-center justify-center"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-pelago-nodrag=""
              data-pelago-version-pill=""
              aria-label={t('pelago.whatsNew.pill', "What's new")}
              onClick={onOpenWhatsNew}
              className="flex size-8 items-center justify-center rounded-xl bg-foreground text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <img src={logo} alt="" aria-hidden className="size-4.5 dark:invert" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {brandTooltip}
          </TooltipContent>
        </Tooltip>
      </div>

      <div className="flex w-full shrink-0 flex-col items-center gap-1 px-2 pt-1.5 pb-1">
        <nav aria-label={t('pelago.sidebar.primaryAria', 'Main')}>
          <div
            ref={toolbarRef}
            role="toolbar"
            aria-orientation="vertical"
            aria-label={t('pelago.sidebar.primaryAria', 'Main')}
            className="flex flex-col items-center gap-1"
            onKeyDownCapture={onKeyDownCapture}
            onFocus={onFocus}
          >
            {primaryItems.map((item) => {
              const Icon = item.icon
              return (
                <Tooltip key={item.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      data-pelago-nav={item.id}
                      aria-label={item.label}
                      aria-current={item.active ? 'page' : undefined}
                      tabIndex={tabStopId === item.id ? 0 : -1}
                      onClick={item.onClick}
                      className={cn(
                        'relative flex size-9 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                        item.active
                          ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/80'
                          : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/65 hover:text-sidebar-foreground'
                      )}
                    >
                      <Icon className="size-4" aria-hidden />
                      {item.badge ? (
                        <span
                          aria-hidden
                          className="absolute top-0.5 right-0.5 size-2 rounded-full bg-primary"
                        />
                      ) : null}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" sideOffset={8}>
                    {item.label}
                  </TooltipContent>
                </Tooltip>
              )
            })}
          </div>
        </nav>

        <div className="mt-1 h-px w-7 shrink-0 bg-sidebar-border" />
      </div>

      <div
        ref={scrollRef}
        data-pelago-sidebar-scroll=""
        onScroll={(event) => writeSidebarScrollTop(hostId, 'rail', event.currentTarget.scrollTop)}
        className="scrollbar-sleek flex min-h-0 w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto px-2 py-2"
      >
        <div className="flex flex-col items-center gap-1.5">
          {bots.map((bot) => (
            <PelagoSidebarRailBotButton
              key={`${bot.hostId}:${bot.id}`}
              bot={bot}
              terms={terms}
              isActive={activeView === 'terminal' && activeBotId === bot.id}
              needsYouCount={needsYouByBotId.get(bot.id) ?? 0}
              isUnread={unreadByBotKey.get(botRefKey(bot)) === true}
              onOpen={() => onOpenBot(bot)}
            />
          ))}
          {groups.map((group) => {
            const isActive = activeView === 'terminal' && activeGroupRoomId === group.id
            const monogram = formatRailChannelMonogram(group.name)
            return (
              <Tooltip key={`${group.hostId}:${group.id}`}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={`# ${group.name}`}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onOpenGroup(group)}
                    className={cn(
                      'relative flex size-9 items-center justify-center rounded-xl border text-3xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                      isActive
                        ? 'border-primary/50 bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs'
                        : 'border-sidebar-border/80 bg-sidebar-accent/35 text-sidebar-foreground/85 hover:bg-sidebar-accent'
                    )}
                  >
                    <span
                      aria-hidden
                      className="flex max-w-full items-baseline justify-center gap-px px-0.5 leading-none tracking-tight"
                    >
                      <span className="text-[9px] font-normal opacity-60">#</span>
                      <span className="truncate">{monogram}</span>
                    </span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {`# ${group.name}`}
                </TooltipContent>
              </Tooltip>
            )
          })}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={t('pelago.sidebar.hireEmployee', 'Hire employee')}
                onClick={onHireEmployee}
                className="flex size-9 items-center justify-center rounded-xl border border-dashed border-sidebar-border text-sidebar-foreground/75 transition-colors hover:border-primary/50 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <Plus className="size-3.5" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              {t('pelago.sidebar.hireEmployee', 'Hire employee')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="flex w-full shrink-0 flex-col items-center gap-1 border-t border-sidebar-border/70 py-2">
        {!statusBarRendered ? <PelagoSidebarQuotasPill hostId={hostId} compact /> : null}
        {!isEngineeringMode ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-pelago-rail-ide-switch=""
                aria-label={t(
                  'pelago.shell.switchEngineeringTip',
                  'Switch to Coding IDE (Company tasks keep running in background)'
                )}
                onClick={onSwitchEngineering}
                className="flex size-8 cursor-pointer items-center justify-center rounded-xl text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/65 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <Code2 className="size-3.5" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              {t(
                'pelago.shell.switchEngineeringTip',
                'Switch to Coding IDE (Company tasks keep running in background)'
              )}
            </TooltipContent>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('pelago.sidebar.expandRail', 'Expand company sidebar')}
              onClick={onExpand}
              className="flex size-8 items-center justify-center rounded-xl text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/65 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <PanelLeftOpen className="size-3.5" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {t('pelago.sidebar.expandRail', 'Expand company sidebar')}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('pelago.nav.mobile', 'Mobile Companion')}
              aria-current={activeView === 'mobile' ? 'page' : undefined}
              onClick={onOpenMobile}
              className={cn(
                'flex size-8 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                activeView === 'mobile'
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/80'
                  : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/65 hover:text-sidebar-foreground'
              )}
            >
              <Smartphone className="size-3.5" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {t('pelago.nav.mobile', 'Mobile Companion')}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('pelago.nav.settings', 'Settings')}
              aria-current={activeView === 'settings' ? 'page' : undefined}
              onClick={onOpenSettings}
              className={cn(
                'flex size-8 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                activeView === 'settings'
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/80'
                  : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/65 hover:text-sidebar-foreground'
              )}
            >
              <Settings className="size-3.5" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {t('pelago.nav.settings', 'Settings')}
          </TooltipContent>
        </Tooltip>
        <PelagoShellMoreMenu
          appVersion={appVersion}
          side="right"
          align="end"
          triggerClassName="size-8 rounded-xl"
          onOpenWhatsNew={onOpenWhatsNew}
          onOpenFeedback={onOpenFeedback}
        />
      </div>
    </aside>
  )
}
