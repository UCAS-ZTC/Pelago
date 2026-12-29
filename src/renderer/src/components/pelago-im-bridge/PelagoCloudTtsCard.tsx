// Lightweight Multi-Provider Cloud TTS settings card (OpenAI-Compatible, Doubao & DashScope).
import { useEffect, useState } from 'react'
import { Save, Volume2 } from 'lucide-react'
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
import { useTranslate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import type {
  CloudTtsProviderId,
  CloudTtsPublicStatus
} from '../../../../shared/speech/tts-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { PelagoReadAloudButton } from '../speech/PelagoReadAloudButton'
import { fetchCloudTtsStatus, updateCloudTtsConfig } from '../speech/pelago-tts-client'

const PROVIDER_DEFAULTS: Record<CloudTtsProviderId, { model: string; voice: string }> = {
  'openai-compatible': { model: 'tts-1', voice: 'alloy' },
  doubao: { model: 'volcano_tts', voice: 'zh_female_cancan_mars_bigtts' },
  dashscope: { model: 'qwen-tts', voice: 'Cherry' }
}

export function PelagoCloudTtsCard({
  target,
  offline = false
}: {
  target: RuntimeClientTarget
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<CloudTtsPublicStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [provider, setProvider] = useState<CloudTtsProviderId | null>(null)
  const [model, setModel] = useState<string | null>(null)
  const [voice, setVoice] = useState<string | null>(null)
  const [baseUrl, setBaseUrl] = useState<string | null>(null)
  const [appId, setAppId] = useState<string | null>(null)
  const [apiKey, setApiKey] = useState('')

  useEffect(() => {
    if (offline) {
      return
    }
    let cancelled = false
    void fetchCloudTtsStatus(target)
      .then((res) => {
        if (!cancelled) {
          setStatus(res)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [offline, target])

  const effProvider = provider ?? status?.provider ?? 'openai-compatible'
  const effModel = model ?? status?.model ?? PROVIDER_DEFAULTS[effProvider].model
  const effVoice = voice ?? status?.voice ?? PROVIDER_DEFAULTS[effProvider].voice
  const effBaseUrl = baseUrl ?? status?.baseUrl ?? ''
  const effAppId = appId ?? status?.appId ?? ''
  const disabled = busy || offline || !status

  const savePatch = async (patch: Parameters<typeof updateCloudTtsConfig>[0]) => {
    setBusy(true)
    try {
      const next = await updateCloudTtsConfig(patch, target)
      setStatus(next)
      setProvider(null)
      setModel(null)
      setVoice(null)
      setBaseUrl(null)
      setAppId(null)
      setApiKey('')
      toast.success(t('pelago.tts.toastSaved', 'Cloud TTS settings saved'))
    } catch (err: unknown) {
      toast.error(formatPelagoUiError(err, t))
    } finally {
      setBusy(false)
    }
  }

  const handleSave = () => {
    void savePatch({
      provider: effProvider,
      model: effModel.trim() || PROVIDER_DEFAULTS[effProvider].model,
      voice: effVoice.trim() || PROVIDER_DEFAULTS[effProvider].voice,
      baseUrl: effBaseUrl.trim() || null,
      appId: effAppId.trim() || null,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {})
    })
  }

  return (
    <section
      data-pelago-cloud-tts-card=""
      className="pelago-surface-card flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Volume2 className="size-4 shrink-0 text-primary" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.tts.title', 'Cloud Read-Aloud & Voice Replies (TTS)')}
            </h3>
            {status?.configured ? (
              <Badge variant="outline">{t('pelago.tts.readyBadge', 'Key encrypted')}</Badge>
            ) : (
              <Badge variant="secondary">{t('pelago.tts.unconfiguredBadge', 'Not configured')}</Badge>
            )}
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.tts.subtitle',
              'Use cloud text-to-speech (TTS) to read desktop briefings and replies aloud, or send voice replies in chat apps.'
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <PelagoReadAloudButton
            text={t('pelago.tts.samplePhrase', 'Pelago briefing read-aloud is ready.')}
            target={target}
            disabled={disabled || !status?.enabled || !status?.configured}
          />
          <Switch
            checked={status?.enabled ?? false}
            disabled={disabled}
            onCheckedChange={(enabled) => void savePatch({ enabled })}
            aria-label={t('pelago.tts.enableAria', 'Enable Cloud TTS')}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="tts-provider">
            {t('pelago.tts.providerLabel', 'Cloud TTS Provider')}
          </label>
          <Select
            value={effProvider}
            disabled={disabled}
            onValueChange={(val) => {
              if (val === 'openai-compatible' || val === 'doubao' || val === 'dashscope') {
                setProvider(val)
                setModel(PROVIDER_DEFAULTS[val].model)
                setVoice(PROVIDER_DEFAULTS[val].voice)
              }
            }}
          >
            <SelectTrigger id="tts-provider" size="xs" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="openai-compatible">
                {t('pelago.tts.providerOpenAi', 'OpenAI-Compatible Speech API')}
              </SelectItem>
              <SelectItem value="doubao">
                {t('pelago.tts.providerDoubao', 'Doubao / Volcano Engine')}
              </SelectItem>
              <SelectItem value="dashscope">
                {t('pelago.tts.providerDashScope', 'DashScope (Alibaba Cloud)')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="tts-apikey">
            {t('pelago.tts.apiKeyLabel', 'API Key / Access Token')}
          </label>
          <Input
            id="tts-apikey"
            density="compact"
            type="password"
            disabled={disabled}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              status?.hasApiKey
                ? t('pelago.imBridge.secretSavedPlaceholder', 'Saved (••••{{tail}}) — leave blank to keep', {
                    tail: status.apiKeyTail ?? '••••'
                  })
                : t('pelago.tts.apiKeyPlaceholder', 'Enter provider API key')
            }
            autoComplete="new-password"
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="tts-model">
            {t('pelago.tts.modelLabel', 'Model')}
          </label>
          <Input
            id="tts-model"
            density="compact"
            disabled={disabled}
            value={effModel}
            onChange={(e) => setModel(e.target.value)}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="tts-voice">
            {t('pelago.tts.voiceLabel', 'Voice ID')}
          </label>
          <Input
            id="tts-voice"
            density="compact"
            disabled={disabled}
            value={effVoice}
            onChange={(e) => setVoice(e.target.value)}
          />
        </div>

        {effProvider === 'doubao' ? (
          <div className="flex min-w-0 flex-col gap-1">
            <label className="text-2xs font-medium text-muted-foreground" htmlFor="tts-appid">
              {t('pelago.tts.appIdLabel', 'Volcano Engine App ID')}
            </label>
            <Input
              id="tts-appid"
              density="compact"
              disabled={disabled}
              value={effAppId}
              onChange={(e) => setAppId(e.target.value)}
            />
          </div>
        ) : null}

        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="tts-baseurl">
            {t('pelago.tts.baseUrlLabel', 'Custom Endpoint URL (optional)')}
          </label>
          <Input
            id="tts-baseurl"
            density="compact"
            disabled={disabled}
            value={effBaseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.openai.com"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
        <label className="flex items-center gap-2 text-2xs text-foreground">
          <Switch
            checked={status?.imVoiceReplyEnabled ?? false}
            disabled={disabled}
            onCheckedChange={(imVoiceReplyEnabled) => void savePatch({ imVoiceReplyEnabled })}
            aria-label={t('pelago.tts.imVoiceReplyLabel', 'Synthesize IM voice replies')}
          />
          <span>{t('pelago.tts.imVoiceReplyLabel', 'Synthesize IM voice replies')}</span>
        </label>
        <Button type="button" size="xs" variant="outline" disabled={disabled} onClick={handleSave}>
          {busy ? <LoadingSpinner className="size-3.5" /> : <Save className="size-3.5" aria-hidden />}
          <span>{t('pelago.imBridge.common.saveConfig', 'Save settings')}</span>
        </Button>
      </div>
    </section>
  )
}
