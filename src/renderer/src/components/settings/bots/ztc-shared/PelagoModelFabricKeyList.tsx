// Encrypted multi-key failover pool editor (`Order` priority, masked tails only, zero raw secrets shown).
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, KeyRound, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  MODEL_FABRIC_MAX_KEYS_PER_PROVIDER,
  validateRawApiKey,
  type ModelFabricKeyMeta,
  type ModelFabricKeyStrategy,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  removeModelFabricKey,
  reorderModelFabricKeys,
  updateModelFabricKey,
  upsertModelFabricProvider
} from './pelago-model-fabric-client'
import {
  DESTRUCTIVE_TEXT_CLASS,
  localizeKeyValidationError,
  modelFabricKeyStrategyHint
} from './pelago-model-fabric-labels'
import { PelagoModelFabricKeyAddForm } from './PelagoModelFabricKeyAddForm'
import { PelagoModelFabricKeyStrategySelect } from './PelagoModelFabricRoutingSelects'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

function readAddFormDraftDirty(container: HTMLDivElement | null): boolean {
  if (!container) {
    return false
  }
  const fields = container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input, textarea'
  )
  for (const field of fields) {
    if (field.value.trim().length > 0) {
      return true
    }
  }
  return false
}

export function PelagoModelFabricKeyList({
  provider,
  target,
  disabled,
  onDirtyChange,
  onUpdated
}: {
  provider: ModelFabricProvider
  target?: ZtcSharedRuntimeTarget
  disabled?: boolean
  onDirtyChange?: (dirty: boolean) => void
  onUpdated: (next: ModelFabricProvider) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [editSecret, setEditSecret] = useState('')
  const [addDraftDirty, setAddDraftDirty] = useState(false)
  const addFormRef = useRef<HTMLDivElement | null>(null)

  const syncAddDraftDirty = useCallback(() => {
    setAddDraftDirty(readAddFormDraftDirty(addFormRef.current))
  }, [])

  const sortedKeys = [...provider.keys].toSorted((a, b) => a.order - b.order)
  const rawEditErr = editSecret.length > 0 ? validateRawApiKey(editSecret) : null
  const editErr = rawEditErr ? localizeKeyValidationError(t, rawEditErr) : null
  const canAddMore = provider.keys.length < MODEL_FABRIC_MAX_KEYS_PER_PROVIDER
  const isLocked = Boolean(disabled || busy)
  const isDirty =
    (canAddMore && addDraftDirty) || (editingKeyId !== null && editSecret.trim().length > 0)

  useEffect(() => {
    syncAddDraftDirty()
  }, [busy, canAddMore, provider, syncAddDraftDirty])

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const runAction = async (fn: () => Promise<void>) => {
    setConfirmRemoveId(null)
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await fn()
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.modelFabric.keys.actionFailed', 'Could not update API key.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const handleMove = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta
    if (nextIdx < 0 || nextIdx >= sortedKeys.length) {
      return
    }
    const ids = sortedKeys.map((k) => k.keyId)
    const [moved] = ids.splice(index, 1)
    if (!moved) {
      return
    }
    ids.splice(nextIdx, 0, moved)
    void runAction(async () => {
      const res = await reorderModelFabricKeys(provider.id, ids, target)
      onUpdated(res.provider)
    })
  }

  const handleToggle = (key: ModelFabricKeyMeta, enabled: boolean) => {
    void runAction(async () => {
      const res = await updateModelFabricKey(
        { providerId: provider.id, keyId: key.keyId, enabled },
        target
      )
      onUpdated(res.provider)
    })
  }

  const handleRotateSecret = (keyId: string) => {
    const err = validateRawApiKey(editSecret)
    if (err) {
      toast.error(localizeKeyValidationError(t, err))
      return
    }
    void runAction(async () => {
      const res = await updateModelFabricKey(
        { providerId: provider.id, keyId, secret: editSecret.trim() },
        target
      )
      setEditingKeyId(null)
      setEditSecret('')
      onUpdated(res.provider)
      toast.success(t('pelago.modelFabric.keys.rotated', 'API key rotated.'))
    })
  }

  const handleRemove = (keyId: string) => {
    void runAction(async () => {
      const res = await removeModelFabricKey(provider.id, keyId, target)
      if (editingKeyId === keyId) {
        setEditingKeyId(null)
        setEditSecret('')
      }
      onUpdated(res.provider)
      toast.success(t('pelago.modelFabric.keys.removed', 'API key removed.'))
    })
  }

  const handleStrategyChange = (keyStrategy: ModelFabricKeyStrategy) => {
    void runAction(async () => {
      const res = await upsertModelFabricProvider(
        {
          id: provider.id,
          label: provider.label,
          presetId: provider.presetId,
          protocol: provider.protocol,
          baseUrl: provider.baseUrl,
          authHeaderMode: provider.authHeaderMode,
          enabled: provider.enabled,
          keyStrategy
        },
        target
      )
      onUpdated(res.provider)
    })
  }

  const activeStrategy: ModelFabricKeyStrategy = provider.keyStrategy ?? 'order'

  return (
    <section className="space-y-2.5 rounded-xl border border-border bg-card/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <KeyRound className="size-3.5 text-muted-foreground" aria-hidden />
          <span>{t('pelago.modelFabric.keys.titleV2', 'API Keys & Routing')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <PelagoModelFabricKeyStrategySelect
            value={activeStrategy}
            disabled={isLocked}
            onChange={handleStrategyChange}
          />
          <Badge variant="outline">
            <span className="text-3xs tabular-nums">
              {sortedKeys.filter((k) => k.enabled).length} / {sortedKeys.length}
            </span>
          </Badge>
        </div>
      </div>
      <p className="text-2xs text-muted-foreground">
        {provider.authHeaderMode === 'none'
          ? t(
              'pelago.modelFabric.keys.optionalHint',
              'Auth mode is set to None. Add a token only if your local endpoint requires one.'
            )
          : modelFabricKeyStrategyHint(t, activeStrategy)}
      </p>

      {sortedKeys.length === 0 ? (
        <div className="rounded-md border border-dashed border-border/80 px-3 py-2 text-2xs text-muted-foreground">
          {t('pelago.modelFabric.keys.empty', 'No API keys stored yet.')}
        </div>
      ) : (
        <div className="divide-y divide-border/70 rounded-md border border-border/80 bg-background/60">
          {sortedKeys.map((key, idx) => (
            <div key={key.keyId} className="space-y-2 px-2.5 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="w-5 shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                    #{idx + 1}
                  </span>
                  <span className="truncate text-xs font-medium text-foreground">{key.label}</span>
                  <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
                    {key.maskedTail}
                  </code>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  <Switch
                    size="compact"
                    checked={key.enabled}
                    disabled={isLocked}
                    aria-label={t('pelago.modelFabric.keys.toggleAria', 'Toggle key {{label}}', {
                      label: key.label
                    })}
                    onCheckedChange={(checked) => handleToggle(key, checked)}
                  />
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={isLocked || idx === 0}
                    aria-label={t('pelago.modelFabric.keys.moveUp', 'Move key up')}
                    onClick={() => handleMove(idx, -1)}
                  >
                    <ArrowUp className="size-3" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={isLocked || idx === sortedKeys.length - 1}
                    aria-label={t('pelago.modelFabric.keys.moveDown', 'Move key down')}
                    onClick={() => handleMove(idx, 1)}
                  >
                    <ArrowDown className="size-3" />
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-expanded={editingKeyId === key.keyId}
                    disabled={isLocked}
                    onClick={() => {
                      setConfirmRemoveId(null)
                      setEditingKeyId(editingKeyId === key.keyId ? null : key.keyId)
                      setEditSecret('')
                    }}
                  >
                    {t('pelago.modelFabric.keys.replaceBtn', 'Rotate')}
                  </Button>
                  {confirmRemoveId === key.keyId ? (
                    <>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={isLocked}
                        onClick={() => setConfirmRemoveId(null)}
                      >
                        {t('pelago.common.cancel', 'Cancel')}
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="destructive"
                        disabled={isLocked}
                        onClick={() => handleRemove(key.keyId)}
                      >
                        {t('pelago.modelFabric.keys.confirmDelete', 'Delete')}
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={isLocked}
                      aria-label={t('pelago.modelFabric.keys.removeAria', 'Remove key')}
                      onClick={() => setConfirmRemoveId(key.keyId)}
                    >
                      <Trash2 className="size-3 text-muted-foreground" />
                    </Button>
                  )}
                </div>
              </div>
              {editingKeyId === key.keyId ? (
                <div className="space-y-1 pl-7">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="min-w-0 flex-1">
                      <Input
                        type="password"
                        density="compact"
                        autoComplete="new-password"
                        spellCheck={false}
                        disabled={isLocked}
                        aria-invalid={Boolean(editErr) || undefined}
                        aria-label={t(
                          'pelago.modelFabric.keys.rotateInputAria',
                          'Replacement API key for {{label}}',
                          { label: key.label }
                        )}
                        value={editSecret}
                        placeholder={t(
                          'pelago.modelFabric.keys.newSecretPlaceholder',
                          'Paste replacement API key'
                        )}
                        onChange={(e) => setEditSecret(e.target.value)}
                      />
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      disabled={isLocked || !editSecret.trim() || Boolean(rawEditErr)}
                      onClick={() => handleRotateSecret(key.keyId)}
                    >
                      {t('pelago.common.save', 'Save')}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={isLocked}
                      onClick={() => {
                        setEditingKeyId(null)
                        setEditSecret('')
                      }}
                    >
                      {t('pelago.common.cancel', 'Cancel')}
                    </Button>
                  </div>
                  {editErr ? (
                    <p role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
                      {editErr}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {canAddMore ? (
        <div
          ref={addFormRef}
          onChange={syncAddDraftDirty}
          onInput={syncAddDraftDirty}
          onPaste={() => queueMicrotask(syncAddDraftDirty)}
          onClick={() => queueMicrotask(syncAddDraftDirty)}
        >
          <PelagoModelFabricKeyAddForm
            provider={provider}
            target={target}
            locked={isLocked}
            runAction={runAction}
            onUpdated={onUpdated}
          />
        </div>
      ) : null}
    </section>
  )
}
