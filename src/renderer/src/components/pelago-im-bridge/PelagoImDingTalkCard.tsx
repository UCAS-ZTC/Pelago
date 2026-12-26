// DingTalk Stream Mode configuration card (30s keepalive, Markdown/Card replies, outbound DLP).
import { useState } from 'react'
import { MessageSquare, Save, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type {
  DingTalkChannelStoredConfig,
  ExtendedChannelRuntimeStatus
} from '../../../../shared/im-bridge/im-bridge-extended-schemas'
import type { ImBridgeChannelPublicConfig } from '../../../../shared/im-bridge/im-bridge-schemas'
import { PelagoImStatusBadge } from './PelagoImStatusBadge'

export function PelagoImDingTalkCard({
  config,
  status,
  busy,
  offline = false,
  onSave
}: {
  config: ImBridgeChannelPublicConfig<DingTalkChannelStoredConfig>
  status: ExtendedChannelRuntimeStatus
  busy: boolean
  offline?: boolean
  onSave: (patch: { enabled?: boolean; clientId?: string; clientSecret?: string | null }) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [clientId, setClientId] = useState<string | null>(null)
  const [clientSecret, setClientSecret] = useState('')
  const effectiveClientId = clientId ?? config.clientId
  const disabled = busy || offline
  const credentialsReady =
    Boolean(effectiveClientId.trim()) && (config.hasSecret || Boolean(clientSecret.trim()))
  const isDirty = effectiveClientId.trim() !== config.clientId || Boolean(clientSecret.trim())

  const handleSave = () => {
    onSave({
      clientId: effectiveClientId.trim(),
      ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {})
    })
    setClientId(null)
    setClientSecret('')
  }

  return (
    <section
      data-pelago-im-card="dingtalk"
      className="pelago-surface-card flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <MessageSquare className="size-4 shrink-0 text-foreground" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.imBridge.dingtalk.title', 'DingTalk Stream')}
            </h3>
            <PelagoImStatusBadge state={status.state} />
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.imBridge.dingtalk.subtitle',
              'Pure-TS Stream WebSocket with 30s Ping/Pong keepalive, ActionCard/Markdown replies, and outbound DLP.'
            )}
          </p>
        </div>
        <Switch
          checked={config.enabled}
          disabled={disabled || (!config.enabled && !credentialsReady)}
          onCheckedChange={(enabled) => onSave({ enabled })}
          aria-label={t('pelago.imBridge.dingtalk.enableAria', 'Enable DingTalk Stream channel')}
        />
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-dingtalk-id">
            {t('pelago.imBridge.dingtalk.clientIdLabel', 'Client ID (AppKey)')}
          </label>
          <Input
            id="im-dingtalk-id"
            density="compact"
            disabled={disabled}
            value={effectiveClientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="dingxxxxxxxxxxxxxxxx"
            autoComplete="off"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-dingtalk-secret">
            {t('pelago.imBridge.dingtalk.clientSecretLabel', 'Client Secret (AppSecret)')}
          </label>
          <Input
            id="im-dingtalk-secret"
            density="compact"
            disabled={disabled}
            type="password"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            placeholder={
              config.hasSecret
                ? t('pelago.imBridge.secretSavedPlaceholder', 'Saved (••••{{tail}}) — leave blank to keep', {
                    tail: config.secretTail ?? '••••'
                  })
                : t('pelago.imBridge.dingtalk.secretPlaceholder', 'Enter DingTalk Client Secret')
            }
            autoComplete="new-password"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {config.hasSecret ? (
            <Badge variant="outline">
              {t('pelago.imBridge.common.vaultStored', 'Secret in OS vault')}
            </Badge>
          ) : null}
          <Badge variant="secondary">
            <ShieldCheck className="size-3" aria-hidden />
            <span>{t('pelago.imBridge.common.outboundDlp', 'Outbound DLP active')}</span>
          </Badge>
        </div>
        <Button
          type="button"
          size="xs"
          variant={isDirty ? 'default' : 'outline'}
          disabled={disabled || !isDirty}
          onClick={handleSave}
        >
          {busy ? <LoadingSpinner className="size-3.5" /> : <Save className="size-3.5" aria-hidden />}
          <span>{t('pelago.imBridge.common.saveConfig', 'Save settings')}</span>
        </Button>
      </div>
    </section>
  )
}
