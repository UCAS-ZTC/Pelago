// Mobile voice command control & speech-engine readiness card for PelagoImBridgePanel.
import { AlertTriangle, CheckCircle2, Mic, SlidersHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { ImBridgeSnapshot } from '../../../../shared/im-bridge/im-bridge-schemas'
import type { UpdateImVoiceInput } from './pelago-im-bridge-client'

const AUTO_LANGUAGE = '__auto__'
const PRESET_LANGUAGES = new Set([AUTO_LANGUAGE, 'zh', 'en', 'ja'])

export function PelagoImVoiceSettingsCard({
  snapshot,
  busy,
  offline,
  onUpdateVoice
}: {
  snapshot: ImBridgeSnapshot
  busy: boolean
  offline: boolean
  onUpdateVoice: (patch: UpdateImVoiceInput) => void
}): React.JSX.Element {
  const t = useTranslate()
  const voice = snapshot.voice ?? { enabled: true }
  const readiness = snapshot.voiceReadiness
  const disabled = busy || offline
  const configured = readiness?.configured === true
  const langValue = voice.languageHint?.trim() || AUTO_LANGUAGE
  const isCustomLang = !PRESET_LANGUAGES.has(langValue)

  const sourceBadgeLabel = (): string => {
    if (!readiness || !readiness.configured) {
      return t('pelago.imBridge.voice.unconfiguredBadge', 'Speech engine not configured')
    }
    if (readiness.sourceKind === 'local-speech') {
      const target = readiness.sourceLabel || readiness.model || 'Local'
      return t('pelago.imBridge.voice.sourceLocalSpeech', 'Desktop Local Speech ({{target}})', { target })
    }
    if (readiness.sourceKind === 'model-routing-center') {
      const target = [readiness.sourceLabel, readiness.model].filter(Boolean).join(' · ')
      return t('pelago.imBridge.voice.sourceMrc', 'Model Routing Center ({{target}})', { target })
    }
    if (readiness.sourceKind === 'openai-key') {
      return t('pelago.imBridge.voice.sourceOpenAi', 'Desktop Speech (OpenAI)')
    }
    return t('pelago.imBridge.voice.sourceSpeechProvider', 'Desktop Speech Provider')
  }

  const openSettingsPane = (pane: 'voice' | 'models') => {
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane, repoId: null })
    store.openSettingsPage()
  }

  return (
    <section
      data-pelago-im-voice-card=""
      className="pelago-surface-card flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Mic className="size-4 shrink-0 text-primary" aria-hidden />
            <h3 className="text-xs font-semibold text-foreground">
              {t('pelago.imBridge.voice.title', 'Mobile Voice Commands')}
            </h3>
            {voice.enabled ? (
              <Badge variant={configured ? 'outline' : 'warning'} className="max-w-full">
                {configured ? (
                  <CheckCircle2 className="size-3 shrink-0 text-status-success" aria-hidden />
                ) : (
                  <AlertTriangle
                    className="size-3 shrink-0 text-[var(--status-warning-foreground)]"
                    aria-hidden
                  />
                )}
                <span className="max-w-96 truncate">{sourceBadgeLabel()}</span>
              </Badge>
            ) : (
              <Badge variant="secondary">
                {t('pelago.imBridge.voice.disabledBadge', 'Disabled')}
              </Badge>
            )}
          </div>
          <p className="max-w-[74ch] text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.imBridge.voice.desc',
              'Send voice messages in Feishu or Telegram 1-on-1 DMs. Pelago transcribes them via your configured Desktop Speech Provider or Model Routing Center Whisper/ASR model, echoes the recognized text, and executes slash commands or employee tasks.'
            )}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="im-voice-lang"
              className="text-2xs font-medium text-muted-foreground"
            >
              {t('pelago.imBridge.voice.languageLabel', 'Language')}
            </label>
            <Select
              value={langValue}
              disabled={disabled || !voice.enabled}
              onValueChange={(val) =>
                onUpdateVoice({ languageHint: val === AUTO_LANGUAGE ? null : val })
              }
            >
              <SelectTrigger
                id="im-voice-lang"
                size="xs"
                density="compact"
                className="w-32"
                aria-label={t('pelago.imBridge.voice.languageLabel', 'Language')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO_LANGUAGE}>
                  {t('pelago.imBridge.voice.langAuto', 'Auto-detect')}
                </SelectItem>
                <SelectItem value="zh">
                  {t('pelago.imBridge.voice.langZh', 'Chinese (zh)')}
                </SelectItem>
                <SelectItem value="en">
                  {t('pelago.imBridge.voice.langEn', 'English (en)')}
                </SelectItem>
                <SelectItem value="ja">
                  {t('pelago.imBridge.voice.langJa', 'Japanese (ja)')}
                </SelectItem>
                {isCustomLang ? <SelectItem value={langValue}>{langValue}</SelectItem> : null}
              </SelectContent>
            </Select>
          </div>
          <Switch
            checked={voice.enabled}
            disabled={disabled}
            onCheckedChange={(enabled) => onUpdateVoice({ enabled })}
            aria-label={t('pelago.imBridge.voice.enableAria', 'Enable mobile voice commands')}
          />
        </div>
      </div>

      {voice.enabled && !configured ? (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-2xs text-foreground"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle
              className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning-foreground)]"
              aria-hidden
            />
            <span className="min-w-0 break-words leading-relaxed">
              {t(
                'pelago.imBridge.voice.setupHint',
                'No speech transcription engine is configured yet. Add an OpenAI-compatible speech endpoint or local model in Settings → Voice, or enable a Whisper / SenseVoice / Fun-ASR provider in Model Routing Center.'
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => openSettingsPane('voice')}
            >
              <Mic className="size-3" aria-hidden />
              <span>{t('pelago.imBridge.voice.openVoiceSettings', 'Open Voice Settings')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => openSettingsPane('models')}
            >
              <SlidersHorizontal className="size-3" aria-hidden />
              <span>
                {t('pelago.imBridge.voice.openModelRoutingCenter', 'Open Model Routing Center')}
              </span>
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
