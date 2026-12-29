// Reusable 5-toggle built-in zero-token push notification controls & morning briefing schedule for an IM channel.
import { Clock, Send, Sparkles, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  DEFAULT_IM_BRIEFING_TIME,
  isValidImBriefingTime,
  type ImBridgePushSubscriptions
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { PelagoOperatingDigestMode } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'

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
    labelFallback: 'Tool approvals, questions and pipeline decisions',
    descKey: 'pelago.imBridge.push.inlineDesc',
    descFallback:
      'Real-time file/shell approvals, multi-select & free-text Q&A, and pipeline approval gates'
  },
  {
    key: 'failFastAlerts',
    labelKey: 'pelago.imBridge.push.failFastTitle',
    labelFallback: 'Failures and tasks without progress',
    descKey: 'pelago.imBridge.push.failFastDesc',
    descFallback:
      'Alerts you right away when a delegated task or an employee reply fails or makes no progress'
  },
  {
    key: 'delegationReports',
    labelKey: 'pelago.imBridge.push.delegationsTitle',
    labelFallback: 'Delegation completion summaries',
    descKey: 'pelago.imBridge.push.delegationsDesc',
    descFallback: 'Sends a summary card when a delegated task is finished. Uses no model credit'
  },
  {
    key: 'briefingDigests',
    labelKey: 'pelago.imBridge.push.briefingTitle',
    labelFallback: 'Daily briefing and scheduled tasks',
    descKey: 'pelago.imBridge.push.briefingDesc',
    descFallback:
      'Sends the daily briefing and a summary of scheduled tasks to your direct chat at your set time. The briefing can be an AI summary or counts only'
  }
]

export function PelagoImPushToggles({
  subscriptions,
  briefingTime,
  canSendBriefing = false,
  digestMode,
  onDigestModeChange,
  disabled,
  onToggle,
  onBriefingTimeChange,
  onSendBriefingNow
}: {
  subscriptions: ImBridgePushSubscriptions
  briefingTime?: string
  canSendBriefing?: boolean
  digestMode?: PelagoOperatingDigestMode
  onDigestModeChange?: (mode: PelagoOperatingDigestMode) => void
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
        {t('pelago.imBridge.push.sectionTitle', 'Built-in pushes')}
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
                  <label className="inline-flex min-w-0 flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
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
                {digestMode && onDigestModeChange ? (
                  <div className="flex w-full flex-wrap items-center justify-between gap-2 pt-1 text-2xs text-muted-foreground">
                    <span>
                      {t(
                        'pelago.imBridge.push.briefingModeLabel',
                        'Briefing style (shared across channels)'
                      )}
                    </span>
                    <div
                      role="group"
                      aria-label={t('pelago.imBridge.push.briefingModeLabel', 'Briefing style (shared across channels)')}
                      className="inline-flex items-center gap-1"
                    >
                      <Button
                        type="button"
                        size="xs"
                        variant={digestMode === 'ai' ? 'secondary' : 'ghost'}
                        disabled={disabled}
                        aria-pressed={digestMode === 'ai'}
                        onClick={() => onDigestModeChange('ai')}
                      >
                        <Sparkles className="size-3 text-primary" aria-hidden />
                        <span>{t('pelago.digest.modeAiShort', 'AI Summary')}</span>
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant={digestMode === 'zero_token' ? 'secondary' : 'ghost'}
                        disabled={disabled}
                        aria-pressed={digestMode === 'zero_token'}
                        onClick={() => onDigestModeChange('zero_token')}
                      >
                        <Zap className="size-3" aria-hidden />
                        <span>{t('pelago.digest.modeZeroShort', 'Counts only')}</span>
                      </Button>
                    </div>
                  </div>
                ) : null}
                <p className="w-full text-3xs text-muted-foreground">
                  {t(
                    'pelago.imBridge.push.desktopSharedHint',
                    'The same briefing as on Home, at no extra model cost. To set one time for both, open Briefings in Automations.'
                  )}
                </p>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  )
}
