// Integrated Bottom Dock header (Terminal / Ports / Checks), keyboard & drag resize handle, and auxiliary panels.
import { Suspense, useRef } from 'react'
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { keepPaneFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import { useAppStore } from '@/store/index'
import {
  setPelagoIdeBottomHeight,
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  togglePelagoIdeBottomMaximized,
  type PelagoIdeBottomTab
} from './pelago-ide-layout-store'
import { usePelagoIdePaneResize } from './use-pelago-ide-pane-resize'

const PortsPanel = lazy(() => import('@/components/right-sidebar/ports/PortsPanel'))
const ChecksPanel = lazy(() => import('@/components/right-sidebar/checks-panel/ChecksPanel'))

export function PelagoIdeBottomDockHeader({
  activeTab,
  height,
  maxHeight = 520,
  maximized
}: {
  activeTab: PelagoIdeBottomTab
  height: number
  maxHeight?: number
  maximized: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const clampedMaxHeight = Math.max(130, maxHeight)
  const clampedHeight = Math.min(clampedMaxHeight, Math.max(130, height))

  const resizeHandlers = usePelagoIdePaneResize({
    orientation: 'vertical',
    direction: -1,
    value: clampedHeight,
    min: 130,
    max: clampedMaxHeight,
    onPreview: (next) => setPelagoIdeBottomHeight(next, false),
    onCommit: (next) => setPelagoIdeBottomHeight(next, true)
  })

  const tabs: { id: PelagoIdeBottomTab; label: string }[] = [
    { id: 'terminal', label: t('pelago.ide.tabTerminal', 'Terminal') },
    { id: 'ports', label: t('pelago.ide.tabPorts', 'Ports') },
    { id: 'checks', label: t('pelago.ide.tabChecks', 'Checks') }
  ]

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let nextIndex = -1
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % tabs.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + tabs.length) % tabs.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1
    }
    if (nextIndex !== -1) {
      event.preventDefault()
      const next = tabs[nextIndex]
      if (next) {
        setPelagoIdeBottomTab(next.id)
        tabRefs.current[nextIndex]?.focus()
      }
    }
  }

  return (
    <div
      data-pelago-ide-bottom-header=""
      className="relative flex h-7 min-h-7 shrink-0 items-center justify-between border-t border-b border-border bg-sidebar/55 px-3 select-none"
    >
      {!maximized ? (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-valuenow={clampedHeight}
          aria-valuemin={130}
          aria-valuemax={clampedMaxHeight}
          aria-label={t('pelago.ide.resizeBottomPanel', 'Resize bottom terminal panel')}
          onMouseDown={resizeHandlers.onMouseDown}
          onKeyDown={resizeHandlers.onKeyDown}
          className="absolute -top-0.5 right-0 left-0 z-20 h-1.5 cursor-row-resize transition-colors hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
        />
      ) : null}

      <div
        role="tablist"
        aria-label={t('pelago.ide.bottomPanelTabsAria', 'Integrated panel tabs')}
        className="flex h-full items-center gap-4"
      >
        {tabs.map((tab, index) => {
          const selected = activeTab === tab.id
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabRefs.current[index] = node
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              data-pelago-ide-bottom-tab={tab.id}
              onClick={() => setPelagoIdeBottomTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={cn(
                'relative flex h-full cursor-pointer items-center text-2xs font-medium tracking-wide uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected
                  ? 'text-foreground after:absolute after:right-0 after:bottom-0 after:left-0 after:h-0.5 after:bg-primary'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      <div className="flex items-center gap-0.5">
        {activeTab === 'terminal' ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t('pelago.ide.newTerminal', 'New terminal')}
                {...keepPaneFocusPressProps}
                onClick={() => {
                  const s = useAppStore.getState()
                  const wtId = s.activeWorktreeId
                  if (!wtId) {
                    return
                  }
                  const gid =
                    s.activeGroupIdByWorktree[wtId] ?? s.groupsByWorktree[wtId]?.[0]?.id ?? wtId
                  void s.openNewTerminalTabInActiveWorkspace(gid)
                }}
              >
                <Plus className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {t('pelago.ide.newTerminal', 'New terminal')}
            </TooltipContent>
          </Tooltip>
        ) : null}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={
                maximized
                  ? t('pelago.ide.restoreBottomPanel', 'Restore panel height')
                  : t('pelago.ide.maximizeBottomPanel', 'Maximize panel height')
              }
              {...keepPaneFocusPressProps}
              onClick={togglePelagoIdeBottomMaximized}
            >
              {maximized ? (
                <ChevronDown className="size-3.5" aria-hidden />
              ) : (
                <ChevronUp className="size-3.5" aria-hidden />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {maximized
              ? t('pelago.ide.restoreBottomPanel', 'Restore panel height')
              : t('pelago.ide.maximizeBottomPanel', 'Maximize panel height')}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('pelago.ide.closeBottomPanel', 'Hide bottom panel')}
              {...keepPaneFocusPressProps}
              onClick={() => setPelagoIdeBottomOpen(false)}
            >
              <X className="size-3.5" aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('pelago.ide.closeBottomPanel', 'Hide bottom panel')}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

export function PelagoIdeBottomAuxPanel({
  activeTab
}: {
  activeTab: PelagoIdeBottomTab
}): React.JSX.Element | null {
  if (activeTab === 'terminal') {
    return null
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <RecoverableRenderErrorBoundary
        boundaryId={`ide.bottom.${activeTab}`}
        surface="sidebar"
        compact
        resetKey={activeTab}
      >
        <Suspense fallback={null}>
          {activeTab === 'ports' ? <PortsPanel isVisible /> : null}
          {activeTab === 'checks' ? <ChecksPanel /> : null}
        </Suspense>
      </RecoverableRenderErrorBoundary>
    </div>
  )
}
