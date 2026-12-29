// Name, address and sign-in details of a new provider: known providers fill them in, a custom endpoint asks for them.
import React, { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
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

export type ModelFabricAdvancedFieldsProps = {
  preset: ModelFabricPreset
  label: string
  protocol: ModelFabricProtocol
  baseUrl: string
  authMode: ModelFabricAuthMode
  allowPrivateNetwork: boolean
  norm: NormalizedBaseUrlResult | null
  disabled: boolean
  onLabelChange: (next: string) => void
  onProtocolChange: (raw: string) => void
  onBaseUrlChange: (next: string) => void
  onAuthModeChange: (next: ModelFabricAuthMode) => void
  onAllowPrivateNetworkChange: (next: boolean) => void
}

export function PelagoModelFabricAdvancedFields({
  preset,
  label,
  protocol,
  baseUrl,
  authMode,
  allowPrivateNetwork,
  norm,
  disabled,
  onLabelChange,
  onProtocolChange,
  onBaseUrlChange,
  onAuthModeChange,
  onAllowPrivateNetworkChange
}: ModelFabricAdvancedFieldsProps): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(preset.id === 'custom')
  const showPrivateToggle =
    preset.id === 'custom' || preset.id === 'ollama' || isPrivateLanBaseUrl(baseUrl)
  // A value that blocks saving is never hidden, and correcting it does not fold the fields away.
  if (!open && (!label.trim() || !norm?.ok)) {
    setOpen(true)
  }
  return (
    <div className="rounded-lg border border-border">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger variant="summary">
          <span className="text-2xs">
            {t('pelago.modelFabric.add.advanced', 'Advanced: name, address and sign-in method')}
          </span>
          <ChevronDown
            className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-3 border-t border-border px-2.5 py-2.5">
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
                  {t('pelago.modelFabric.field.protocol', 'API format')}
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
                {t('pelago.modelFabric.field.baseUrl', 'Address (Base URL)')}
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
              ) : (
                <p className="text-3xs text-muted-foreground">
                  {preset.id === 'custom'
                    ? t(
                        'pelago.modelFabric.field.baseUrlHintCustom',
                        'The API web address your provider gave you. It often ends with /v1.'
                      )
                    : t(
                        'pelago.modelFabric.field.baseUrlHint',
                        'The web address for the AI service. Usually keep the default unless you use a custom or proxy address.'
                      )}
                </p>
              )}
            </div>

            {showPrivateToggle ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-2">
                <div className="min-w-0 space-y-0.5">
                  <Label htmlFor="pmf-add-private" variant="control">
                    <span className="text-2xs font-medium text-foreground">
                      {t('pelago.modelFabric.field.allowPrivate', 'Allow addresses on the local network')}
                    </span>
                  </Label>
                  <p className="text-3xs text-muted-foreground">
                    {t(
                      'pelago.modelFabric.field.allowPrivateHint',
                      'Turn this on only if the AI service runs on another device in your own network.'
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

            <div className="min-w-0 space-y-1">
              <Label htmlFor="pmf-add-auth" variant="settings">
                {t('pelago.modelFabric.field.authMode', 'How the key is sent')}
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
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
