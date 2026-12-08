// Endpoint/auth/key form inputs inside PelagoModelFabricAddDialog.
import React from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ModelFabricPreset } from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_AUTH_MODES,
  type ModelFabricAuthMode,
  type ModelFabricProtocol
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import type { NormalizedBaseUrlResult } from '../../../../../../shared/model-fabric/model-fabric-url-normalization'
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
  apiKey,
  norm,
  keyErr,
  disabled,
  onLabelChange,
  onProtocolChange,
  onBaseUrlChange,
  onAuthModeChange,
  onApiKeyChange
}: {
  preset: ModelFabricPreset
  label: string
  protocol: ModelFabricProtocol
  baseUrl: string
  authMode: ModelFabricAuthMode
  apiKey: string
  norm: NormalizedBaseUrlResult | null
  keyErr: string | null
  disabled: boolean
  onLabelChange: (next: string) => void
  onProtocolChange: (raw: string) => void
  onBaseUrlChange: (next: string) => void
  onAuthModeChange: (next: ModelFabricAuthMode) => void
  onApiKeyChange: (next: string) => void
}): React.JSX.Element {
  const t = useTranslate()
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

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
          <Label htmlFor="pmf-add-key" variant="settings">
            {preset.requiresApiKey
              ? t('pelago.modelFabric.field.apiKeyOptionalNow', 'API Key (encrypted)')
              : t('pelago.modelFabric.field.apiKeyOptional', 'Token (optional)')}
          </Label>
          <Input
            id="pmf-add-key"
            type="password"
            density="compact"
            autoComplete="new-password"
            spellCheck={false}
            disabled={disabled}
            aria-invalid={Boolean(keyErr) || undefined}
            value={apiKey}
            placeholder="sk-..."
            onChange={(e) => onApiKeyChange(e.target.value)}
          />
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
