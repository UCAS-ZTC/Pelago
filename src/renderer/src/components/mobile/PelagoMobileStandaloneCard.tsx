// Standalone Pelago Mobile intro and Feishu/Telegram IM remote control card (zero fake App Store / APK links).
import { ArrowRight, BellRing, KeyRound, MessageSquare, Radio, Wifi } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

export function StandaloneMobileIntro({
  onOpenImChannels,
  onPairLanDevice
}: {
  onOpenImChannels: () => void
  onPairLanDevice: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="mp-intro-shell" data-pelago-standalone-mobile-intro="">
      <div className="mp-eyebrow-row">
        <span className="mp-eyebrow">
          {t('pelago.mobile.standaloneEyebrow', 'Pelago Mobile Control')}
        </span>
      </div>
      <h1 className="mp-h1">
        {t('pelago.mobile.standaloneTitle', 'Control Pelago from your phone.')}
      </h1>
      <p className="mp-lead">
        {t(
          'pelago.mobile.standaloneLead',
          'Chat with AI employees and approve actions from Feishu or Telegram with zero public IP, or pair a compatible LAN / Tailscale client directly without an account.'
        )}
      </p>
      <div
        className="mp-platform-badges"
        aria-label={t('pelago.mobile.supportedChannelsAria', 'Supported mobile control channels')}
      >
        <span className="mp-platform-badge">
          <MessageSquare className="size-3.5" aria-hidden />
          {t('pelago.mobile.chipImBridge', 'Feishu / Telegram IM Bridge')}
        </span>
        <span className="mp-platform-badge">
          <Wifi className="size-3.5" aria-hidden />
          {t('pelago.mobile.chipLanPairing', 'LAN / Tailscale Direct Pairing')}
        </span>
      </div>
      <div className="mp-cta-row flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          className="mp-primary-action mp-flow-primary-action"
          onClick={onOpenImChannels}
        >
          {t('pelago.mobile.imCardAction', 'Configure IM Channels')}
          <ArrowRight className="size-3.5" />
        </button>
        <Button type="button" variant="outline" size="sm" onClick={onPairLanDevice}>
          <Wifi className="size-3.5" aria-hidden />
          {t('pelago.mobile.pairLanDevice', 'Pair LAN / Tailscale device')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoMobileImBridgeAside({
  onOpenImChannels
}: {
  onOpenImChannels: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <aside
      data-pelago-mobile-im-card=""
      className="flex w-full max-w-[600px] flex-col justify-between gap-5 rounded-2xl border border-border bg-card p-(--mp-flow-card-padding) text-card-foreground shadow-xs"
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50">
            <MessageSquare className="size-4 text-foreground" aria-hidden />
          </div>
          <span className="rounded-full border border-border bg-accent px-2.5 py-0.5 text-2xs font-medium text-accent-foreground">
            {t('pelago.mobile.imCardEyebrow', 'Zero Public IP · Official Protocols')}
          </span>
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            {t('pelago.mobile.imCardTitle', 'Control Pelago from Feishu / Telegram')}
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.mobile.imCardDesc',
              'Connect official Feishu Long Connection or Telegram Bot polling with zero public IP — chat with employees, run 0-token commands, and approve governance or tool requests from your phone.'
            )}
          </p>
        </div>
        <ul className="space-y-2.5 text-xs text-muted-foreground">
          <li className="flex items-start gap-2">
            <Radio className="mt-0.5 size-3.5 shrink-0 text-foreground/75" aria-hidden />
            <span>
              {t(
                'pelago.mobile.imBulletProtocol',
                'Outbound Feishu WebSocket & Telegram Bot polling — no webhook or port forwarding.'
              )}
            </span>
          </li>
          <li className="flex items-start gap-2">
            <KeyRound className="mt-0.5 size-3.5 shrink-0 text-foreground/75" aria-hidden />
            <span>
              {t(
                'pelago.mobile.imBulletPairing',
                'One-time 6-digit pairing code and strict chat allowlist stored locally.'
              )}
            </span>
          </li>
          <li className="flex items-start gap-2">
            <BellRing className="mt-0.5 size-3.5 shrink-0 text-foreground/75" aria-hidden />
            <span>
              {t(
                'pelago.mobile.imBulletNotify',
                'Push alerts for task completions, errors, and approval cards.'
              )}
            </span>
          </li>
        </ul>
      </div>
      <Button type="button" size="sm" onClick={onOpenImChannels} className="w-full">
        <span>{t('pelago.mobile.imCardAction', 'Configure IM Channels')}</span>
        <ArrowRight className="size-3.5" aria-hidden />
      </Button>
    </aside>
  )
}
