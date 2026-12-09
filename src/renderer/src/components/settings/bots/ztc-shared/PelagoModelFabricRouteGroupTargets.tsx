// Ordered member-model target list & add-target picker inside PelagoModelFabricRouteGroupSheet.
import React, { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  MODEL_FABRIC_MAX_GROUP_TARGETS,
  MODEL_FABRIC_MAX_MODEL_ID_LENGTH,
  type ModelFabricProvider,
  type ModelFabricRouteGroupTarget
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { DESTRUCTIVE_TEXT_CLASS } from './pelago-model-fabric-labels'

const CUSTOM_MODEL_SENTINEL = '__custom__'

export function PelagoModelFabricRouteGroupTargets({
  providers,
  providerById,
  targets,
  busy,
  onChange
}: {
  providers: readonly ModelFabricProvider[]
  providerById: ReadonlyMap<string, ModelFabricProvider>
  targets: readonly ModelFabricRouteGroupTarget[]
  busy: boolean
  onChange: React.Dispatch<React.SetStateAction<ModelFabricRouteGroupTarget[]>>
}): React.JSX.Element {
  const t = useTranslate()
  const [pickProviderId, setPickProviderId] = useState(providers[0]?.id ?? '')
  const [pickModelChoice, setPickModelChoice] = useState(
    providers[0]?.models[0]?.id ?? CUSTOM_MODEL_SENTINEL
  )
  const [customModelId, setCustomModelId] = useState('')

  const resolvedProviderId = providerById.has(pickProviderId)
    ? pickProviderId
    : (providers[0]?.id ?? '')
  const selectedProvider = providerById.get(resolvedProviderId) ?? null
  const resolvedModelChoice =
    pickModelChoice === CUSTOM_MODEL_SENTINEL ||
    (selectedProvider?.models.some((m) => m.id === pickModelChoice) ?? false)
      ? pickModelChoice
      : (selectedProvider?.models[0]?.id ?? CUSTOM_MODEL_SENTINEL)
  const candidateModel = (
    resolvedModelChoice === CUSTOM_MODEL_SENTINEL ? customModelId : resolvedModelChoice
  ).trim()
  const isDupTarget =
    candidateModel.length > 0 &&
    targets.some(
      (item) =>
        item.providerId === resolvedProviderId &&
        item.modelId.toLowerCase() === candidateModel.toLowerCase()
    )
  const canAddTarget =
    !busy &&
    Boolean(selectedProvider) &&
    candidateModel.length > 0 &&
    !isDupTarget &&
    targets.length < MODEL_FABRIC_MAX_GROUP_TARGETS

  const handleProviderPick = (pid: string) => {
    setPickProviderId(pid)
    const nextProvider = providerById.get(pid)
    setPickModelChoice(nextProvider?.models[0]?.id ?? CUSTOM_MODEL_SENTINEL)
    setCustomModelId('')
  }

  const handleAddTarget = () => {
    if (!canAddTarget) {
      return
    }
    const nextTargets = [...targets, { providerId: resolvedProviderId, modelId: candidateModel }]
    onChange(nextTargets)
    if (resolvedModelChoice === CUSTOM_MODEL_SENTINEL) {
      setCustomModelId('')
      return
    }
    const nextUnadded = selectedProvider?.models.find(
      (m) =>
        !nextTargets.some(
          (item) =>
            item.providerId === resolvedProviderId &&
            item.modelId.toLowerCase() === m.id.toLowerCase()
        )
    )
    if (nextUnadded) {
      setPickModelChoice(nextUnadded.id)
    }
  }

  const handleMove = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta
    if (nextIdx < 0 || nextIdx >= targets.length) {
      return
    }
    onChange((prev) => {
      const copy = [...prev]
      const [moved] = copy.splice(index, 1)
      if (!moved) {
        return prev
      }
      copy.splice(nextIdx, 0, moved)
      return copy
    })
  }

  return (
    <section className="space-y-2.5 rounded-xl border border-border bg-card/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          {t('pelago.modelFabric.groups.targetsTitle', 'Member Models')}
        </span>
        <Badge variant="outline">
          <span className="text-3xs tabular-nums">
            {targets.length} / {MODEL_FABRIC_MAX_GROUP_TARGETS}
          </span>
        </Badge>
      </div>
      {targets.length === 0 ? (
        <div className="rounded-md border border-dashed border-border/80 px-3 py-2 text-2xs text-muted-foreground">
          {t(
            'pelago.modelFabric.groups.targetsEmpty',
            'Add at least one provider model below. Cross-protocol targets are bridged automatically.'
          )}
        </div>
      ) : (
        <div className="divide-y divide-border/70 rounded-md border border-border/80 bg-background/60">
          {targets.map((item, idx) => (
            <div
              key={`${item.providerId}:${item.modelId}`}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5 text-2xs">
                <span className="w-5 shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                  #{idx + 1}
                </span>
                <span className="max-w-36 shrink-0 truncate font-medium text-foreground">
                  {providerById.get(item.providerId)?.label ?? item.providerId}
                </span>
                <span className="text-muted-foreground">/</span>
                <span className="truncate font-mono text-3xs text-muted-foreground">
                  {item.modelId}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={busy || idx === 0}
                  aria-label={t('pelago.modelFabric.groups.moveTargetUp', 'Move target up')}
                  onClick={() => handleMove(idx, -1)}
                >
                  <ArrowUp className="size-3" />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={busy || idx === targets.length - 1}
                  aria-label={t('pelago.modelFabric.groups.moveTargetDown', 'Move target down')}
                  onClick={() => handleMove(idx, 1)}
                >
                  <ArrowDown className="size-3" />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  disabled={busy}
                  aria-label={t('pelago.modelFabric.groups.removeTargetAria', 'Remove target')}
                  onClick={() => onChange((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="size-3 text-muted-foreground" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {providers.length > 0 && targets.length < MODEL_FABRIC_MAX_GROUP_TARGETS ? (
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto]">
            <Select value={resolvedProviderId} disabled={busy} onValueChange={handleProviderPick}>
              <SelectTrigger
                size="xs"
                density="compact"
                aria-label={t('pelago.modelFabric.groups.pickProviderAria', 'Select provider')}
                className="w-full min-w-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={resolvedModelChoice} disabled={busy} onValueChange={setPickModelChoice}>
              <SelectTrigger
                size="xs"
                density="compact"
                aria-label={t('pelago.modelFabric.groups.pickModelAria', 'Select model')}
                className="w-full min-w-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(selectedProvider?.models ?? []).map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.displayName ? `${m.displayName} (${m.id})` : m.id}
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_MODEL_SENTINEL}>
                  {t('pelago.modelFabric.picker.customModelId', 'Enter custom model ID…')}
                </SelectItem>
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={!canAddTarget}
              onClick={handleAddTarget}
            >
              <Plus className="size-3.5" aria-hidden />
              <span>{t('pelago.modelFabric.groups.addTargetBtn', 'Add')}</span>
            </Button>
          </div>
          {resolvedModelChoice === CUSTOM_MODEL_SENTINEL ? (
            <Input
              variant="code"
              density="compact"
              maxLength={MODEL_FABRIC_MAX_MODEL_ID_LENGTH}
              spellCheck={false}
              disabled={busy}
              aria-label={t('pelago.modelFabric.picker.manualModelAria', 'Custom model ID')}
              value={customModelId}
              placeholder={t(
                'pelago.modelFabric.models.addPlaceholder',
                'Add model ID (e.g. deepseek-chat)'
              )}
              onChange={(e) => setCustomModelId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleAddTarget()
                }
              }}
            />
          ) : null}
          {isDupTarget ? (
            <p role="alert" className={`text-3xs ${DESTRUCTIVE_TEXT_CLASS}`}>
              {t(
                'pelago.modelFabric.groups.duplicateTarget',
                'This provider/model target is already in the group.'
              )}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
