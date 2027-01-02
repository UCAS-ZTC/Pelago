// Beside the company policies and the memory: what new employees take over of them, and what is stored.
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { ZtcSharedBotDefaults } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { PelagoSharedBrainOverviewCard } from './PelagoSharedBrainOverviewCard'
import { useNewEmployeeInheritance } from './use-new-employee-inheritance'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoSharedBrainSideRail({
  hostId = LOCAL_EXECUTION_HOST_ID,
  target,
  bots,
  defaults,
  sharedSkillCount,
  factCount,
  topicCount,
  soulChars,
  folder,
  offline = false,
  onDefaultsUpdated,
  onSelectTab
}: {
  hostId?: string
  target?: ZtcSharedRuntimeTarget
  bots?: readonly Bot[]
  defaults: ZtcSharedBotDefaults
  sharedSkillCount: number
  factCount: number
  topicCount: number
  soulChars?: number
  folder?: string
  offline?: boolean
  onDefaultsUpdated: (next: ZtcSharedBotDefaults) => void
  onSelectTab: (tab: ZtcSharedHubTab) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { rows, isSaving } = useNewEmployeeInheritance({
    target,
    bots,
    defaults,
    onUpdated: onDefaultsUpdated
  })
  const title = t('pelago.page.newEmployeeDefaults', 'New employee defaults')

  return (
    <aside
      data-pelago-shared-brain-rail=""
      aria-label={title}
      className="flex flex-col divide-y divide-border/70 rounded-xl border border-border bg-card pelago-surface-card @[58rem]/team-pane:sticky @[58rem]/team-pane:top-0"
    >
      <section className="flex flex-col gap-3 p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="truncate text-[13px] font-semibold text-foreground">{title}</h2>
          <Button
            type="button"
            variant="link-muted"
            size="inlineText"
            onClick={() => onSelectTab('defaults')}
          >
            {t('pelago.shared.rail.allDefaults', 'All settings')}
          </Button>
        </div>
        {rows.map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate">{row.label}</span>
            <span
              className="text-2xs text-muted-foreground tabular-nums"
              title={t('pelago.shared.rail.inUseHint', 'Employees who use it now')}
            >
              {row.inUse}
            </span>
            <Switch
              checked={row.checked}
              disabled={offline || isSaving}
              aria-label={row.label}
              onCheckedChange={row.toggle}
            />
          </div>
        ))}
      </section>

      <PelagoSharedBrainOverviewCard
        factCount={factCount}
        topicCount={topicCount}
        soulChars={soulChars}
        sharedSkillCount={sharedSkillCount}
        folder={folder}
        isLocalHost={target?.kind !== 'environment' && hostId === LOCAL_EXECUTION_HOST_ID}
        onSelectTab={onSelectTab}
      />
    </aside>
  )
}
