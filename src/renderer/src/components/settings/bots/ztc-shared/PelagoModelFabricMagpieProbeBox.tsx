// Curated provider preset picker grid, local Magpie detection box & endpoint action bar.
import React from 'react'
import { Activity, CheckCircle2, Loader2, Radar, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { MODEL_FABRIC_PRESETS } from '../../../../../../shared/model-fabric/model-fabric-presets'
import type {
  ModelFabricPresetId,
  ModelFabricProbeResult,
  ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { describeModelFabricCheck } from './pelago-model-fabric-check'
import type { LocalMagpieDetectionResult } from './pelago-model-fabric-client'
import { DESTRUCTIVE_TEXT_CLASS, modelFabricPresetLabel } from './pelago-model-fabric-labels'

export function isValidTcpPortText(raw: string): boolean {
  const trimmed = raw.trim()
  if (!/^\d{1,5}$/.test(trimmed)) {
    return false
  }
  const n = Number(trimmed)
  return Number.isInteger(n) && n >= 1 && n <= 65535
}

export function PelagoModelFabricPresetGrid({
  selectedId,
  disabled,
  onSelect
}: {
  selectedId: ModelFabricPresetId
  disabled?: boolean
  onSelect: (id: ModelFabricPresetId) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {MODEL_FABRIC_PRESETS.map((item) => {
        const displayLabel = modelFabricPresetLabel(t, item)
        return (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            title={displayLabel}
            aria-pressed={selectedId === item.id}
            onClick={() => onSelect(item.id)}
            className={cn(
              'flex items-center justify-between gap-1 rounded-md border px-2 py-1.5 text-left text-2xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              selectedId === item.id
                ? 'border-foreground/50 bg-accent font-medium text-foreground'
                : 'border-border bg-background text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            )}
          >
            <span className="truncate">{displayLabel}</span>
            {item.id === 'magpie-local' ? (
              <Badge variant="secondary">
                <span className="text-3xs">{t('pelago.modelFabric.badge.local', 'Local')}</span>
              </Badge>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

export function PelagoModelFabricMagpieProbeBox({
  port,
  detecting,
  disabled,
  result,
  onPortChange,
  onProbe
}: {
  port: string
  detecting: boolean
  disabled?: boolean
  result: LocalMagpieDetectionResult | null
  onPortChange: (next: string) => void
  onProbe: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const portInvalid = port.trim().length > 0 && !isValidTcpPortText(port)
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <Label htmlFor="pmf-magpie-port" variant="settings">
            {t('pelago.modelFabric.magpie.port', 'Port')}
          </Label>
          <div className="w-20">
            <Input
              id="pmf-magpie-port"
              variant="code"
              density="compact"
              aria-invalid={portInvalid || undefined}
              value={port}
              disabled={disabled || detecting}
              onChange={(e) => onPortChange(e.target.value)}
            />
          </div>
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={disabled || detecting || portInvalid}
          onClick={onProbe}
        >
          {detecting ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          ) : (
            <Radar className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.modelFabric.magpie.probeBtn', 'Detect & scan /v1/models')}</span>
        </Button>
      </div>
      {result ? (
        <div
          role={result.detected ? 'status' : 'alert'}
          className={cn(
            'flex items-center gap-1.5 text-2xs',
            result.detected ? 'text-foreground' : 'text-muted-foreground'
          )}
        >
          {result.detected ? (
            <>
              <CheckCircle2 className="size-3.5 shrink-0 text-foreground" aria-hidden />
              <span>
                {t(
                  'pelago.modelFabric.magpie.found',
                  'Connected ({{ms}} ms) · {{models}} models ({{groups}} route groups)',
                  {
                    ms: result.latencyMs,
                    models: result.models.length,
                    groups: result.routeGroupCount
                  }
                )}
              </span>
            </>
          ) : (
            <span>
              {result.error ??
                t(
                  'pelago.modelFabric.magpie.notFound',
                  'Local compatible gateway not responding on this port. You can still save and sync later.'
                )}
            </span>
          )}
        </div>
      ) : (
        <p className="text-3xs text-muted-foreground">
          {t(
            'pelago.modelFabric.magpie.readOnlyHint',
            'Read-only HTTP bridge: Pelago never modifies the local gateway config or manages its process.'
          )}
        </p>
      )}
    </div>
  )
}

export function PelagoModelFabricEndpointActions({
  busy,
  saving,
  probing,
  syncing,
  isEndpointDirty,
  isMetaDirty,
  canSave,
  provider,
  probeResult,
  onProbe,
  onSync,
  onSave
}: {
  busy: boolean
  saving: boolean
  probing: boolean
  syncing: boolean
  isEndpointDirty: boolean
  isMetaDirty: boolean
  canSave: boolean
  provider: ModelFabricProvider
  probeResult: ModelFabricProbeResult | null
  onProbe: () => void
  onSync: () => void
  onSave: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const check = probeResult ? describeModelFabricCheck(t, provider, probeResult) : null
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy || isEndpointDirty}
            onClick={onProbe}
          >
            {probing ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <Activity className="size-3.5" aria-hidden />
            )}
            <span>{t('pelago.modelFabric.sheet.testBtn', 'Test connection')}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy || isEndpointDirty}
            onClick={onSync}
          >
            {syncing ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <RefreshCw className="size-3.5" aria-hidden />
            )}
            <span>{t('pelago.modelFabric.sheet.syncBtn', 'Sync /v1/models')}</span>
          </Button>
        </div>
        {isMetaDirty ? (
          <Button type="button" size="xs" disabled={busy || !canSave} onClick={onSave}>
            {saving ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : null}
            <span>{t('pelago.common.save', 'Save')}</span>
          </Button>
        ) : null}
      </div>
      {isEndpointDirty ? (
        <p className="text-3xs text-muted-foreground">
          {t(
            'pelago.modelFabric.sheet.saveBeforeProbe',
            'Save endpoint changes before testing or syncing with stored keys.'
          )}
        </p>
      ) : null}
      {check?.issue ? (
        <div role="alert" className={cn('space-y-1 text-2xs', DESTRUCTIVE_TEXT_CLASS)}>
          <p>{check.text}</p>
          {check.detail ? (
            <details className="text-3xs text-muted-foreground">
              <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {t('pelago.uxGuards.errorShowDetails', 'Show details')}
              </summary>
              <p className="pt-1 font-mono break-words whitespace-pre-wrap">{check.detail}</p>
            </details>
          ) : null}
        </div>
      ) : probeResult ? (
        <p role="status" className="text-3xs text-muted-foreground">
          {t(
            'pelago.modelFabric.sheet.probeSummary',
            'HTTP {{code}} · {{ms}} ms · {{count}} models discovered',
            {
              code: probeResult.statusCode ?? 200,
              ms: probeResult.latencyMs,
              count: probeResult.discoveredModels.length
            }
          )}
        </p>
      ) : null}
    </>
  )
}
