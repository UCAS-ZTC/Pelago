// Provider choice follow-up inside PelagoModelFabricAddDialog: the API key, then the advanced part.
import React, { useState } from 'react'
import { ExternalLink, Eye, EyeOff, ListPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  MAX_BATCH_API_KEYS_INPUT_CHARS,
  classifyPastedKeyText
} from '../../../../../../shared/model-fabric/model-fabric-batch-keys'
import { DESTRUCTIVE_TEXT_CLASS, modelFabricPresetLabel } from './pelago-model-fabric-labels'
import {
  PelagoModelFabricAdvancedFields,
  type ModelFabricAdvancedFieldsProps
} from './PelagoModelFabricAdvancedFields'

export function PelagoModelFabricAddFields({
  apiKey,
  multiKeyMode,
  keyBatchCount,
  duplicateCount,
  keyErr,
  onApiKeyChange,
  onToggleMultiKeyMode,
  ...advancedProps
}: ModelFabricAdvancedFieldsProps & {
  apiKey: string
  multiKeyMode: boolean
  keyBatchCount: number
  duplicateCount: number
  keyErr: string | null
  onApiKeyChange: (next: string) => void
  onToggleMultiKeyMode: (next?: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [revealBatchKeys, setRevealBatchKeys] = useState(false)
  const { preset, authMode, disabled } = advancedProps
  const isCustom = preset.id === 'custom'
  const keyRequired = preset.requiresApiKey && authMode !== 'none'
  const { keyPageUrl } = preset
  const advanced = <PelagoModelFabricAdvancedFields key={preset.id} {...advancedProps} />
  return (
    <>
      {isCustom ? advanced : null}
      <div className="min-w-0 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="pmf-add-key" variant="settings">
            {keyRequired
              ? t('pelago.modelFabric.field.apiKeyOptionalNow', 'API Key (encrypted)')
              : t('pelago.modelFabric.field.apiKeyOptional', 'Token (optional)')}
          </Label>
          <div className="flex items-center gap-1.5">
            {keyBatchCount > 1 ? (
              <Badge variant="secondary">
                <span className="text-3xs tabular-nums">
                  {t('pelago.modelFabric.keys.batchCount', '{{count}} keys ready', {
                    count: keyBatchCount
                  })}
                </span>
              </Badge>
            ) : null}
            {multiKeyMode ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled}
                onClick={() => setRevealBatchKeys((prev) => !prev)}
              >
                {revealBatchKeys ? (
                  <EyeOff className="size-3" aria-hidden />
                ) : (
                  <Eye className="size-3" aria-hidden />
                )}
                <span>
                  {revealBatchKeys
                    ? t('pelago.modelFabric.keys.hideBtn', 'Hide')
                    : t('pelago.modelFabric.keys.showBtn', 'Show')}
                </span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                setRevealBatchKeys(false)
                onToggleMultiKeyMode()
              }}
            >
              <ListPlus className="size-3" aria-hidden />
              <span>
                {multiKeyMode
                  ? t('pelago.modelFabric.keys.singleModeBtn', 'Single key')
                  : t('pelago.modelFabric.keys.batchModeBtn', 'Batch paste')}
              </span>
            </Button>
          </div>
        </div>
        {multiKeyMode ? (
          <textarea
            id="pmf-add-key"
            rows={3}
            maxLength={MAX_BATCH_API_KEYS_INPUT_CHARS}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            data-1p-ignore="true"
            data-lpignore="true"
            spellCheck={false}
            disabled={disabled}
            aria-invalid={Boolean(keyErr) || undefined}
            aria-describedby={keyErr ? 'pmf-add-key-error' : undefined}
            value={apiKey}
            placeholder={t(
              'pelago.modelFabric.keys.batchPlaceholder',
              'Paste one or more API keys (one per line, all encrypted at rest)…'
            )}
            onChange={(e) => onApiKeyChange(e.target.value)}
            className={cn(
              'flex min-h-20 w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs text-foreground shadow-2xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
              !revealBatchKeys && '[-webkit-text-security:disc]'
            )}
          />
        ) : (
          <Input
            id="pmf-add-key"
            type="password"
            density="compact"
            autoComplete="new-password"
            autoCorrect="off"
            autoCapitalize="off"
            data-1p-ignore="true"
            data-lpignore="true"
            spellCheck={false}
            disabled={disabled}
            aria-invalid={Boolean(keyErr) || undefined}
            aria-describedby={keyErr ? 'pmf-add-key-error' : undefined}
            value={apiKey}
            placeholder="sk-..."
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text')
              if (/[\r\n]/.test(pasted) || pasted.length > MAX_BATCH_API_KEYS_INPUT_CHARS) {
                e.preventDefault()
                const classified = classifyPastedKeyText(pasted)
                if (classified.mode === 'batch') {
                  setRevealBatchKeys(false)
                  onToggleMultiKeyMode(true)
                  onApiKeyChange(classified.text)
                } else {
                  onApiKeyChange(classified.text)
                }
              }
            }}
            onChange={(e) => onApiKeyChange(e.target.value)}
          />
        )}
        {keyErr ? (
          <p id="pmf-add-key-error" role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
            {keyErr}
          </p>
        ) : keyRequired ? (
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.modelFabric.field.apiKeyHint',
              'Your API key is the access credential from your AI service so Pelago can call it on your account.'
            )}
          </p>
        ) : null}
        {keyPageUrl ? (
          <Button
            type="button"
            size="xs"
            variant="link"
            onClick={() => void window.api.shell.openUrl(keyPageUrl)}
          >
            <span>
              {t(
                'pelago.modelFabric.add.getKey',
                'No key yet? Create one on the {{label}} website',
                { label: modelFabricPresetLabel(t, preset) }
              )}
            </span>
            <ExternalLink className="size-3" aria-hidden />
          </Button>
        ) : null}
        {duplicateCount > 0 && !keyErr ? (
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.modelFabric.keys.duplicatesSkipped',
              '{{count}} duplicate key line(s) will be skipped automatically.',
              { count: duplicateCount }
            )}
          </p>
        ) : null}
      </div>
      {isCustom ? null : advanced}
    </>
  )
}
