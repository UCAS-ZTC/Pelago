import { useState } from 'react'
import { Cloud, Info } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type {
  SpeechModelManifest,
  SpeechModelState,
  VoiceSettings
} from '../../../../../shared/speech/speech-types'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import { SETTINGS_GROUP_BLEED_CLASS, SettingsGroup } from '../section-layout/SettingsGroup'
import {
  speechModelTab,
  voiceSpeechModelRows,
  type VoiceSpeechModelTab
} from './voice-speech-model-rows'
import {
  SPEECH_MODEL_GRID_COLUMNS,
  SPEECH_MODEL_WIDE_ONLY,
  VoiceSpeechModelRow
} from './VoiceSpeechModelRow'
import { VoiceDictationLanguageSetting } from './VoiceDictationLanguageSetting'
import { VOICE_SETTING_ANCHORS } from './voice-pane-search'
import { cancelSpeechModelDownload, startSpeechModelDownload } from './speech-model-download'

type VoiceSpeechModelSectionProps = {
  voiceSettings: VoiceSettings
  catalog: SpeechModelManifest[]
  modelStates: SpeechModelState[]
  /** The language quality is rated for. */
  ratingLanguage: string
  /** The model to set up, tagged Recommended, while dictation has no usable model. */
  setUpModelId: string | undefined
  setUpPending: boolean
  onSetUp: () => void
  onUpdateVoiceSettings: (updates: Partial<VoiceSettings>) => void
  onOpenCloudSetup: (modelId: string) => void
  onRefreshModelStates: () => void
  /** Provider rows (API keys, base URL) shown under the cloud models. */
  cloudSettings: React.ReactNode
}

export function VoiceSpeechModelSection({
  voiceSettings,
  catalog,
  modelStates,
  ratingLanguage,
  setUpModelId,
  setUpPending,
  onSetUp,
  onUpdateVoiceSettings,
  onOpenCloudSetup,
  onRefreshModelStates,
  cloudSettings
}: VoiceSpeechModelSectionProps): React.JSX.Element {
  const t = useTranslate()
  const selectedModel = catalog.find((m) => m.id === voiceSettings.sttModel)
  const hasLocalModels = catalog.some((m) => m.provider === 'local')
  const [chosenTab, setTab] = useState<VoiceSpeechModelTab | null>(null)
  // While a model is recommended, open on the tab that shows it; default to cloud when local models are unbundled.
  const defaultTab: VoiceSpeechModelTab = hasLocalModels ? 'local' : 'cloud'
  const tab =
    chosenTab ?? (selectedModel && !setUpModelId ? speechModelTab(selectedModel) : defaultTab)
  const [pendingDeleteModelIds, setPendingDeleteModelIds] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const rows = voiceSpeechModelRows(catalog, modelStates, tab, ratingLanguage)

  const setDeletePending = (modelId: string, pending: boolean): void =>
    setPendingDeleteModelIds((prev) => {
      const next = new Set(prev)
      if (pending) {
        next.add(modelId)
      } else {
        next.delete(modelId)
      }
      return next
    })

  const deleteModel = (modelId: string): void => {
    if (pendingDeleteModelIds.has(modelId)) {
      return
    }
    setDeletePending(modelId, true)
    void window.api.speech
      .deleteModel(modelId)
      .then(onRefreshModelStates)
      .catch(() =>
        toast.error(t('auto.components.settings.VoicePane.68de13f72c', 'Failed to delete model.'))
      )
      .finally(() => setDeletePending(modelId, false))
  }

  const title = t('auto.components.settings.VoicePane.c5ea32143e', 'Speech model')
  return (
    <SettingsGroup
      id={VOICE_SETTING_ANCHORS.speechModel}
      title={title}
      action={
        <SettingsSegmentedControl
          size="sm"
          value={tab}
          onChange={setTab}
          ariaLabel={t('components.settings.voice.models.where', 'Where models run')}
          options={[
            {
              value: 'local',
              label: t('components.settings.voice.models.local', 'On this computer')
            },
            { value: 'cloud', label: t('components.settings.voice.models.cloud', 'Cloud') }
          ]}
        />
      }
    >
      {/* Model rows span the card so the selected row's highlight reaches its edges. */}
      {tab === 'local' && !hasLocalModels ? (
        <div
          data-pelago-unbundled-speech-notice=""
          className="my-2 flex flex-col gap-3 rounded-xl border border-border bg-muted/25 p-4"
        >
          <div className="flex items-start gap-2.5">
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 space-y-1">
              <div className="text-sm font-medium text-foreground">
                {t(
                  'pelago.voice.unbundledLocalTitle',
                  'Offline speech runtime is excluded in this slim build'
                )}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  'pelago.voice.unbundledLocalDesc',
                  'To keep Pelago lightweight, the local native transcription engine is not bundled by default. OpenAI and OpenAI-compatible transcription endpoints (such as Groq or self-hosted Whisper-compatible APIs) work out of the box, or rebuild with PELAGO_BUNDLE_SPEECH=1.'
                )}
              </p>
            </div>
          </div>
          <div>
            <Button type="button" size="sm" variant="outline" onClick={() => setTab('cloud')}>
              <Cloud className="size-3.5" aria-hidden />
              <span>{t('pelago.voice.switchToCloudBtn', 'Use Cloud speech providers')}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className={cn('@container', SETTINGS_GROUP_BLEED_CLASS)}>
          <div role="list" aria-label={title} className={SPEECH_MODEL_GRID_COLUMNS}>
            <div
              aria-hidden="true"
              data-settings-row=""
              className="col-span-full grid grid-cols-subgrid gap-x-3 px-5 py-2 text-xs text-muted-foreground"
            >
              <span>{t('components.settings.voice.models.columnModel', 'Model')}</span>
              <span className={SPEECH_MODEL_WIDE_ONLY}>
                {t('components.settings.voice.models.columnQuality', 'Quality')}
              </span>
              <span className={cn('text-right', SPEECH_MODEL_WIDE_ONLY)}>
                {tab === 'local' ? t('components.settings.voice.models.columnSize', 'Size') : null}
              </span>
            </div>
            {rows.map((row) => (
              <VoiceSpeechModelRow
                key={row.manifest.id}
                row={row}
                active={voiceSettings.sttModel === row.manifest.id}
                recommended={setUpModelId === row.manifest.id}
                setUpPending={setUpPending}
                deletePending={pendingDeleteModelIds.has(row.manifest.id)}
                onUse={(modelId) => onUpdateVoiceSettings({ sttModel: modelId })}
                onDownload={(modelId) => startSpeechModelDownload(modelId, onRefreshModelStates)}
                onCancelDownload={(modelId) =>
                  cancelSpeechModelDownload(modelId, onRefreshModelStates)
                }
                onDelete={deleteModel}
                onSetUpCloud={onOpenCloudSetup}
                onSetUp={onSetUp}
              />
            ))}
          </div>
        </div>
      )}
      {tab === 'cloud' && !hasLocalModels ? (
        <p className="py-2 text-2xs text-muted-foreground">
          {t(
            'pelago.voice.cloudDefaultSlimNote',
            'Offline local speech models are excluded in the slim build; cloud providers are selected by default.'
          )}
        </p>
      ) : null}
      {tab === 'cloud' ? cloudSettings : null}
      <VoiceDictationLanguageSetting
        voiceSettings={voiceSettings}
        selectedModel={selectedModel}
        onUpdateVoiceSettings={onUpdateVoiceSettings}
      />
    </SettingsGroup>
  )
}
