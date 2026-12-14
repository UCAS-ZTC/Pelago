// Standalone Pelago Mobile intro and Feishu/Telegram IM remote control card (zero dead orca://pair QR trap).
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  Info,
  KeyRound,
  MessageSquare,
  Radio,
  ShieldCheck,
  Terminal
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ImBridgeSnapshot } from '../../../../shared/im-bridge/im-bridge-schemas'

const QUICK_COMMANDS = [
  { cmd: '/briefing', key: 'pelago.mobile.cmdBriefing', fallback: 'Daily briefing' },
  { cmd: '/approvals', key: 'pelago.mobile.cmdApprovals', fallback: 'Pending approvals' },
  { cmd: '/to', key: 'pelago.mobile.cmdTo', fallback: 'Message employee' },
  { cmd: '/status', key: 'pelago.mobile.cmdStatus', fallback: 'Live team status' }
] as const

export function StandaloneMobileIntro({
  onOpenImChannels,
  onOpenAdvancedSettings,
  imSnapshot = null
}: {
  onOpenImChannels: () => void
  onOpenAdvancedSettings: () => void
  imSnapshot?: ImBridgeSnapshot | null
}): React.JSX.Element {
  const t = useTranslate()
  const feishuConnected = imSnapshot?.statuses?.feishu?.state === 'connected'
  const telegramConnected = imSnapshot?.statuses?.telegram?.state === 'connected'
  const connectedLabels: string[] = []
  if (feishuConnected) {
    connectedLabels.push(t('pelago.mobile.channelFeishu', 'Feishu'))
  }
  if (telegramConnected) {
    connectedLabels.push(t('pelago.mobile.channelTelegram', 'Telegram'))
  }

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
          'pelago.mobile.standaloneLeadImOnly',
          'Chat with AI employees, run 0-token commands, and approve actions right from Feishu or Telegram — with zero public IP and no extra phone app to install.'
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
          <ShieldCheck className="size-3.5" aria-hidden />
          {t('pelago.mobile.chipNoAppInstall', 'No Extra Phone App Needed')}
        </span>
        {connectedLabels.length > 0 ? (
          <span className="mp-platform-badge" data-pelago-im-connected-badge="">
            <CheckCircle2 className="size-3.5" aria-hidden />
            {t('pelago.mobile.imConnectedSummary', 'Connected: {{channels}}', {
              channels: connectedLabels.join(' · ')
            })}
          </span>
        ) : null}
      </div>
      <div className="mp-cta-row flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          className="mp-primary-action mp-flow-primary-action"
          onClick={onOpenImChannels}
        >
          {t('pelago.mobile.configureImChannelsCta', 'Configure Feishu / Telegram IM Channels')}
          <ArrowRight className="size-3.5" />
        </button>
      </div>

      <div
        data-pelago-mobile-cloud-compat-note=""
        className="mt-5 rounded-xl border border-border/80 bg-muted/35 p-3.5 text-left"
      >
        <div className="flex items-start gap-2.5">
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 space-y-2">
            <p className="text-xs font-medium text-foreground">
              {t('pelago.mobile.cloudCompatNoteTitle', 'Looking for native mobile app QR pairing?')}
            </p>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              {t(
                'pelago.mobile.cloudCompatNoteBody',
                'Native app QR pairing is only available when optional Cloud Compatibility mode is enabled in Settings → Advanced. Standalone Pelago controls your AI company directly from Feishu or Telegram without installing any extra phone app.'
              )}
            </p>
            <Button type="button" variant="outline" size="xs" onClick={onOpenAdvancedSettings}>
              <span>{t('pelago.mobile.openAdvancedSettings', 'Open Settings → Advanced')}</span>
              <ArrowRight className="size-3" aria-hidden />
            </Button>
          </div>
        </div>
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

        <div className="space-y-2 rounded-xl border border-border/70 bg-muted/30 p-3">
          <div className="flex items-center gap-1.5 text-2xs font-medium text-foreground">
            <Terminal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>{t('pelago.mobile.quickCommandsTitle', '0-Token Phone Commands')}</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-2xs">
            {QUICK_COMMANDS.map((item) => (
              <div
                key={item.cmd}
                className="flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-2 py-1"
              >
                <code className="font-mono font-semibold text-foreground">{item.cmd}</code>
                <span className="truncate text-muted-foreground">
                  {t(item.key, item.fallback)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <Button type="button" size="sm" onClick={onOpenImChannels} className="w-full">
        <span>
          {t('pelago.mobile.configureImChannelsCta', 'Configure Feishu / Telegram IM Channels')}
        </span>
        <ArrowRight className="size-3.5" aria-hidden />
      </Button>
    </aside>
  )
}
