// Shared live UsageRosterPanel wrapper for Pelago's quota popover (account switchers, details, manage accounts, hide/show service).
import { ChevronRight, EyeOff, Plus, Settings } from 'lucide-react'
import { AntigravitySwitcherMenu } from '@/components/status-bar/accounts/AntigravitySwitcherMenu'
import { ClaudeSwitcherMenu } from '@/components/status-bar/accounts/ClaudeSwitcherMenu'
import { CodexSwitcherMenu } from '@/components/status-bar/accounts/CodexSwitcherMenu'
import {
  isStatusBarItemAvailable,
  isZcodeStatusBarItemAvailable
} from '@/components/status-bar/composition/status-bar-agent-gating'
import type { useStatusBarController } from '@/components/status-bar/composition/use-status-bar-controller'
import { isOwnerNotSetUpPlaceholder } from '@/components/status-bar/usage/owner-usage-rate-limits'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import { ProviderDetailsMenu } from '@/components/status-bar/usage/ProviderDetailsMenu'
import { UsageRosterPanel } from '@/components/status-bar/usage/UsageRosterPanel'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { EXTERNAL_STATUS_BAR_USAGE_PROVIDERS } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { getProviderDisplayName } from '../../../shared/agent-usage/display/usage-provider-windows'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { quotaIsBeingRead } from './pelago-quota-pools'

export type PelagoStatusBarController = NonNullable<ReturnType<typeof useStatusBarController>>

function getAvailableUsageProviders(
  controller: PelagoStatusBarController
): ProviderRateLimits['provider'][] {
  return EXTERNAL_STATUS_BAR_USAGE_PROVIDERS.filter((id) =>
    id === 'zcode'
      ? isZcodeStatusBarItemAvailable(
          controller.detectedAgentIds,
          controller.ownerUsage.rateLimits.zcodePlanApiKeyConfigured,
          controller.enabledExternalAgents
        )
      : isStatusBarItemAvailable(id, controller.detectedAgentIds, controller.enabledExternalAgents)
  )
}

export function PelagoUsageRosterPanelContent({
  controller,
  onAddService,
  emptyNote = null,
  onOpenSettings
}: {
  controller: PelagoStatusBarController
  onAddService?: () => void
  emptyNote?: string | null
  onOpenSettings?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const availableProviders = getAvailableUsageProviders(controller)
  const actionsAvailable =
    controller.remoteOwner === null ||
    controller.remoteOwner.environmentId !== null ||
    controller.remoteOwner.wslDistro !== undefined

  const reading =
    controller.anyFetching ||
    quotaIsBeingRead(controller.enabledExternalAgents, controller.ownerUsage.rateLimits)

  return (
    <div className="w-full">
      {controller.rosterProviders.length > 0 ? (
        <UsageRosterPanel
          actionsAvailable={actionsAvailable}
          providers={controller.rosterProviders}
          display={controller.usagePercentageDisplay}
          // Every pool with its own number: one summary would name a pool that nobody works with.
          statusBarUsageMode="verbose"
          isRefreshing={controller.isRefreshing || controller.anyFetching}
          onRefresh={controller.handleRefresh}
          onOpenProvider={controller.handleOpenProviderAccounts}
          onSignIn={controller.handleOpenProviderAccounts}
          canSignIn={controller.canSignInFromUsageRow}
          onManageAccounts={controller.handleManageAccounts}
          onUsageDetails={controller.handleUsageDetails}
          renderRow={(p, rowNode) => {
            if (isOwnerNotSetUpPlaceholder(p)) {
              return null
            }
            if (p.provider === 'claude') {
              return (
                <ClaudeSwitcherMenu
                  claude={p}
                  ownerUsage={controller.ownerUsage}
                  asSubmenu
                  triggerContent={rowNode}
                />
              )
            }
            if (p.provider === 'codex') {
              return (
                <CodexSwitcherMenu
                  codex={p}
                  ownerUsage={controller.ownerUsage}
                  asSubmenu
                  triggerContent={rowNode}
                />
              )
            }
            if (p.provider === 'antigravity') {
              return (
                <AntigravitySwitcherMenu
                  antigravity={p}
                  ownerUsage={controller.ownerUsage}
                  asSubmenu
                  triggerContent={rowNode}
                />
              )
            }
            return (
              <ProviderDetailsMenu
                provider={p}
                asSubmenu
                triggerContent={rowNode}
                ariaLabel={t(
                  'auto.components.status.bar.UsageRosterPanel.openDetails',
                  'Open usage details'
                )}
              />
            )
          }}
        />
      ) : (
        <div className="flex flex-col gap-2 px-3.5 py-3 text-xs">
          <div className="text-[13px] font-semibold text-foreground">
            {t('pelago.quotaCard.titleEmpty', 'Model quota')}
          </div>
          <p className="text-xs text-muted-foreground">
            {reading
              ? t('pelago.quotaCard.loading', 'Loading…')
              : (emptyNote ?? t('pelago.quotaCard.emptyText', 'No model services yet'))}
          </p>
          {onAddService && !reading && emptyNote === null ? (
            <DropdownMenuItem
              data-pelago-quota-popover-add=""
              onSelect={onAddService}
              className="justify-between"
            >
              <span className="inline-flex items-center gap-2">
                <Plus className="size-3.5" aria-hidden />
                <span>{t('pelago.quotaCard.addService', 'Add service')}</span>
              </span>
              <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
            </DropdownMenuItem>
          ) : null}
        </div>
      )}

      {availableProviders.length > 0 ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger
              data-pelago-quota-visible-services=""
              className="w-full"
            >
              <EyeOff className="size-3.5 text-muted-foreground" aria-hidden />
              <span>{t('pelago.quotaCard.visibleServices', 'Visible services')}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent sideOffset={6}>
              {availableProviders.map((providerId) => (
                <DropdownMenuCheckboxItem
                  key={providerId}
                  checked={controller.statusBarItems.includes(providerId)}
                  onCheckedChange={() => {
                    controller.recordFeatureInteraction('usage-tracking')
                    controller.toggleStatusBarItem(providerId)
                  }}
                >
                  <ProviderIcon provider={providerId} size={14} />
                  <span>{getProviderDisplayName(providerId)}</span>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </>
      ) : null}

      {onOpenSettings ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-pelago-quota-popover-settings=""
            onSelect={onOpenSettings}
            className="w-full justify-between"
          >
            <span className="inline-flex items-center gap-2">
              <Settings className="size-3.5 text-muted-foreground" aria-hidden />
              <span>{t('pelago.quotaCard.openSettings', 'Settings')}</span>
            </span>
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
          </DropdownMenuItem>
        </>
      ) : null}
    </div>
  )
}
