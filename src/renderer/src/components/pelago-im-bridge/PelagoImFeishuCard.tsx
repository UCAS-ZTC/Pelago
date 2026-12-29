// Feishu / Lark official WebSocket Long Connection channel configuration & pairing card.
import { useState } from 'react'
import { AlertTriangle, MessageSquare, RefreshCw, Save } from 'lucide-react'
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import type { Bot } from '../../../../shared/bot-types'
import type {
  FeishuDomain,
  ImBridgeActivePairingInfo,
  ImBridgePushSubscriptions,
  ImBridgeSnapshot,
  ImChannelDiagnosticReport
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { BlockedSenderEntry } from '../../../../shared/im-bridge/im-bridge-extended-schemas'
import type { PelagoOperatingDigestMode } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { UpdateFeishuImInput } from './pelago-im-bridge-client'
import { PelagoImBlockedSendersList } from './PelagoImBlockedSendersList'
import { PelagoImDiagnosticReportCard } from './PelagoImDiagnosticReportCard'
import { PelagoImFeishuAdvancedFields } from './PelagoImFeishuAdvancedFields'
import { PelagoImPairingBanner } from './PelagoImPairingBanner'
import { PelagoImPushToggles } from './PelagoImPushToggles'
import { PelagoImStatusBadge } from './PelagoImStatusBadge'

const AUTO_BOT_VALUE = '__auto__'

type FeishuFormDraft = {
  domain?: FeishuDomain
  appId?: string
  defaultBotId?: string
  customBaseUrl?: string
  allowPrivateNetwork?: boolean
  useSystemProxy?: boolean
}

export function PelagoImFeishuCard({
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
  onReconnect,
  diagnosticReport = null,
  diagnosing = false,
  onDiagnose,
  onApproveBlocked,
  onDismissBlocked
}: {
  snapshot: ImBridgeSnapshot; bots: readonly Bot[]; activePairing: ImBridgeActivePairingInfo | null
  busy: boolean; offline?: boolean; digestMode?: PelagoOperatingDigestMode
  onDigestModeChange?: (mode: PelagoOperatingDigestMode) => void
  onUpdate: (patch: UpdateFeishuImInput) => Promise<boolean>
  onStartPairing: () => void; onRevokePairing: () => void; onTestSend: () => void
  onSendBriefingNow: () => void; onReconnect: () => void
  diagnosticReport?: ImChannelDiagnosticReport | null; diagnosing?: boolean; onDiagnose?: () => void
  onApproveBlocked?: (entry: BlockedSenderEntry) => void
  onDismissBlocked?: (entry: BlockedSenderEntry) => void
}): React.JSX.Element {
  const t = useTranslate()
  const cfg = snapshot.feishu
  const status = snapshot.statuses.feishu
  const disabled = busy || offline

  const [draft, setDraft] = useState<FeishuFormDraft>({})
  const [appSecret, setAppSecret] = useState('')
  const [missingCredsNotice, setMissingCredsNotice] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(cfg.customBaseUrl) || cfg.allowPrivateNetwork || cfg.useSystemProxy === false
  )

  const domain = draft.domain ?? cfg.domain
  const appId = draft.appId ?? cfg.appId
  const rawDefaultBotId = draft.defaultBotId ?? cfg.defaultBotId ?? AUTO_BOT_VALUE
  const defaultBotId =
    rawDefaultBotId === AUTO_BOT_VALUE || bots.some((bot) => bot.id === rawDefaultBotId)
      ? rawDefaultBotId
      : AUTO_BOT_VALUE
  const customBaseUrl = draft.customBaseUrl ?? cfg.customBaseUrl ?? ''
  const allowPrivateNetwork = draft.allowPrivateNetwork ?? cfg.allowPrivateNetwork
  const savedUseSystemProxy = cfg.useSystemProxy !== false
  const useSystemProxy = draft.useSystemProxy ?? savedUseSystemProxy

  const isDirty =
    Boolean(appSecret.trim()) ||
    domain !== cfg.domain ||
    appId.trim() !== cfg.appId ||
    (defaultBotId === AUTO_BOT_VALUE ? undefined : defaultBotId) !== cfg.defaultBotId ||
    (customBaseUrl.trim() || undefined) !== cfg.customBaseUrl ||
    allowPrivateNetwork !== cfg.allowPrivateNetwork ||
    useSystemProxy !== savedUseSystemProxy

  const credentialsReady = Boolean(appId.trim()) && (cfg.hasSecret || Boolean(appSecret.trim()))

  const buildFormPatch = (): UpdateFeishuImInput => {
    const patch: UpdateFeishuImInput = {
      domain,
      appId: appId.trim(),
      defaultBotId: defaultBotId === AUTO_BOT_VALUE ? null : defaultBotId,
      customBaseUrl: customBaseUrl.trim() || null,
      allowPrivateNetwork,
      useSystemProxy
    }
    if (appSecret.trim()) {
      patch.appSecret = appSecret.trim()
    }
    return patch
  }

  const handleSave = () => {
    if (!credentialsReady) {
      setMissingCredsNotice(true)
      if (!isDirty) {
        toast.warning(t('pelago.imBridge.feishu.missingCredentials', 'Enter Feishu App ID and App Secret before turning this on.'))
        return
      }
    } else {
      setMissingCredsNotice(false)
    }
    void onUpdate(buildFormPatch()).then((ok) => { if (ok) { setDraft({}); setAppSecret('') } })
  }

  const handleToggleEnabled = (enabled: boolean) => {
    if (enabled && isDirty) {
      void onUpdate({ ...buildFormPatch(), enabled: true }).then((ok) => { if (ok) { setDraft({}); setAppSecret('') } })
      return
    }
    void onUpdate({ enabled })
  }

  const handlePushToggle = (key: keyof ImBridgePushSubscriptions, checked: boolean) => {
    void onUpdate({ pushSubscriptions: { [key]: checked } })
  }

  const secretPlaceholder = cfg.hasSecret
    ? t('pelago.imBridge.secretSavedPlaceholder', 'Saved (••••{{tail}}) — leave blank to keep', {
        tail: cfg.secretTail ?? '••••'
      })
    : t('pelago.imBridge.feishu.secretPlaceholder', 'Enter Feishu App Secret')

  const regionLabel = t('pelago.imBridge.feishu.regionLabel', 'Platform region')
  const defaultBotLabel = t('pelago.imBridge.common.defaultBotLabel', 'Default employee')
  const reconnectLabel = t('pelago.imBridge.common.reconnect', 'Reconnect')
  const enableSwitchDisabledReason =
    !disabled && !cfg.enabled && !credentialsReady
      ? t('pelago.imBridge.enableSwitchDisabledReason', 'Save valid channel credentials before enabling this IM channel.')
      : undefined
  const enableSwitch = (
    <Switch checked={cfg.enabled} disabled={disabled || (!cfg.enabled && !credentialsReady)} onCheckedChange={handleToggleEnabled} aria-label={t('pelago.imBridge.feishu.enableAria', 'Enable Feishu channel')} className={enableSwitchDisabledReason ? 'disabled:pointer-events-none' : undefined} />
  )

  return (
    <section
      data-pelago-im-card="feishu"
      className="pelago-surface-card @container flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <MessageSquare className="size-4 shrink-0 text-foreground" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {domain === 'lark'
                ? t('pelago.imBridge.feishu.titleLark', 'Lark (Global)')
                : t('pelago.imBridge.feishu.title', 'Feishu / Lark')}
            </h3>
            <PelagoImStatusBadge state={status.state} />
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.imBridge.feishu.subtitle',
              'Connects directly to Feishu (no public IP or domain needed; supports approval cards).'
            )}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {cfg.enabled ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" size="icon-xs" variant="ghost" disabled={disabled} onClick={onReconnect} aria-label={reconnectLabel}>
                  <RefreshCw className="size-3.5" aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>{reconnectLabel}</TooltipContent>
            </Tooltip>
          ) : null}
          {enableSwitchDisabledReason ? (
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex cursor-not-allowed" title={enableSwitchDisabledReason}>{enableSwitch}</span>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={4}>{enableSwitchDisabledReason}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : enableSwitch}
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
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-feishu-region">
            {regionLabel}
          </label>
          <Select
            value={domain}
            disabled={disabled}
            onValueChange={(val) => {
              if (val === 'feishu' || val === 'lark') {
                setDraft((prev) => ({ ...prev, domain: val }))
              }
            }}
          >
            <SelectTrigger
              id="im-feishu-region"
              size="xs"
              density="compact"
              className="w-full"
              aria-label={regionLabel}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="feishu">
                {t('pelago.imBridge.feishu.regionCn', 'Feishu China (open.feishu.cn)')}
              </SelectItem>
              <SelectItem value="lark">
                {t('pelago.imBridge.feishu.regionGlobal', 'Lark Global (open.larksuite.com)')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-feishu-bot">
            {defaultBotLabel}
          </label>
          <Select
            value={defaultBotId}
            disabled={disabled}
            onValueChange={(val) => setDraft((prev) => ({ ...prev, defaultBotId: val }))}
          >
            <SelectTrigger
              id="im-feishu-bot"
              size="xs"
              density="compact"
              className="w-full"
              aria-label={defaultBotLabel}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={AUTO_BOT_VALUE}>
                {t('pelago.imBridge.common.defaultBotAuto', 'Chief / First active employee')}
              </SelectItem>
              {bots.map((bot) => (
                <SelectItem key={bot.id} value={bot.id}>
                  {bot.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-feishu-appid">{t('pelago.imBridge.feishu.appIdLabel', 'App ID')}</label>
          <Input id="im-feishu-appid" density="compact" disabled={disabled} value={appId} onChange={(e) => setDraft((prev) => ({ ...prev, appId: e.target.value }))} placeholder="cli_xxxxxxxxxxxxxxxx" autoComplete="off" />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-feishu-secret">{t('pelago.imBridge.feishu.appSecretLabel', 'App Secret')}</label>
          <Input id="im-feishu-secret" density="compact" disabled={disabled} type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder={secretPlaceholder} autoComplete="new-password" />
        </div>
      </div>

      <PelagoImFeishuAdvancedFields
        showAdvanced={showAdvanced}
        disabled={disabled}
        customBaseUrl={customBaseUrl}
        allowPrivateNetwork={allowPrivateNetwork}
        useSystemProxy={useSystemProxy}
        onToggleShow={() => setShowAdvanced((prev) => !prev)}
        onCustomBaseUrlChange={(val) => setDraft((prev) => ({ ...prev, customBaseUrl: val }))}
        onAllowPrivateChange={(checked) =>
          setDraft((prev) => ({ ...prev, allowPrivateNetwork: checked }))
        }
        onUseSystemProxyChange={(checked) =>
          setDraft((prev) => ({ ...prev, useSystemProxy: checked }))
        }
      />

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
              'pelago.imBridge.feishu.missingCredentials',
              'Enter Feishu App ID and App Secret before turning this on.'
            )}
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {cfg.hasSecret ? (
            <Badge variant="outline">
              {t('pelago.imBridge.common.vaultStored', 'Key saved encrypted')}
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

      {onDiagnose ? (
        <PelagoImDiagnosticReportCard
          channel="feishu"
          report={diagnosticReport}
          running={diagnosing}
          disabled={disabled}
          canRun={Boolean(cfg.appId && cfg.hasSecret) && !isDirty}
          disabledReason={
            isDirty
              ? t('pelago.imBridge.diagnostics.saveChangesFirst', 'Save unsaved changes before running diagnostics')
              : !cfg.appId || !cfg.hasSecret
                ? t('pelago.imBridge.diagnostics.saveCredsFirst', 'Save valid credentials before running diagnostics')
                : undefined
          }
          onRun={onDiagnose}
        />
      ) : null}

      {onApproveBlocked && onDismissBlocked && (status.blockedSenders?.length ?? 0) > 0 ? (
        <PelagoImBlockedSendersList
          entries={status.blockedSenders!}
          disabled={disabled}
          onApprove={onApproveBlocked}
          onDismiss={onDismissBlocked}
        />
      ) : null}

      <PelagoImPairingBanner
        channel="feishu"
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
