import React from 'react'
import { ChevronDown, Gauge } from 'lucide-react'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '@/components/status-bar/composition/status-bar-context-menu-policy'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'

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
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-3xs font-medium text-foreground shadow-2xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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

export function ModelFabricPill({ bordered = false }: { bordered?: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-pelago-model-fabric-pill=""
      onClick={() => openQuotaSettingsPane('models')}
      className={cn(
        'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full text-2xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        bordered ? 'border border-border bg-card px-2.5 shadow-2xs' : 'px-2'
      )}
    >
      <Gauge className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="shrink-0 whitespace-nowrap">
        {t('pelago.quotaBar.modelFabric', 'Model Fabric')}
      </span>
    </button>
  )
}
