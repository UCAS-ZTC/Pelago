// Telegram official Bot API long-polling channel configuration, China proxy support & pairing card.
import { useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Globe, RefreshCw, Save, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ImBridgeActivePairingInfo,
  ImBridgePushSubscriptions,
  ImBridgeSnapshot
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { PelagoOperatingDigestMode } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { UpdateTelegramImInput } from './pelago-im-bridge-client'
import { PelagoImPairingBanner } from './PelagoImPairingBanner'
import { PelagoImPushToggles } from './PelagoImPushToggles'
import { PelagoImStatusBadge } from './PelagoImStatusBadge'

const AUTO_BOT_VALUE = '__auto__'

type TelegramFormDraft = {
  defaultBotId?: string
  useSystemProxy?: boolean
  customBaseUrl?: string
  allowPrivateNetwork?: boolean
}

export function PelagoImTelegramCard({
  snapshot,
  bots,
  activePairing,
  busy,
  offline = false,
  digestMode,
  onDigestModeChange,
  onUpdate,
  onStartPairing,
  onRevokePairing,
  onTestSend,
  onSendBriefingNow,
  onReconnect
}: {
  snapshot: ImBridgeSnapshot
  bots: readonly Bot[]
  activePairing: ImBridgeActivePairingInfo | null
  busy: boolean
  offline?: boolean
  digestMode?: PelagoOperatingDigestMode
  onDigestModeChange?: (mode: PelagoOperatingDigestMode) => void
  onUpdate: (patch: UpdateTelegramImInput) => Promise<boolean>
  onStartPairing: () => void
  onRevokePairing: () => void
  onTestSend: () => void
  onSendBriefingNow: () => void
  onReconnect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const cfg = snapshot.telegram
  const status = snapshot.statuses.telegram
  const disabled = busy || offline

  const [draft, setDraft] = useState<TelegramFormDraft>({})
  const [botToken, setBotToken] = useState('')
  const [missingCredsNotice, setMissingCredsNotice] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(cfg.customBaseUrl) || cfg.allowPrivateNetwork
  )

  const rawDefaultBotId = draft.defaultBotId ?? cfg.defaultBotId ?? AUTO_BOT_VALUE
  const defaultBotId =
    rawDefaultBotId === AUTO_BOT_VALUE || bots.some((bot) => bot.id === rawDefaultBotId)
      ? rawDefaultBotId
      : AUTO_BOT_VALUE
  const useSystemProxy = draft.useSystemProxy ?? cfg.useSystemProxy
  const customBaseUrl = draft.customBaseUrl ?? cfg.customBaseUrl ?? ''
  const allowPrivateNetwork = draft.allowPrivateNetwork ?? cfg.allowPrivateNetwork

  const isDirty =
    Boolean(botToken.trim()) ||
    (defaultBotId === AUTO_BOT_VALUE ? undefined : defaultBotId) !== cfg.defaultBotId ||
    useSystemProxy !== cfg.useSystemProxy ||
    (customBaseUrl.trim() || undefined) !== cfg.customBaseUrl ||
    allowPrivateNetwork !== cfg.allowPrivateNetwork

  const credentialsReady = cfg.hasSecret || Boolean(botToken.trim())

  const buildFormPatch = (): UpdateTelegramImInput => {
    const patch: UpdateTelegramImInput = {
      defaultBotId: defaultBotId === AUTO_BOT_VALUE ? null : defaultBotId,
      useSystemProxy,
      customBaseUrl: customBaseUrl.trim() || null,
      allowPrivateNetwork
    }
    if (botToken.trim()) {
      patch.botToken = botToken.trim()
    }
    return patch
  }

  const handleSave = () => {
    if (!credentialsReady) {
      setMissingCredsNotice(true)
      if (!isDirty) {
        toast.warning(
          t(
            'pelago.imBridge.telegram.missingCredentials',
            'Enter a Telegram Bot Token (@BotFather) before enabling this channel.'
          )
        )
        return
      }
    } else {
      setMissingCredsNotice(false)
    }
    void onUpdate(buildFormPatch()).then((ok) => {
      if (ok) {
        setDraft({})
        setBotToken('')
      }
    })
  }

  const handleToggleEnabled = (enabled: boolean) => {
    if (enabled && isDirty) {
      void onUpdate({ ...buildFormPatch(), enabled: true }).then((ok) => {
        if (ok) {
          setDraft({})
          setBotToken('')
        }
      })
      return
    }
    void onUpdate({ enabled })
  }

  const handlePushToggle = (key: keyof ImBridgePushSubscriptions, checked: boolean) => {
    void onUpdate({ pushSubscriptions: { [key]: checked } })
  }

  const tokenPlaceholder = cfg.hasSecret
    ? t('pelago.imBridge.secretSavedPlaceholder', 'Saved (••••{{tail}}) — leave blank to keep', {
        tail: cfg.secretTail ?? '••••'
      })
    : t('pelago.imBridge.telegram.tokenPlaceholder', 'Paste BotFather token (123456:ABC...)')

  const botHandle = status.botIdentity ?? (cfg.botUsername ? `@${cfg.botUsername}` : undefined)
  const defaultBotLabel = t('pelago.imBridge.common.defaultBotLabel', 'Default employee')
  const reconnectLabel = t('pelago.imBridge.common.reconnect', 'Reconnect')
  const allowPrivateLabel = t(
    'pelago.imBridge.common.allowPrivateNetLabel',
    'Allow private LAN / localhost endpoint'
  )

  return (
    <section
      data-pelago-im-card="telegram"
      className="@container flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Send className="size-4 shrink-0 text-foreground" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.imBridge.telegram.title', 'Telegram Bot')}
            </h3>
            <PelagoImStatusBadge state={status.state} />
            {botHandle ? (
              <Badge variant="outline">
                <span className="max-w-44 truncate font-mono">{botHandle}</span>
              </Badge>
            ) : null}
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.imBridge.telegram.subtitle',
              'Official Bot API long polling (zero webhook or public IP; supports system proxy & mirror).'
            )}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {cfg.enabled ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={disabled}
                  onClick={onReconnect}
                  aria-label={reconnectLabel}
                >
                  <RefreshCw className="size-3.5" aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {reconnectLabel}
              </TooltipContent>
            </Tooltip>
          ) : null}
          <Switch
            checked={cfg.enabled}
            disabled={disabled || (!cfg.enabled && !credentialsReady)}
            onCheckedChange={handleToggleEnabled}
            aria-label={t('pelago.imBridge.telegram.enableAria', 'Enable Telegram channel')}
          />
        </div>
      </div>

      {status.lastError ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-card px-3 py-2 text-2xs text-destructive">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{formatPelagoUiError(status.lastError, t)}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2.5 @sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-telegram-token">
            {t('pelago.imBridge.telegram.tokenLabel', 'Bot Token (@BotFather)')}
          </label>
          <Input
            id="im-telegram-token"
            density="compact"
            disabled={disabled}
            type="password"
            value={botToken}
            onChange={(e) => setBotToken(e.target.value)}
            placeholder={tokenPlaceholder}
            autoComplete="new-password"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-telegram-bot">
            {defaultBotLabel}
          </label>
          <Select
            value={defaultBotId}
            disabled={disabled}
            onValueChange={(val) => setDraft((prev) => ({ ...prev, defaultBotId: val }))}
          >
            <SelectTrigger
              id="im-telegram-bot"
              size="xs"
              density="compact"
              className="w-full"
              aria-label={defaultBotLabel}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO_BOT_VALUE}>
                {t('pelago.imBridge.common.defaultBotAuto', '$chief / First active employee')}
              </SelectItem>
              {bots.map((bot) => (
                <SelectItem key={bot.id} value={bot.id}>
                  {bot.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 px-3 py-2">
        <div className="flex min-w-0 items-start gap-2">
          <Globe className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <label
              htmlFor="im-telegram-proxy"
              className="block text-xs font-medium text-foreground"
            >
              {t('pelago.imBridge.telegram.useSystemProxyTitle', 'Route via system proxy')}
            </label>
            <div className="text-3xs text-muted-foreground">
              {t(
                'pelago.imBridge.telegram.useSystemProxyDesc',
                'Automatically reuses OS / Clash / v2rayN / Surge proxy settings on desktop.'
              )}
            </div>
          </div>
        </div>
        <Switch
          id="im-telegram-proxy"
          checked={useSystemProxy}
          disabled={disabled}
          onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, useSystemProxy: checked }))}
          aria-label={t('pelago.imBridge.telegram.useSystemProxyTitle', 'Route via system proxy')}
        />
      </div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setShowAdvanced((prev) => !prev)}
          aria-expanded={showAdvanced}
          className="inline-flex w-fit items-center gap-1 rounded-sm text-2xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {showAdvanced ? (
            <ChevronDown className="size-3.5" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.imBridge.common.advancedNetwork', 'Advanced endpoint options')}</span>
        </button>

        {showAdvanced ? (
          <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex min-w-0 flex-col gap-1">
              <label
                className="text-2xs font-medium text-muted-foreground"
                htmlFor="im-telegram-baseurl"
              >
                {t(
                  'pelago.imBridge.telegram.customBaseUrlLabel',
                  'Custom Bot API Base URL / Mirror (optional)'
                )}
              </label>
              <Input
                id="im-telegram-baseurl"
                density="compact"
                disabled={disabled}
                value={customBaseUrl}
                onChange={(e) => setDraft((prev) => ({ ...prev, customBaseUrl: e.target.value }))}
                placeholder="https://api.telegram.org"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <label className="text-2xs text-muted-foreground" htmlFor="im-telegram-allow-private">
                {allowPrivateLabel}
              </label>
              <Switch
                id="im-telegram-allow-private"
                checked={allowPrivateNetwork}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  setDraft((prev) => ({ ...prev, allowPrivateNetwork: checked }))
                }
                aria-label={allowPrivateLabel}
              />
            </div>
          </div>
        ) : null}
      </div>

      {missingCredsNotice && !credentialsReady ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-2xs text-foreground"
        >
          <AlertTriangle
            className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning-foreground)]"
            aria-hidden
          />
          <span className="min-w-0 break-words">
            {t(
              'pelago.imBridge.telegram.missingCredentials',
              'Enter a Telegram Bot Token (@BotFather) before enabling this channel.'
            )}
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {cfg.hasSecret ? (
            <Badge variant="outline">
              {t('pelago.imBridge.common.vaultStored', 'Secret in OS vault')}
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          size="xs"
          variant={isDirty ? 'default' : 'outline'}
          disabled={disabled}
          onClick={handleSave}
        >
          {busy ? (
            <LoadingSpinner className="size-3.5" />
          ) : (
            <Save className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.imBridge.common.saveConfig', 'Save settings')}</span>
        </Button>
      </div>

      <PelagoImPairingBanner
        channel="telegram"
        status={status}
        activeCode={activePairing}
        busy={disabled}
        hasUnsavedChanges={isDirty}
        onStartPairing={onStartPairing}
        onRevokePairing={onRevokePairing}
        onTestSend={onTestSend}
      />

      <PelagoImPushToggles
        subscriptions={cfg.pushSubscriptions}
        briefingTime={cfg.briefingTime}
        canSendBriefing={Boolean(status.enabled && status.configured && status.pairedOwner)}
        digestMode={digestMode}
        onDigestModeChange={onDigestModeChange}
        disabled={disabled}
        onToggle={handlePushToggle}
        onBriefingTimeChange={(briefingTime) => void onUpdate({ briefingTime })}
        onSendBriefingNow={onSendBriefingNow}
      />
    </section>
  )
}
