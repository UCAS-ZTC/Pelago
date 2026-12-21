import React from 'react'
import { AlertTriangle, ChevronDown, PanelsTopLeft, Search } from 'lucide-react'
import { FloatingTerminalIconContextMenu } from '@/components/floating-terminal/trigger/FloatingTerminalIconContextMenu'
import { TOGGLE_FLOATING_TERMINAL_EVENT } from '@/components/floating-terminal/workspace/floating-workspace-open-intent'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '@/components/status-bar/composition/status-bar-context-menu-policy'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import { getUsageChipDescription } from '@/components/status-bar/usage/UsageErrorAlert'
import { getUsageHeadlineSection } from '@/components/status-bar/usage/usage-headline-sections'
import { formatBareUsagePercentage } from '@/components/status-bar/usage/usage-percentage-label'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { withShortcutHint } from '@/lib/keyboard/with-shortcut-hint'
import { useAppStore } from '@/store/index'
import { formatPrepaidBalanceSummary } from '../../../shared/agent-usage/display/prepaid-balance-format'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { isUsageStatusNotice } from '../../../shared/agent-usage/status-copy/usage-error-copy'

export function openQuotaSettingsPane(pane: 'servers' | 'models'): void {
  void leaveSettingsThen(
    () => useAppStore.getState().activeView === 'settings',
    () => {
      const s = useAppStore.getState()
      s.openSettingsTarget({ pane, repoId: null })
      if (s.activeView !== 'settings') {
        s.openSettingsPage()
      }
    }
  )
}

export function UsageDisplayTogglePill({
  display
}: {
  display: 'used' | 'remaining'
}): React.JSX.Element {
  const t = useTranslate()
  const setUsagePercentageDisplay = useAppStore((s) => s.setUsagePercentageDisplay)
  const label =
    display === 'used'
      ? t('auto.components.status.bar.usageUnitLabel.used', 'Used')
      : t('auto.components.status.bar.usageUnitLabel.remaining', 'Remaining')

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-quota-unit-toggle=""
          aria-label={t('pelago.quotaBar.unitToggleAria', 'Quota percentage display: {{label}}', {
            label
          })}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/65 bg-muted/55 px-2 text-3xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>{label}</span>
          <ChevronDown className="size-2.5 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side="top"
        align="start"
        sideOffset={6}
      >
        <DropdownMenuRadioGroup
          value={display}
          onValueChange={(value) => {
            if (value === 'remaining' || value === 'used') {
              setUsagePercentageDisplay(value)
            }
          }}
        >
          <DropdownMenuRadioItem value="remaining" indicator="check">
            {t('pelago.quotaBar.unitRemaining', 'Show remaining %')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="used" indicator="check">
            {t('pelago.quotaBar.unitUsed', 'Show used %')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ModelFabricPill({ bordered = true }: { bordered?: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-pelago-model-fabric-pill=""
      title={t('pelago.quotaBar.openModelsTip', 'Open Model Routing & Tier Policy')}
      onClick={() => openQuotaSettingsPane('models')}
      className={cn(
        'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full text-2xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        bordered ? 'border border-border/60 bg-muted/65 px-2.5' : 'px-2'
      )}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
      <span className="shrink-0 whitespace-nowrap">
        {t('pelago.quotaBar.modelFabric', 'Model Routing Center')}
      </span>
    </button>
  )
}

export function DockQuickSearchButton(): React.JSX.Element {
  const t = useTranslate()
  const searchShortcutCombo = useShortcutKeyComboDetails('worktree.palette')[0] ?? null
  return (
    <button
      type="button"
      data-pelago-dock-search=""
      onClick={() => useAppStore.getState().openModal?.('worktree-palette')}
      title={t('pelago.quotaBar.quickCommandTip', 'Open quick search & commands')}
      aria-label={t('pelago.topbar.search', 'Search')}
      className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Search className="size-3 shrink-0" aria-hidden />
      {searchShortcutCombo ? (
        <span className="hidden sm:inline-flex">
          <ShortcutKeyCombo
            keys={searchShortcutCombo.keys}
            doubleTap={searchShortcutCombo.doubleTap}
            size="compact"
          />
        </span>
      ) : (
        <span className="hidden sm:inline">{t('pelago.topbar.search', 'Search')}</span>
      )}
    </button>
  )
}

export function DockFloatingTerminalButton({
  actionLabel,
  shortcut,
  showAttentionDot,
  variant = 'dock'
}: {
  actionLabel: string
  shortcut: string | null
  showAttentionDot: boolean
  variant?: 'dock' | 'compact'
}): React.JSX.Element {
  const t = useTranslate()
  const ariaLabel = showAttentionDot
    ? t(
        'auto.components.status.bar.StatusBar.floatingTerminalNewActivity',
        '{{label}}, new activity',
        { label: actionLabel }
      )
    : actionLabel

  return (
    <span {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS} className="inline-flex shrink-0 items-center">
      <FloatingTerminalIconContextMenu currentLocation="status-bar" className="relative inline-flex">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(
                'relative inline-flex shrink-0 cursor-pointer items-center justify-center transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                variant === 'dock'
                  ? 'size-6 rounded-full text-muted-foreground'
                  : 'size-[18px] rounded border border-border/75 bg-secondary/80 text-secondary-foreground'
              )}
              aria-label={ariaLabel}
              onClick={() => {
                window.dispatchEvent(new CustomEvent(TOGGLE_FLOATING_TERMINAL_EVENT))
              }}
            >
              <PanelsTopLeft className="size-3.5" aria-hidden />
              {showAttentionDot ? (
                <span
                  aria-hidden
                  data-floating-terminal-attention=""
                  className="pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full bg-status-warning-text ring-1 ring-card"
                />
              ) : null}
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>
            {withShortcutHint(actionLabel, shortcut)}
          </TooltipContent>
        </Tooltip>
      </FloatingTerminalIconContextMenu>
    </span>
  )
}

export function FloatingQuotaPreviewChips({
  preview,
  totalConnected,
  usagePercentageDisplay
}: {
  preview: readonly ProviderRateLimits[]
  totalConnected: number
  usagePercentageDisplay: 'used' | 'remaining'
}): React.JSX.Element {
  const t = useTranslate()
  if (preview.length === 0) {
    return <span>{t('pelago.quotas.pillLabel', 'Model Quotas')}</span>
  }
  return (
    <span className="flex min-w-0 items-center gap-2 overflow-hidden">
      {preview.map((p) => {
        const headline = getUsageHeadlineSection(p, t, 'all')
        const errDesc = getUsageChipDescription(p, t)
        return (
          <span key={p.provider} className="inline-flex shrink-0 items-center gap-1">
            <ProviderIcon provider={p.provider} size={12} />
            {headline ? (
              <span className="tabular-nums">
                {formatBareUsagePercentage(headline.window.usedPercent, usagePercentageDisplay, t)}
              </span>
            ) : p.prepaidBalance ? (
              <span className="tabular-nums">{formatPrepaidBalanceSummary(p.prepaidBalance)}</span>
            ) : p.status === 'unavailable' || isUsageStatusNotice(p) ? (
              <span className="text-muted-foreground tabular-nums">--</span>
            ) : errDesc ? (
              <AlertTriangle className="size-3 text-status-warning-text" aria-label={errDesc} />
            ) : p.status === 'fetching' ? (
              <span className="text-muted-foreground">···</span>
            ) : (
              <span className="text-muted-foreground tabular-nums">—</span>
            )}
          </span>
        )
      })}
      {totalConnected > preview.length ? (
        <span className="text-muted-foreground tabular-nums">
          {`+${totalConnected - preview.length}`}
        </span>
      ) : null}
    </span>
  )
}
