// Reusable 5-toggle built-in zero-token push notification controls & morning briefing schedule for an IM channel.
import { Clock, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  DEFAULT_IM_BRIEFING_TIME,
  isValidImBriefingTime,
  type ImBridgePushSubscriptions
} from '../../../../shared/im-bridge/im-bridge-schemas'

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
      'Push 0-token morning operating briefing at your local time & completed scheduled summaries to your DM'
  }
]

export function PelagoImPushToggles({
  subscriptions,
  briefingTime,
  canSendBriefing = false,
  disabled,
  onToggle,
  onBriefingTimeChange,
  onSendBriefingNow
}: {
  subscriptions: ImBridgePushSubscriptions
  briefingTime?: string
  canSendBriefing?: boolean
  disabled: boolean
  onToggle: (key: keyof ImBridgePushSubscriptions, checked: boolean) => void
  onBriefingTimeChange?: (time: string) => void
  onSendBriefingNow?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeBriefingTime =
    briefingTime && isValidImBriefingTime(briefingTime) ? briefingTime : DEFAULT_IM_BRIEFING_TIME

  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
        {t('pelago.imBridge.push.sectionTitle', 'Built-in pushes (0-token)')}
      </h4>
      <div className="divide-y divide-border rounded-lg border border-border bg-background/50">
        {PUSH_ITEMS.map((item) => (
          <div key={item.key} className="flex flex-col gap-2 px-3 py-2">
            <div className="flex items-center justify-between gap-3">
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
            {item.key === 'briefingDigests' && (onBriefingTimeChange || onSendBriefingNow) ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                {onBriefingTimeChange ? (
                  <label className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
                    <Clock className="size-3 shrink-0" aria-hidden />
                    <span>{t('pelago.imBridge.push.briefingTimeLabel', 'Daily send time')}</span>
                    <input
                      type="time"
                      value={activeBriefingTime}
                      disabled={disabled}
                      onChange={(e) => {
                        const val = e.target.value.trim()
                        if (isValidImBriefingTime(val)) {
                          onBriefingTimeChange(val)
                        }
                      }}
                      className="h-7 min-w-36 rounded border border-border bg-card px-2 font-mono text-2xs text-foreground"
                    />
                  </label>
                ) : null}
                {onSendBriefingNow ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={disabled || !canSendBriefing}
                    onClick={onSendBriefingNow}
                  >
                    <Send className="size-3" aria-hidden />
                    <span>{t('pelago.imBridge.push.sendBriefingNow', 'Send briefing now')}</span>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  )
}
