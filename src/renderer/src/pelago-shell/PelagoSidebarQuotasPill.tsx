// Quiet sidebar-footer Quotas pill reusing the real 12-provider UsageRosterPanel when the bottom status bar is hidden.
import { useEffect, useMemo, useRef } from 'react'
import { Gauge } from 'lucide-react'
import {
  exitPelagoZenMode,
  getPelagoExperienceMode
} from '@/app-shell/appearance/pelago-experience-mode-store'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '@/components/status-bar/composition/status-bar-context-menu-policy'
import { useStatusBarControllerWithOwner } from '@/components/status-bar/composition/use-status-bar-controller'
import {
  isOwnerNotSetUpPlaceholder,
  isOwnerReturnToLocal
} from '@/components/status-bar/usage/owner-usage-rate-limits'
import { isUsageUrgent } from '@/components/status-bar/usage/StatusBarProviderSegment'
import { useAccountOwnerUsage } from '@/components/status-bar/usage/use-owner-usage-rate-limits'
import { useTranslate } from '@/i18n/use-translate'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import {
  accountOwnerFor,
  wslHostDistroForTarget
} from '@/runtime/provider-accounts/ownership/wsl-host-account-owner'
import { runtimeRpcTargetForAuthorityKey } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store/index'
import { hasAnyEnabledExternalAgents } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../shared/agent-launch/catalog/tui-agent'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  setPelagoStatusBarMode,
  shouldKeepPelagoQuotaPollingActive,
  usePelagoStatusBarMode
} from './pelago-shell-preferences'
import { PelagoUsageRosterPanelContent } from './PelagoUsageRosterPanelContent'

function PelagoShowStatusBarButton({ compact }: { compact: boolean }): React.JSX.Element {
  const t = useTranslate()
  const label = t('pelago.quotas.pillLabel', 'Model Quotas')
  const handleShowBar = () => {
    if (getPelagoExperienceMode() === 'zen') {
      exitPelagoZenMode()
    }
    useAppStore.getState().setStatusBarVisible(true)
    setPelagoStatusBarMode('always')
  }
  if (compact) {
    return (
      <button
        type="button"
        data-pelago-sidebar-quotas=""
        aria-label={label}
        title={label}
        onClick={handleShowBar}
        className="flex size-8 items-center justify-center rounded-lg text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/65 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      >
        <Gauge className="size-3.5" aria-hidden />
      </button>
    )
  }
  return (
    <button
      type="button"
      data-pelago-sidebar-quotas=""
      onClick={handleShowBar}
      className="flex w-full items-center justify-between gap-2 rounded-lg border border-sidebar-border bg-card/60 px-2.5 py-1.5 text-2xs text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
    >
      <span className="inline-flex items-center gap-1.5 font-medium">
        <Gauge className="size-3.5 shrink-0" aria-hidden />
        <span>{label}</span>
      </span>
      <span className="text-3xs">{t('pelago.quotas.showBar', 'Show bar')}</span>
    </button>
  )
}

function PelagoSidebarQuotasPillLive({
  hostId,
  compact
}: {
  hostId: ExecutionHostId
  compact: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const localRateLimits = useAppStore((s) => s.rateLimits)
  const ownerTarget = useMemo(() => runtimeRpcTargetForAuthorityKey(hostId), [hostId])
  const wslHostDistro = useAppStore((s) =>
    ownerTarget ? wslHostDistroForTarget(ownerTarget, s.runtimeEnvironments) : null
  )
  const owner = useMemo(
    () => (ownerTarget ? accountOwnerFor(ownerTarget, wslHostDistro) : null),
    [ownerTarget, wslHostDistro]
  )
  const previousOwnerRef = useRef(owner)
  useEffect(() => {
    const returnedToLocal = isOwnerReturnToLocal(previousOwnerRef.current, owner)
    previousOwnerRef.current = owner
    if (returnedToLocal) {
      void window.api.rateLimits
        .refreshOnOwnerReturn()
        .catch((error) => console.warn('[usage] owner-return refresh failed', error))
    }
  }, [owner])

  const hostLabel = useAppStore((s) => selectExecutionHostDisplayLabel(s, hostId))
  const ownerUsage = useAccountOwnerUsage(owner, localRateLimits, hostLabel)
  const controller = useStatusBarControllerWithOwner(false, ownerUsage)

  if (!controller) {
    return <PelagoShowStatusBarButton compact={compact} />
  }

  const urgentCount = controller.rosterProviders.filter(isUsageUrgent).length
  const connectedCount = controller.rosterProviders.filter(
    (p) => !isOwnerNotSetUpPlaceholder(p) && !p.usageMetadata?.unverifiableOwner
  ).length

  return (
    <DropdownMenu
      open={controller.usageMenuOpen}
      onOpenChange={controller.handleUsageMenuOpenChange}
      modal={false}
    >
      <DropdownMenuTrigger asChild>
        {compact ? (
          <button
            type="button"
            data-pelago-sidebar-quotas=""
            aria-label={t('pelago.quotas.pillLabel', 'Model Quotas')}
            title={t('pelago.quotas.pillLabel', 'Model Quotas')}
            className="relative flex size-8 items-center justify-center rounded-lg text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/65 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Gauge className="size-3.5" aria-hidden />
            {urgentCount > 0 ? (
              <span
                aria-hidden
                className="absolute top-1 right-1 size-1.5 rounded-full bg-destructive"
              />
            ) : null}
          </button>
        ) : (
          <button
            type="button"
            data-pelago-sidebar-quotas=""
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-sidebar-border bg-card/70 px-2.5 py-1.5 text-2xs text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Gauge
                className={
                  urgentCount > 0
                    ? 'size-3.5 shrink-0 text-primary'
                    : 'size-3.5 shrink-0 text-sidebar-foreground/75'
                }
                aria-hidden
              />
              <span>{t('pelago.quotas.pillLabel', 'Model Quotas')}</span>
            </span>
            <span className="text-3xs text-sidebar-foreground/75 tabular-nums">
              {urgentCount > 0
                ? t('pelago.quotas.lowCount', '{{count}} low', { count: urgentCount })
                : connectedCount > 0
                  ? t('pelago.quotas.activeCount', '{{count}} active', { count: connectedCount })
                  : t('pelago.quotas.check', 'Inspect')}
            </span>
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
        variant="picker"
        className="w-[440px] max-w-[calc(100vw-1rem)]"
        onPointerDownOutside={controller.usageMenuFocusHandoff.onPointerDownOutside}
        onCloseAutoFocus={controller.usageMenuFocusHandoff.onCloseAutoFocus}
      >
        <PelagoUsageRosterPanelContent controller={controller} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const EMPTY_EXTERNAL_AGENTS: readonly TuiAgent[] = []

export function PelagoSidebarQuotasPill({
  hostId,
  compact = false
}: {
  hostId: ExecutionHostId
  compact?: boolean
}): React.JSX.Element | null {
  // Skip live remote account/WSL subscriptions when hidden or when Plan A has no enabled external agents.
  const statusBarVisible = useAppStore((s) => s.statusBarVisible)
  const statusBarMode = usePelagoStatusBarMode()
  const rawEnabledExternalAgents = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const enabledExternalAgents = rawEnabledExternalAgents ?? EMPTY_EXTERNAL_AGENTS
  const didReconcileLegacyHiddenRef = useRef(false)
  const prevStatusBarVisibleRef = useRef(statusBarVisible)

  useEffect(() => {
    const prevVisible = prevStatusBarVisibleRef.current
    prevStatusBarVisibleRef.current = statusBarVisible

    // External toggle (e.g. View -> Appearance -> Show Status Bar) transitioned false -> true while hidden:
    // promote mode to 'always' cleanly instead of snapping statusBarVisible back to false.
    if (!prevVisible && statusBarVisible && statusBarMode === 'hidden') {
      didReconcileLegacyHiddenRef.current = true
      setPelagoStatusBarMode('always')
      return
    }

    // One-time initial-mount migration for legacy profiles saved with mode='hidden' and statusBarVisible=true.
    if (!didReconcileLegacyHiddenRef.current) {
      didReconcileLegacyHiddenRef.current = true
      if (
        statusBarMode === 'hidden' &&
        statusBarVisible &&
        typeof window !== 'undefined' &&
        typeof window.api?.ui?.set === 'function'
      ) {
        useAppStore.getState().setStatusBarVisible(false)
      }
    }
  }, [statusBarMode, statusBarVisible])

  if (!hasAnyEnabledExternalAgents(enabledExternalAgents)) {
    return null
  }
  const pollingActive = shouldKeepPelagoQuotaPollingActive({
    storeVisible: statusBarVisible,
    mode: statusBarMode,
    enabledExternalAgents
  })
  if (!pollingActive) {
    return <PelagoShowStatusBarButton compact={compact} />
  }
  return <PelagoSidebarQuotasPillLive hostId={hostId} compact={compact} />
}
