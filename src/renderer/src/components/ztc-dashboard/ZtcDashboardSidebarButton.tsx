// Sidebar navigation button for Command Center when the experimental app rail is disabled.
import { LayoutDashboard } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import {
  HideSidebarMenu,
  SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME
} from '../sidebar/chrome/sidebar-nav-controls'

export function ZtcDashboardSidebarButton(): React.JSX.Element | null {
  const t = useTranslate()
  const showButton = useAppStore((s) => s.settings?.showZtcDashboardButton !== false)
  const active = useAppStore((s) => s.activeView === 'ztc-dashboard')
  const openPage = useAppStore((s) => s.openZtcDashboardPage)
  const updateSettings = useAppStore((s) => s.updateSettings)

  if (!showButton) {
    return null
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          onClick={() => openPage('cards')}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium tracking-tight transition-colors',
            active
              ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
              : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8'
          )}
        >
          <LayoutDashboard
            className={cn('size-4 shrink-0', !active && SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME)}
            strokeWidth={active ? 2.25 : 1.75}
          />
          <span className="flex-1">{t('ztc.commandCenter.title', 'Command Center')}</span>
        </button>
      </ContextMenuTrigger>
      <HideSidebarMenu onHide={() => void updateSettings({ showZtcDashboardButton: false })} />
    </ContextMenu>
  )
}
