// Shared live 12-provider UsageRosterPanel wrapper with Claude/Codex/Antigravity account switchers.
import { AntigravitySwitcherMenu } from '@/components/status-bar/accounts/AntigravitySwitcherMenu'
import { ClaudeSwitcherMenu } from '@/components/status-bar/accounts/ClaudeSwitcherMenu'
import { CodexSwitcherMenu } from '@/components/status-bar/accounts/CodexSwitcherMenu'
import type { useStatusBarController } from '@/components/status-bar/composition/use-status-bar-controller'
import { isOwnerNotSetUpPlaceholder } from '@/components/status-bar/usage/owner-usage-rate-limits'
import { ProviderDetailsMenu } from '@/components/status-bar/usage/ProviderDetailsMenu'
import { UsageRosterPanel } from '@/components/status-bar/usage/UsageRosterPanel'
import { useTranslate } from '@/i18n/use-translate'

export type PelagoStatusBarController = NonNullable<ReturnType<typeof useStatusBarController>>

export function PelagoUsageRosterPanelContent({
  controller
}: {
  controller: PelagoStatusBarController
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <UsageRosterPanel
      actionsAvailable={
        controller.remoteOwner === null ||
        controller.remoteOwner.environmentId !== null ||
        controller.remoteOwner.wslDistro !== undefined
      }
      providers={controller.rosterProviders}
      display={controller.usagePercentageDisplay}
      statusBarUsageMode={controller.statusBarUsageMode}
      onStatusBarUsageModeChange={controller.setStatusBarUsageMode}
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
  )
}
