// Endpoint/auth/key form inputs inside PelagoModelFabricAddDialog.
import React, { useState } from 'react'
import { Eye, EyeOff, ListPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  MAX_BATCH_API_KEYS_INPUT_CHARS,
  classifyPastedKeyText
} from '../../../../../../shared/model-fabric/model-fabric-batch-keys'
import type { ModelFabricPreset } from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_AUTH_MODES,
  type ModelFabricAuthMode,
  type ModelFabricProtocol
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import type { NormalizedBaseUrlResult } from '../../../../../../shared/model-fabric/model-fabric-url-normalization'
import { isPrivateLanBaseUrl } from './pelago-model-fabric-add-submit'
import {
  DESTRUCTIVE_TEXT_CLASS,
  localizeUrlValidationReason,
  modelFabricAuthModeLabel,
  modelFabricProtocolLabel,
  parseModelFabricAuthMode
} from './pelago-model-fabric-labels'

export function PelagoModelFabricAddFields({
  preset,
  label,
  protocol,
  baseUrl,
  authMode,
  allowPrivateNetwork,
  apiKey,
  multiKeyMode,
  keyBatchCount,
  duplicateCount,
  norm,
  keyErr,
  disabled,
  onLabelChange,
  onProtocolChange,
  onBaseUrlChange,
  onAuthModeChange,
  onAllowPrivateNetworkChange,
  onApiKeyChange,
  onToggleMultiKeyMode
}: {
  preset: ModelFabricPreset
  label: string
  protocol: ModelFabricProtocol
  baseUrl: string
  authMode: ModelFabricAuthMode
  allowPrivateNetwork: boolean
  apiKey: string
  multiKeyMode: boolean
  keyBatchCount: number
  duplicateCount: number
  norm: NormalizedBaseUrlResult | null
  keyErr: string | null
  disabled: boolean
  onLabelChange: (next: string) => void
  onProtocolChange: (raw: string) => void
  onBaseUrlChange: (next: string) => void
  onAuthModeChange: (next: ModelFabricAuthMode) => void
  onAllowPrivateNetworkChange: (next: boolean) => void
  onApiKeyChange: (next: string) => void
  onToggleMultiKeyMode: (next?: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [revealBatchKeys, setRevealBatchKeys] = useState(false)
  const showPrivateToggle =
    preset.id === 'custom' || preset.id === 'ollama' || isPrivateLanBaseUrl(baseUrl)
  return (
    <>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="pmf-add-label" variant="settings">
            {t('pelago.modelFabric.field.label', 'Name')}
          </Label>
          <Input
            id="pmf-add-label"
            density="compact"
            maxLength={80}
            disabled={disabled}
            value={label}
            onChange={(e) => onLabelChange(e.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="pmf-add-proto" variant="settings">
            {t('pelago.modelFabric.field.protocol', 'Wire Protocol')}
          </Label>
          <Select value={protocol} disabled={disabled} onValueChange={onProtocolChange}>
            <SelectTrigger id="pmf-add-proto" size="xs" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {preset.supportedProtocols.map((p) => (
                <SelectItem key={p} value={p}>
                  {modelFabricProtocolLabel(t, p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="pmf-add-url" variant="settings">
          {t('pelago.modelFabric.field.baseUrl', 'Base URL')}
        </Label>
        <Input
          id="pmf-add-url"
          variant="code"
          density="compact"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={Boolean(norm && !norm.ok) || undefined}
          value={baseUrl}
          placeholder="https://api.example.com/v1"
          onChange={(e) => onBaseUrlChange(e.target.value)}
        />
        {norm && !norm.ok ? (
          <p role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
            {localizeUrlValidationReason(t, norm.reason)}
          </p>
        ) : norm?.ok && norm.strippedSuffix ? (
          <p className="font-mono text-3xs text-muted-foreground">
            {t('pelago.modelFabric.field.normalizedHint', 'Normalized → {{url}}', {
              url: norm.normalized
            })}
          </p>
        ) : null}
      </div>

      {showPrivateToggle ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-2">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="pmf-add-private" variant="control">
              <span className="text-2xs font-medium text-foreground">
                {t('pelago.modelFabric.field.allowPrivate', 'Allow private LAN addresses')}
              </span>
            </Label>
            <p className="text-3xs text-muted-foreground">
              {t(
                'pelago.modelFabric.field.allowPrivateHint',
                'Enable only for self-hosted RFC1918/Tailscale gateways. Cloud IMDS stays blocked.'
              )}
            </p>
          </div>
          <Switch
            id="pmf-add-private"
            size="compact"
            checked={allowPrivateNetwork}
            disabled={disabled}
            onCheckedChange={onAllowPrivateNetworkChange}
          />
        </div>
      ) : null}

      <div className="space-y-2.5">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="pmf-add-auth" variant="settings">
            {t('pelago.modelFabric.field.authMode', 'Auth Header')}
          </Label>
          <Select
            value={authMode}
            disabled={disabled}
            onValueChange={(v) => {
              const parsed = parseModelFabricAuthMode(v)
              if (parsed) {
                onAuthModeChange(parsed)
              }
            }}
          >
            <SelectTrigger id="pmf-add-auth" size="xs" density="compact" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODEL_FABRIC_AUTH_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  {modelFabricAuthModeLabel(t, m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="min-w-0 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="pmf-add-key" variant="settings">
              {preset.requiresApiKey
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
      </div>
      {keyErr ? (
        <p role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
          {keyErr}
        </p>
      ) : null}
    </>
  )
}
