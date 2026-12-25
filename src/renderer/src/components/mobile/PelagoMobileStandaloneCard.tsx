// Standalone Pelago Mobile intro and Feishu/Telegram IM remote control card (zero dead orca://pair QR trap).
import { useState } from 'react'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Info,
  MessageSquare,
  Radio,
  ShieldCheck,
  Terminal
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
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
        <Button type="button" size="default" onClick={onOpenImChannels}>
          <span>{t('pelago.mobile.configureImChannelsCta', 'Configure Feishu / Telegram IM Channels')}</span>
          <ArrowRight className="size-3.5" aria-hidden />
        </Button>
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
  imSnapshot = null
}: {
  imSnapshot?: ImBridgeSnapshot | null
  onOpenImChannels?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null)
  const feishuState = imSnapshot?.statuses?.feishu?.state ?? 'disabled'
  const telegramState = imSnapshot?.statuses?.telegram?.state ?? 'disabled'

  const statusLabel = (state: string): string => {
    if (state === 'connected') {
      return t('pelago.mobile.statusConnected', 'Connected')
    }
    if (state === 'connecting' || state === 'reconnecting') {
      return t('pelago.mobile.statusConnecting', 'Connecting…')
    }
    if (state === 'error') {
      return t('pelago.mobile.statusError', 'Needs attention')
    }
    return t('pelago.mobile.statusNotConfigured', 'Not configured')
  }

  const copyCommand = async (cmd: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(cmd)
      setCopiedCmd(cmd)
      toast.success(t('pelago.mobile.commandCopied', 'Copied {{cmd}}', { cmd }))
      window.setTimeout(() => setCopiedCmd((prev) => (prev === cmd ? null : prev)), 1500)
    } catch {
      toast.error(t('pelago.a2a.copyFailed', 'Clipboard copy failed.'))
    }
  }

  const channels = [
    {
      id: 'feishu',
      name: t('pelago.mobile.channelFeishu', 'Feishu'),
      protocol: t('pelago.mobile.protocolFeishu', 'WebSocket Long Connection'),
      state: feishuState
    },
    {
      id: 'telegram',
      name: t('pelago.mobile.channelTelegram', 'Telegram'),
      protocol: t('pelago.mobile.protocolTelegram', 'Bot API Long Polling'),
      state: telegramState
    }
  ] as const

  return (
    <aside
      data-pelago-mobile-im-card=""
      className="flex w-full max-w-[600px] flex-col gap-4 rounded-2xl border border-border bg-card p-(--mp-flow-card-padding) text-card-foreground shadow-xs"
    >
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Radio className="size-4 shrink-0 text-primary" aria-hidden />
          <span>{t('pelago.mobile.liveStatusTitle', 'Live IM Channel Status')}</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {channels.map((ch) => (
            <div
              key={ch.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-border/75 bg-muted/25 px-3 py-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-foreground">{ch.name}</div>
                <div className="truncate text-3xs text-muted-foreground">{ch.protocol}</div>
              </div>
              <Badge variant={ch.state === 'connected' ? 'success' : 'secondary'}>
                <span className="text-3xs">{statusLabel(ch.state)}</span>
              </Badge>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2.5 rounded-xl border border-border/70 bg-muted/25 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Terminal className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>{t('pelago.mobile.quickCommandsTitle', '0-Token Phone Commands')}</span>
          </div>
          <span className="text-3xs text-muted-foreground">
            {t('pelago.mobile.clickToCopyHint', 'Click to copy')}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {QUICK_COMMANDS.map((item) => {
            const copied = copiedCmd === item.cmd
            return (
              <button
                key={item.cmd}
                type="button"
                onClick={() => void copyCommand(item.cmd)}
                title={t('pelago.mobile.copyCommandTip', 'Copy {{cmd}}', { cmd: item.cmd })}
                className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-2 text-left text-2xs transition-colors hover:border-primary/40 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <code className="shrink-0 font-mono font-semibold text-foreground">
                    {item.cmd}
                  </code>
                  <span className="truncate text-muted-foreground">
                    {t(item.key, item.fallback)}
                  </span>
                </span>
                {copied ? (
                  <Check className="size-3 shrink-0 text-status-success" aria-hidden />
                ) : (
                  <Copy className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                )}
              </button>
            )
          })}
        </div>
      </div>
    </aside>
  )
}
