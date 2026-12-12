// Reusable 5-toggle built-in zero-token push notification controls for an IM Bridge channel.
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { ImBridgePushSubscriptions } from '../../../../shared/im-bridge/im-bridge-schemas'

type PushToggleItem = {
  key: keyof ImBridgePushSubscriptions
  labelKey: string
  labelFallback: string
  descKey: string
  descFallback: string
}

const PUSH_ITEMS: readonly PushToggleItem[] = [
  {
    key: 'governanceApprovals',
    labelKey: 'pelago.imBridge.push.governanceTitle',
    labelFallback: 'Governance proposals',
    descKey: 'pelago.imBridge.push.governanceDesc',
    descFallback: 'Approve or reject team org and rule proposals remotely'
  },
  {
    key: 'inlineToolApprovals',
    labelKey: 'pelago.imBridge.push.inlineTitle',
    labelFallback: 'Agent tool approvals & questions',
    descKey: 'pelago.imBridge.push.inlineDesc',
    descFallback: 'Real-time file edit, shell approval & single-choice cards'
  },
  {
    key: 'failFastAlerts',
    labelKey: 'pelago.imBridge.push.failFastTitle',
    labelFallback: 'Fail-fast & stall alerts',
    descKey: 'pelago.imBridge.push.failFastDesc',
    descFallback: 'Instant alerts when a delegation or agent turn fails or stalls'
  },
  {
    key: 'delegationReports',
    labelKey: 'pelago.imBridge.push.delegationsTitle',
    labelFallback: 'Delegation completion summaries',
    descKey: 'pelago.imBridge.push.delegationsDesc',
    descFallback: 'Zero-token summary cards when delegated work finishes'
  },
  {
    key: 'briefingDigests',
    labelKey: 'pelago.imBridge.push.briefingTitle',
    labelFallback: 'Daily morning briefing & routine digests',
    descKey: 'pelago.imBridge.push.briefingDesc',
    descFallback:
      'Push 0-token morning operating briefing (09:00 local) & completed scheduled summaries to your DM'
  }
]

export function PelagoImPushToggles({
  subscriptions,
  disabled,
  onToggle
}: {
  subscriptions: ImBridgePushSubscriptions
  disabled: boolean
  onToggle: (key: keyof ImBridgePushSubscriptions, checked: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
        {t('pelago.imBridge.push.sectionTitle', 'Built-in pushes (0-token)')}
      </h4>
      <div className="divide-y divide-border rounded-lg border border-border bg-background/50">
        {PUSH_ITEMS.map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-foreground">
                {t(item.labelKey, item.labelFallback)}
              </div>
              <div className="text-3xs text-muted-foreground">
                {t(item.descKey, item.descFallback)}
              </div>
            </div>
            <Switch
              checked={subscriptions[item.key]}
              disabled={disabled}
              onCheckedChange={(checked) => onToggle(item.key, checked)}
              aria-label={t(item.labelKey, item.labelFallback)}
            />
          </div>
        ))}
      </div>
    </div>
  )
}
