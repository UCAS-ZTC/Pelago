// Company Mode model quota entry (sidebar card, collapsed rail button, or topbar button) reusing useStatusBarController with zero extra polling.
import React, { useCallback, useMemo, useState } from 'react'
import { ChevronRight, Plus, Settings } from 'lucide-react'
import { toast } from 'sonner'
import { usePelagoZenHidesChrome } from '@/app-shell/appearance/pelago-experience-mode-store'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '@/components/status-bar/composition/status-bar-context-menu-policy'
import { useStatusBarController } from '@/components/status-bar/composition/use-status-bar-controller'
import { useResetCountdownClock } from '@/components/status-bar/usage/useResetCountdownClock'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { hasAnyEnabledExternalAgents } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { getUsageWindowSections } from '../../../shared/agent-usage/display/usage-provider-windows'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { buildPelagoQuotaCardModel } from './pelago-quota-card-model'
import { PelagoQuotaCardView } from './PelagoQuotaCardView'
import { PelagoQuotaCompactEntry } from './PelagoQuotaCompactTriggers'
import { setPelagoQuotaVisible, usePelagoQuotaVisible } from './pelago-shell-preferences'
import { useMediaQueryMatch } from './pelago-stage-geometry'
import { PelagoUsageRosterPanelContent } from './PelagoUsageRosterPanelContent'
import { quotaIsBeingRead, readingOfPoolsInUse } from './pelago-quota-pools'
import { useQuotaAgents, useQuotaEmployees } from './use-quota-agents'
import { useQuotaEmptyNote } from './use-quota-empty-note'

export type PelagoQuotaEntryVariant = 'card' | 'rail' | 'topbar'

const SHORT_WINDOW_HEIGHT_QUERY = '(max-height: 600px)'

function openPelagoSettingsPane(pane: 'appearance' | 'agents' | 'accounts'): void {
  void leaveSettingsThen(
    () => useAppStore.getState().activeView === 'settings',
    () => {
      const store = useAppStore.getState()
      store.openSettingsTarget({ pane, repoId: null })
      if (store.activeView !== 'settings') {
        store.openSettingsPage()
      }
    }
  )
}

function popoverPlacementFor(variant: PelagoQuotaEntryVariant): {
  side: 'top' | 'right' | 'bottom'
  align: 'start' | 'end'
} {
  return variant === 'topbar'
    ? { side: 'bottom', align: 'start' }
    : { side: 'right', align: 'end' }
}

function useHideQuotaAction(): () => void {
  const t = useTranslate()
  return useCallback(() => {
    setPelagoQuotaVisible(false)
    toast.info(
      t(
        'pelago.quotaCard.hiddenToast',
        'Model quota hidden. Turn it back on in Settings → Appearance.'
      )
    )
  }, [t])
}

/** Static empty entry rendered when no external agents are enabled — mounts ZERO usage hooks or polling. */
function PelagoQuotaEntryEmpty({
  variant,
  onHide
}: {
  variant: PelagoQuotaEntryVariant
  onHide: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const emptyNote = useQuotaEmptyNote()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false)
  const placement = popoverPlacementFor(variant)
  const emptyModel = useMemo(
    () =>
      buildPelagoQuotaCardModel([], {
        display: 'remaining',
        now: 0,
        intlLocale,
        t,
        maxVisible: 3
      }),
    [intlLocale, t]
  )
  const openAgentsSettings = useCallback(() => {
    setDetailsOpen(false)
    openPelagoSettingsPane('agents')
  }, [])
  const openAppearanceSettings = useCallback(() => {
    setDetailsOpen(false)
    setActionsMenuOpen(false)
    openPelagoSettingsPane('appearance')
  }, [])
  const handleHide = useCallback(() => {
    setDetailsOpen(false)
    setActionsMenuOpen(false)
    onHide()
  }, [onHide])
  const handleActionsOpenChange = useCallback((next: boolean) => {
    if (next) {
      setDetailsOpen(false)
    }
    setActionsMenuOpen(next)
  }, [])

  const popoverContent = (
    <DropdownMenuContent
      {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
      side={placement.side}
      align={placement.align}
      sideOffset={8}
      collisionPadding={{ top: 10, bottom: 10, left: 10, right: 10 }}
      variant="picker"
      className="w-[360px] max-w-[calc(100vw-20px)]"
    >
      <div className="flex flex-col gap-2 px-3.5 py-3 text-xs">
        <div className="text-[13px] font-semibold text-foreground">
          {t('pelago.quotaCard.titleEmpty', 'Model quota')}
        </div>
        <p className="text-xs text-muted-foreground">
          {emptyNote ?? t('pelago.quotaCard.emptyText', 'No model services yet')}
        </p>
        <DropdownMenuItem
          data-pelago-quota-popover-add=""
          onSelect={openAgentsSettings}
          className="justify-between"
        >
          <span className="inline-flex items-center gap-2">
            <Plus className="size-3.5" aria-hidden />
            <span>{t('pelago.quotaCard.addService', 'Add service')}</span>
          </span>
          <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        </DropdownMenuItem>
      </div>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        data-pelago-quota-popover-settings=""
        onSelect={openAppearanceSettings}
        className="w-full justify-between"
      >
        <span className="inline-flex items-center gap-2">
          <Settings className="size-3.5 text-muted-foreground" aria-hidden />
          <span>{t('pelago.quotaCard.openSettings', 'Settings')}</span>
        </span>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
      </DropdownMenuItem>
    </DropdownMenuContent>
  )

  if (variant === 'card') {
    return (
      <DropdownMenu open={detailsOpen} onOpenChange={setDetailsOpen} modal={false}>
        <PelagoQuotaCardView
          model={emptyModel}
          display="remaining"
          emptyNote={emptyNote}
          isRefreshing={false}
          actionsMenuOpen={actionsMenuOpen}
          onActionsMenuOpenChange={handleActionsOpenChange}
          onOpenDetails={() => setDetailsOpen(true)}
          onRetry={() => {}}
          onSignIn={() => openAgentsSettings()}
          onAddService={openAgentsSettings}
          onHide={handleHide}
          onOpenSettings={openAppearanceSettings}
          renderHeaderTrigger={(button) => (
            <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
          )}
        />
        {popoverContent}
      </DropdownMenu>
    )
  }

  return (
    <PelagoQuotaCompactEntry
      variant={variant}
      alertRow={null}
      detailsOpen={detailsOpen}
      onDetailsOpenChange={setDetailsOpen}
      actionsMenuOpen={actionsMenuOpen}
      onActionsMenuOpenChange={handleActionsOpenChange}
      onHide={handleHide}
      onOpenSettings={openAppearanceSettings}
      popoverContent={popoverContent}
    />
  )
}

/** Live entry mounted ONLY when visible and at least one external agent is enabled/in-use. */
function PelagoQuotaEntryLive({
  variant,
  onHide
}: {
  variant: PelagoQuotaEntryVariant
  onHide: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const controller = useStatusBarController(false)
  const emptyNote = useQuotaEmptyNote()
  const isShortWindow = useMediaQueryMatch(SHORT_WINDOW_HEIGHT_QUERY, false)
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false)

  const resetTimestamps = useMemo(
    () =>
      (controller?.rosterProviders ?? []).flatMap((provider) =>
        getUsageWindowSections(provider).flatMap((section) =>
          section.window ? [section.window.resetsAt] : []
        )
      ),
    [controller?.rosterProviders]
  )
  const now = useResetCountdownClock(resetTimestamps)
  const employees = useQuotaEmployees()
  const readings = useMemo(
    () =>
      (controller?.rosterProviders ?? []).map((reading) => readingOfPoolsInUse(reading, employees)),
    [controller?.rosterProviders, employees]
  )

  const model = useMemo(
    () =>
      buildPelagoQuotaCardModel(readings, {
        display: controller?.usagePercentageDisplay ?? 'remaining',
        now,
        intlLocale,
        t,
        maxVisible: isShortWindow ? 1 : 3
      }),
    [readings, controller?.usagePercentageDisplay, intlLocale, isShortWindow, now, t]
  )

  if (!controller) {
    return null
  }

  const placement = popoverPlacementFor(variant)
  const handleAddService = () => {
    controller.handleUsageMenuOpenChange(false)
    controller.handleManageAccounts()
  }
  const handleSignIn = (provider: ProviderRateLimits['provider']) => {
    if (controller.canSignInFromUsageRow(provider)) {
      controller.handleOpenProviderAccounts(provider)
    } else {
      controller.handleManageAccounts()
    }
  }
  const handleOpenSettings = () => {
    controller.handleUsageMenuOpenChange(false)
    setActionsMenuOpen(false)
    openPelagoSettingsPane('appearance')
  }
  const handleHide = () => {
    controller.handleUsageMenuOpenChange(false)
    setActionsMenuOpen(false)
    onHide()
  }
  const handleActionsOpenChange = (next: boolean) => {
    if (next) {
      controller.handleUsageMenuOpenChange(false)
    }
    setActionsMenuOpen(next)
  }

  const popoverContent = (
    <DropdownMenuContent
      {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
      side={placement.side}
      align={placement.align}
      sideOffset={8}
      collisionPadding={{ top: 10, bottom: 10, left: 10, right: 10 }}
      variant="picker"
      className="w-[360px] max-w-[calc(100vw-20px)]"
      onPointerDownOutside={controller.usageMenuFocusHandoff.onPointerDownOutside}
      onCloseAutoFocus={controller.usageMenuFocusHandoff.onCloseAutoFocus}
    >
      <PelagoUsageRosterPanelContent
        controller={controller}
        emptyNote={emptyNote}
        onAddService={handleAddService}
        onOpenSettings={handleOpenSettings}
      />
    </DropdownMenuContent>
  )

  if (variant === 'card') {
    return (
      <DropdownMenu
        open={controller.usageMenuOpen}
        onOpenChange={controller.handleUsageMenuOpenChange}
        modal={false}
      >
        <PelagoQuotaCardView
          model={model}
          display={controller.usagePercentageDisplay}
          emptyNote={emptyNote}
          isReading={
            controller.anyFetching ||
            quotaIsBeingRead(controller.enabledExternalAgents, controller.ownerUsage.rateLimits)
          }
          isRefreshing={controller.isRefreshing || controller.anyFetching}
          actionsMenuOpen={actionsMenuOpen}
          onActionsMenuOpenChange={handleActionsOpenChange}
          onOpenDetails={() => controller.handleUsageMenuOpenChange(true)}
          onRetry={() => void controller.handleRefresh()}
          onSignIn={handleSignIn}
          onAddService={handleAddService}
          onHide={handleHide}
          onOpenSettings={handleOpenSettings}
          renderHeaderTrigger={(button) => (
            <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
          )}
        />
        {popoverContent}
      </DropdownMenu>
    )
  }

  return (
    <PelagoQuotaCompactEntry
      variant={variant}
      alertRow={model.alertRow}
      detailsOpen={controller.usageMenuOpen}
      onDetailsOpenChange={controller.handleUsageMenuOpenChange}
      actionsMenuOpen={actionsMenuOpen}
      onActionsMenuOpenChange={handleActionsOpenChange}
      onHide={handleHide}
      onOpenSettings={handleOpenSettings}
      popoverContent={popoverContent}
    />
  )
}

export function PelagoSidebarQuotaCard({
  variant = 'card'
}: {
  variant?: PelagoQuotaEntryVariant
}): React.JSX.Element | null {
  const storeVisible = useAppStore((s) => s.statusBarVisible)
  const activeView = useAppStore((s) => s.activeView)
  const quotaVisible = usePelagoQuotaVisible()
  const zenHidesChrome = usePelagoZenHidesChrome()
  const enabledExternalAgents = useQuotaAgents()
  const handleHide = useHideQuotaAction()

  if (!storeVisible || !quotaVisible || zenHidesChrome || activeView === 'settings') {
    return null
  }
  if (!hasAnyEnabledExternalAgents(enabledExternalAgents)) {
    return <PelagoQuotaEntryEmpty variant={variant} onHide={handleHide} />
  }
  return <PelagoQuotaEntryLive variant={variant} onHide={handleHide} />
}
