// Compact inline Select controls for provider key-routing strategy and prompt-cache affinity.
import React from 'react'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  MODEL_FABRIC_CACHE_AFFINITY_MODES,
  MODEL_FABRIC_KEY_STRATEGIES,
  type ModelFabricCacheAffinityMode,
  type ModelFabricKeyStrategy,
  type ModelFabricRouteStrategy
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  modelFabricCacheAffinityLabel,
  modelFabricKeyStrategyLabel,
  parseModelFabricCacheAffinity,
  parseModelFabricKeyStrategy
} from './pelago-model-fabric-labels'

export function PelagoModelFabricKeyStrategySelect({
  value,
  disabled,
  onChange
}: {
  value: ModelFabricKeyStrategy
  disabled?: boolean
  onChange: (next: ModelFabricKeyStrategy) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(raw) => {
        const parsed = parseModelFabricKeyStrategy(raw)
        if (parsed && parsed !== value) {
          onChange(parsed)
        }
      }}
    >
      <SelectTrigger
        size="xs"
        density="compact"
        aria-label={t('pelago.modelFabric.strategy.label', 'Order in which keys are used')}
        className="min-w-28 w-auto"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {MODEL_FABRIC_KEY_STRATEGIES.map((strategy) => (
          <SelectItem key={strategy} value={strategy}>
            {modelFabricKeyStrategyLabel(t, strategy)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function PelagoModelFabricCacheAffinitySelect({
  id,
  value,
  strategy,
  disabled,
  onChange
}: {
  id: string
  value: ModelFabricCacheAffinityMode | 'auto'
  strategy: ModelFabricRouteStrategy
  disabled?: boolean
  onChange: (next: ModelFabricCacheAffinityMode | 'auto') => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} variant="settings">
        {t('pelago.modelFabric.affinity.label', 'Prompt cache (saves cost)')}
      </Label>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(raw) => {
          const parsed = parseModelFabricCacheAffinity(raw)
          if (parsed) {
            onChange(parsed)
          }
        }}
      >
        <SelectTrigger id={id} size="xs" density="compact" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="auto">{modelFabricCacheAffinityLabel(t, 'auto', strategy)}</SelectItem>
          {MODEL_FABRIC_CACHE_AFFINITY_MODES.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {modelFabricCacheAffinityLabel(t, mode, strategy)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
