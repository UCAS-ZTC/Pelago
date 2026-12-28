// One-click Add Provider dialog featuring Local Magpie auto-detect, pinned footer & unsaved-edit guard.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type {
  ModelFabricPresetId,
  ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { PelagoModelFabricAddFormBody } from './PelagoModelFabricAddFormBody'
import type { ModelFabricCheck } from './pelago-model-fabric-check'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoModelFabricAddDialog({
  open,
  initialPresetId = 'magpie-local',
  autoProbeMagpie = false,
  existingIds,
  target,
  onOpenChange,
  onPartialSave,
  onCreated
}: {
  open: boolean
  initialPresetId?: ModelFabricPresetId
  autoProbeMagpie?: boolean
  existingIds: ReadonlySet<string>
  target?: ZtcSharedRuntimeTarget
  onOpenChange: (open: boolean) => void
  onPartialSave: (provider: ModelFabricProvider) => void
  onCreated: (provider: ModelFabricProvider, check: ModelFabricCheck) => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const [saving, setSaving] = useState(false)
  const dirtyRef = useRef(false)
  const confirmingRef = useRef(false)
  const isSaving = open && saving

  const handleDirtyChange = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty
  }, [])

  useEffect(() => {
    if (!open) {
      dirtyRef.current = false
    }
  }, [open])

  const requestClose = useCallback(async () => {
    if (isSaving || confirmingRef.current) {
      return
    }
    if (!dirtyRef.current) {
      setSaving(false)
      onOpenChange(false)
      return
    }
    confirmingRef.current = true
    await runWithFinally(
      async () => {
        const ok = await confirmDiscard({
          title: t('pelago.modelFabric.add.discardTitle', 'Discard new provider draft?'),
          description: t(
            'pelago.modelFabric.add.discardDesc',
            'Your unsaved endpoint settings and API keys will be cleared.'
          )
        })
        if (ok) {
          setSaving(false)
          dirtyRef.current = false
          onOpenChange(false)
        }
      },
      () => {
        confirmingRef.current = false
      }
    )
  }, [confirmDiscard, isSaving, onOpenChange, t])

  const guardCloseEvent = (event: { preventDefault: () => void }) => {
    if (isSaving || dirtyRef.current) {
      event.preventDefault()
      void requestClose()
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : void requestClose())}
    >
      <DialogContent
        surface="panel"
        busy={isSaving}
        onEscapeKeyDown={guardCloseEvent}
        onPointerDownOutside={guardCloseEvent}
        className="flex max-h-[calc(100dvh-2rem)] max-w-lg flex-col overflow-hidden"
      >
        <div className="shrink-0 border-b border-border px-6 pt-5 pb-3">
          <DialogHeader>
            <DialogTitle>{t('pelago.modelFabric.add.title', 'Connect a model')}</DialogTitle>
            <DialogDescription>
              {t(
                'pelago.modelFabric.add.desc',
                'Choose the AI service you use and paste its API key. The key is stored encrypted.'
              )}
            </DialogDescription>
          </DialogHeader>
        </div>
        {open ? (
          <PelagoModelFabricAddFormBody
            key={`${initialPresetId}:${String(autoProbeMagpie)}`}
            initialPresetId={initialPresetId}
            autoProbeMagpie={autoProbeMagpie}
            existingIds={existingIds}
            target={target}
            onSavingChange={setSaving}
            onDirtyChange={handleDirtyChange}
            onCancel={() => void requestClose()}
            onPartialSave={onPartialSave}
            onCreated={(provider, check) => {
              setSaving(false)
              dirtyRef.current = false
              onCreated(provider, check)
              onOpenChange(false)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
