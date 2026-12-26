// Opt-In Experimental Personal WeChat iLink card with mandatory risk-consent gate & outbound DLP.
import { AlertTriangle, QrCode, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ExtendedChannelRuntimeStatus,
  WeixinIlinkChannelStoredConfig,
  WeixinQrLoginState
} from '../../../../shared/im-bridge/im-bridge-extended-schemas'
import type { ImBridgeChannelPublicConfig } from '../../../../shared/im-bridge/im-bridge-schemas'
import { PelagoImStatusBadge } from './PelagoImStatusBadge'

export function PelagoImWeixinCard({
  config,
  status,
  qrState,
  busy,
  offline = false,
  onUpdate,
  onQrAction
}: {
  config: ImBridgeChannelPublicConfig<WeixinIlinkChannelStoredConfig>
  status: ExtendedChannelRuntimeStatus
  qrState: WeixinQrLoginState | null
  busy: boolean
  offline?: boolean
  onUpdate: (patch: { enabled?: boolean; experimentalWeixinConsentAccepted?: boolean }) => void
  onQrAction: (action: 'start' | 'poll' | 'logout') => void
}): React.JSX.Element {
  const t = useTranslate()
  const disabled = busy || offline
  const consentAccepted = config.experimentalWeixinConsentAccepted === true
  const inCooldown = Boolean(status.cooldownUntil && status.cooldownUntil > 0)

  return (
    <section
      data-pelago-im-card="weixin-ilink"
      className="pelago-surface-card flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <QrCode className="size-4 shrink-0 text-foreground" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.imBridge.weixin.title', 'WeChat iLink (Experimental Personal)')}
            </h3>
            <Badge variant="warning">
              {t('pelago.imBridge.weixin.experimentalBadge', 'Experimental · Opt-In')}
            </Badge>
            <PelagoImStatusBadge state={status.state} />
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.imBridge.weixin.subtitle',
              'Personal-use iLink long-poll channel with single-user /pair binding, AES-128-ECB CDN, 1h stale-token cooldown, and 100% outbound DLP. Not an enterprise SLA channel.'
            )}
          </p>
        </div>
        <Switch
          checked={config.enabled}
          disabled={disabled || !consentAccepted}
          onCheckedChange={(enabled) => onUpdate({ enabled })}
          aria-label={t('pelago.imBridge.weixin.enableAria', 'Enable experimental WeChat iLink channel')}
        />
      </div>

      <div
        role="note"
        className="flex items-start gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-2xs text-foreground"
      >
        <AlertTriangle
          className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning-foreground)]"
          aria-hidden
        />
        <label className="flex min-w-0 cursor-pointer items-start gap-2 leading-relaxed">
          <input
            type="checkbox"
            className="mt-0.5 shrink-0"
            checked={consentAccepted}
            disabled={disabled}
            onChange={(e) =>
              onUpdate({
                experimentalWeixinConsentAccepted: e.target.checked,
                ...(!e.target.checked ? { enabled: false } : {})
              })
            }
          />
          <span>
            {t(
              'pelago.imBridge.weixin.consentLabel',
              'I understand this is an experimental personal WeChat iLink integration (no enterprise SLA; sessions may expire with a 1-hour -14 cooldown) and opt in at my own discretion.'
            )}
          </span>
        </label>
      </div>

      {inCooldown ? (
        <div className="rounded-lg border border-destructive/40 bg-card px-3 py-2 text-2xs text-destructive">
          {t(
            'pelago.imBridge.weixin.cooldownNotice',
            'WeChat iLink session expired (-14). Polling is paused for 1 hour — scan a fresh QR code to resume immediately.'
          )}
        </div>
      ) : null}

      {qrState?.qrUrl ? (
        <div className="rounded-lg border border-border bg-muted/20 px-3 py-2 text-2xs text-muted-foreground">
          {t('pelago.imBridge.weixin.qrReady', 'QR login URL ready — scan in WeChat, then check status.')}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge variant="secondary">
          <ShieldCheck className="size-3" aria-hidden />
          <span>{t('pelago.imBridge.common.outboundDlp', 'Outbound DLP active')}</span>
        </Badge>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={disabled || !consentAccepted}
            onClick={() => onQrAction('start')}
          >
            <QrCode className="size-3" aria-hidden />
            <span>{t('pelago.imBridge.weixin.startQr', 'Start QR login')}</span>
          </Button>
          {qrState?.status === 'wait' || qrState?.status === 'scanned' ? (
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={disabled}
              onClick={() => onQrAction('poll')}
            >
              <span>{t('pelago.imBridge.weixin.checkQr', 'Check scan status')}</span>
            </Button>
          ) : null}
          {config.hasSecret ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={() => onQrAction('logout')}
            >
              <span>{t('pelago.imBridge.weixin.logout', 'Disconnect')}</span>
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  )
}
