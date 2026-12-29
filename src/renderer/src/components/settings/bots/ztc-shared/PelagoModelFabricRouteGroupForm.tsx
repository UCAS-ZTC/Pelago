// Form body for PelagoModelFabricRouteGroupSheet with dirty-tracking & spinner states.
import React, { useEffect, useMemo, useState } from 'react'
import { Loader2, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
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
import { SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { isModelFabricRouteGroupRunnable } from '../../../../../../shared/model-fabric/model-fabric-readiness'
import {
  MODEL_FABRIC_ROUTE_STRATEGIES,
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  isReservedRouteGroupProviderId,
  isSafeModelFabricProviderId,
  type ModelFabricCacheAffinityMode,
  type ModelFabricProvider,
  type ModelFabricRouteGroup,
  type ModelFabricRouteGroupTarget,
  type ModelFabricRouteStrategy
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { clearGlobalDefaultModelFabricIf } from './PelagoModelFabricDefaultStrip'
import {
  deleteModelFabricRouteGroup,
  upsertModelFabricRouteGroup
} from './pelago-model-fabric-client'
import {
  DESTRUCTIVE_TEXT_CLASS,
  buildUniqueRouteGroupId,
  modelFabricRouteStrategyLabel,
  parseModelFabricRouteStrategy
} from './pelago-model-fabric-labels'
import { PelagoModelFabricRouteGroupTargets } from './PelagoModelFabricRouteGroupTargets'
import { PelagoModelFabricCacheAffinitySelect } from './PelagoModelFabricRoutingSelects'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoModelFabricRouteGroupForm({
  group,
  providers,
  existingIds,
  target,
  offline,
  saving,
  deleting,
  onSavingChange,
  onDeletingChange,
  onDirtyChange,
  onSaved,
  onDeleted,
  onRequestClose,
  onForceClose
}: {
  group: ModelFabricRouteGroup | null
  providers: readonly ModelFabricProvider[]
  existingIds: ReadonlySet<string>
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  saving: boolean
  deleting: boolean
  onSavingChange: (next: boolean) => void
  onDeletingChange: (next: boolean) => void
  onDirtyChange: (dirty: boolean) => void
  onSaved: (next: ModelFabricRouteGroup) => void
  onDeleted: (id: string) => void
  onRequestClose: () => void
  onForceClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const isEditing = group !== null
  const [label, setLabel] = useState(group?.label ?? '')
  const [groupId, setGroupId] = useState(group?.id ?? '')
  const [idTouched, setIdTouched] = useState(isEditing)
  const [enabled, setEnabled] = useState(group?.enabled ?? true)
  const [strategy, setStrategy] = useState<ModelFabricRouteStrategy>(group?.strategy ?? 'cheapest')
  const [cacheAffinity, setCacheAffinity] = useState<ModelFabricCacheAffinityMode | 'auto'>(
    group?.cacheAffinity ?? 'auto'
  )
  const [targets, setTargets] = useState<ModelFabricRouteGroupTarget[]>(group?.targets ?? [])
  const [confirmDelete, setConfirmDelete] = useState(false)

  const snapshot = JSON.stringify({
    label,
    groupId: isEditing ? group.id : idTouched ? groupId : '',
    enabled,
    strategy,
    cacheAffinity,
    targets
  })
  const [initialSnapshot] = useState(snapshot)
  const isDirty = snapshot !== initialSnapshot
  useEffect(() => {
    onDirtyChange(isDirty)
  }, [isDirty, onDirtyChange])

  const providerById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers])
  const resolvedId = isEditing
    ? group.id
    : idTouched
      ? groupId.trim().toLowerCase()
      : buildUniqueRouteGroupId(label || 'coding', existingIds)
  const idInvalid =
    !isEditing &&
    (!isSafeModelFabricProviderId(resolvedId) ||
      isReservedRouteGroupProviderId(resolvedId) ||
      existingIds.has(resolvedId))
  const busy = saving || deleting || Boolean(offline)
  const canSave = !busy && label.trim().length > 0 && !idInvalid && targets.length > 0

  const handleSave = () => {
    if (!canSave) {
      return
    }
    onSavingChange(true)
    void runWithFinally(
      async () => {
        try {
          const res = await upsertModelFabricRouteGroup(
            {
              id: resolvedId,
              label: label.trim(),
              strategy,
              cacheAffinity: cacheAffinity === 'auto' ? null : cacheAffinity,
              enabled,
              targets
            },
            target
          )
          if (
            !isModelFabricRouteGroupRunnable(res.routeGroup, providerById) &&
            (!target || target.kind === 'local')
          ) {
            clearGlobalDefaultModelFabricIf(
              (cur) =>
                cur.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID &&
                cur.modelId === res.routeGroup.id
            )
          }
          onDirtyChange(false)
          onSaved(res.routeGroup)
          onForceClose()
          toast.success(t('pelago.modelFabric.groups.saved', 'Model group saved.'))
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.modelFabric.groups.saveFailed', 'Could not save model group.')
          )
        }
      },
      () => onSavingChange(false)
    )
  }

  const handleDelete = () => {
    if (!group) {
      return
    }
    onDeletingChange(true)
    void runWithFinally(
      async () => {
        try {
          await deleteModelFabricRouteGroup(group.id, target)
          if (!target || target.kind === 'local') {
            clearGlobalDefaultModelFabricIf(
              (cur) => cur.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID && cur.modelId === group.id
            )
          }
          onDirtyChange(false)
          onDeleted(group.id)
          onForceClose()
          toast.success(t('pelago.modelFabric.groups.deleted', 'Model group removed.'))
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.modelFabric.groups.deleteFailed', 'Could not remove model group.')
          )
        }
      },
      () => onDeletingChange(false)
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <SheetTitle className="min-w-0 max-w-full">
            <span
              className="block max-w-full truncate"
              title={
                isEditing
                  ? group.label
                  : t('pelago.modelFabric.groups.createTitle', 'New model group')
              }
            >
              {isEditing
                ? group.label
                : t('pelago.modelFabric.groups.createTitle', 'New model group')}
            </span>
          </SheetTitle>
          <SheetDescription>
            <span className="block truncate font-mono text-2xs">
              {`pelago-group / ${resolvedId || '…'}`}
            </span>
          </SheetDescription>
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={saving || deleting}
          aria-label={t('pelago.common.close', 'Close')}
          onClick={onRequestClose}
        >
          <X className="size-4" />
        </Button>
      </div>

      <div className="scrollbar-sleek min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <section className="space-y-3 rounded-xl border border-border bg-card/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              {t('pelago.modelFabric.groups.settingsTitle', 'How models are picked')}
            </span>
            <div className="flex items-center gap-2">
              <Label htmlFor="pmf-rg-enabled" variant="settings">
                {enabled
                  ? t('pelago.modelFabric.state.enabled', 'Enabled')
                  : t('pelago.modelFabric.state.disabled', 'Disabled')}
              </Label>
              <Switch
                id="pmf-rg-enabled"
                size="compact"
                checked={enabled}
                disabled={busy}
                onCheckedChange={setEnabled}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="pmf-rg-label" variant="settings">
                {t('pelago.modelFabric.field.label', 'Name')}
              </Label>
              <Input
                id="pmf-rg-label"
                density="compact"
                maxLength={80}
                disabled={busy}
                value={label}
                placeholder={t('pelago.modelFabric.groups.labelPlaceholder', 'e.g. Fast Coding Pool')}
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="pmf-rg-id" variant="settings">
                {t('pelago.modelFabric.groups.idField', 'Group ID')}
              </Label>
              <Input
                id="pmf-rg-id"
                variant="code"
                density="compact"
                maxLength={63}
                disabled={busy || isEditing}
                aria-invalid={idInvalid || undefined}
                value={isEditing ? group.id : idTouched ? groupId : resolvedId}
                onChange={(e) => {
                  setIdTouched(true)
                  setGroupId(e.target.value)
                }}
              />
              {idInvalid ? (
                <p role="alert" className={`text-3xs ${DESTRUCTIVE_TEXT_CLASS}`}>
                  {t(
                    'pelago.modelFabric.groups.idInvalid',
                    'Use a unique lowercase ID (a-z, 0-9, -, _).'
                  )}
                </p>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="pmf-rg-strategy" variant="settings">
                {t('pelago.modelFabric.groups.strategyField', 'Picking order')}
              </Label>
              <Select
                value={strategy}
                disabled={busy}
                onValueChange={(raw) => {
                  const parsed = parseModelFabricRouteStrategy(raw)
                  if (parsed) {
                    setStrategy(parsed)
                  }
                }}
              >
                <SelectTrigger id="pmf-rg-strategy" size="xs" density="compact" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODEL_FABRIC_ROUTE_STRATEGIES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {modelFabricRouteStrategyLabel(t, s)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <PelagoModelFabricCacheAffinitySelect
              id="pmf-rg-affinity"
              value={cacheAffinity}
              strategy={strategy}
              disabled={busy}
              onChange={setCacheAffinity}
            />
          </div>
        </section>

        <PelagoModelFabricRouteGroupTargets
          providers={providers}
          providerById={providerById}
          targets={targets}
          busy={busy}
          onChange={setTargets}
        />

        {isEditing ? (
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5">
            <div className="min-w-0 flex-1 text-2xs font-medium text-foreground">
              {t('pelago.modelFabric.groups.deleteTitle', 'Remove model group')}
            </div>
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                >
                  {t('pelago.common.cancel', 'Cancel')}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  disabled={busy}
                  onClick={handleDelete}
                >
                  {deleting ? (
                    <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
                  ) : null}
                  {t('pelago.modelFabric.groups.confirmDeleteBtn', 'Confirm delete')}
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-3.5" aria-hidden />
                <span>{t('pelago.modelFabric.groups.deleteBtn', 'Delete')}</span>
              </Button>
            )}
          </section>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={onRequestClose}>
          {t('pelago.common.cancel', 'Cancel')}
        </Button>
        <Button type="button" size="xs" disabled={!canSave} onClick={handleSave}>
          {saving ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : null}
          {t('pelago.common.save', 'Save')}
        </Button>
      </div>
    </div>
  )
}
