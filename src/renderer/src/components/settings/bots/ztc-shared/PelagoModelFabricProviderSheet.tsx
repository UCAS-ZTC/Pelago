// Right-side slide-over detail drawer for configuring a single Model Fabric provider, keys & models.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ModelFabricProvider } from '../../../../../../shared/model-fabric/model-fabric-schemas'
import type { ModelFabricCheck } from './pelago-model-fabric-check'
import { deleteModelFabricProvider } from './pelago-model-fabric-client'
import { clearGlobalDefaultModelFabricIf } from './PelagoModelFabricDefaultStrip'
import { PelagoModelFabricEndpointForm } from './PelagoModelFabricEndpointForm'
import { PelagoModelFabricKeyList } from './PelagoModelFabricKeyList'
import { PelagoModelFabricModelList } from './PelagoModelFabricModelList'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

function isProviderBodyBusy(container: HTMLDivElement | null, deleting: boolean): boolean {
  if (deleting) {
    return true
  }
  return Boolean(container?.querySelector('button[disabled] svg.animate-spin'))
}

function ProviderSheetBody({
  provider,
  initialCheck,
  scopeKey,
  inUseCount,
  target,
  offline,
  bodyRef,
  deleting,
  onDeletingChange,
  onEndpointDirtyChange,
  onKeysDirtyChange,
  onModelsDirtyChange,
  onUpdated,
  onDeleted,
  onRequestClose,
  onForceClose
}: {
  provider: ModelFabricProvider
  initialCheck: ModelFabricCheck | null
  scopeKey: string
  inUseCount: number
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  bodyRef: React.RefObject<HTMLDivElement | null>
  deleting: boolean
  onDeletingChange: (next: boolean) => void
  onEndpointDirtyChange: (dirty: boolean) => void
  onKeysDirtyChange: (dirty: boolean) => void
  onModelsDirtyChange: (dirty: boolean) => void
  onUpdated: (next: ModelFabricProvider) => void
  onDeleted: (providerId: string) => void
  onRequestClose: () => void
  onForceClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const busy = deleting || Boolean(offline)

  const handleDelete = () => {
    onDeletingChange(true)
    void runWithFinally(
      async () => {
        try {
          await deleteModelFabricProvider(provider.id, target)
          if (!target || target.kind === 'local') {
            clearGlobalDefaultModelFabricIf((cur) => cur.providerId === provider.id)
          }
          onDeleted(provider.id)
          onForceClose()
          toast.success(t('pelago.modelFabric.sheet.deleted', 'The AI service was removed.'))
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.modelFabric.sheet.deleteFailed', 'Could not remove the AI service.')
          )
        }
      },
      () => onDeletingChange(false)
    )
  }

  return (
    <div ref={bodyRef} className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="min-w-0 max-w-full">
              <span className="block max-w-full truncate" title={provider.label}>
                {provider.label}
              </span>
            </SheetTitle>
            <Badge variant="outline">
              <span className="font-mono text-3xs">{provider.id}</span>
            </Badge>
          </div>
          <SheetDescription>
            <span className="block truncate font-mono text-2xs">{provider.baseUrl}</span>
          </SheetDescription>
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={deleting}
          aria-label={t('pelago.common.close', 'Close')}
          onClick={onRequestClose}
        >
          <X className="size-4" />
        </Button>
      </div>

      <div className="scrollbar-sleek min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <PelagoModelFabricEndpointForm
          key={`${scopeKey}:ep`}
          provider={provider}
          initialCheck={initialCheck}
          target={target}
          offline={offline}
          onDirtyChange={onEndpointDirtyChange}
          onUpdated={onUpdated}
        />

        <PelagoModelFabricKeyList
          key={`${scopeKey}:keys`}
          provider={provider}
          target={target}
          disabled={offline}
          onDirtyChange={onKeysDirtyChange}
          onUpdated={onUpdated}
        />

        <PelagoModelFabricModelList
          key={`${scopeKey}:models`}
          provider={provider}
          target={target}
          disabled={offline}
          onDirtyChange={onModelsDirtyChange}
          onUpdated={onUpdated}
        />

        <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5">
          <div className="min-w-0 flex-1 text-2xs">
            <div className="font-medium text-foreground">
              {t('pelago.modelFabric.sheet.deleteTitle', 'Remove this AI service')}
            </div>
            <p className="text-3xs text-muted-foreground">
              {inUseCount > 0
                ? t(
                    'pelago.modelFabric.sheet.deleteInUseWarn',
                    '{{count}} employee(s) use it now. After you remove it, choose another model for them.',
                    { count: inUseCount }
                  )
                : t(
                    'pelago.modelFabric.sheet.deleteHint',
                    'Deletes its address and saved keys. This cannot be undone.'
                  )}
            </p>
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
                {t('pelago.modelFabric.sheet.confirmDeleteBtn', 'Confirm delete')}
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
              <span>{t('pelago.modelFabric.sheet.deleteBtn', 'Delete')}</span>
            </Button>
          )}
        </section>
      </div>
    </div>
  )
}

export function PelagoModelFabricProviderSheet({
  provider,
  initialCheck = null,
  targetKey,
  inUseCount,
  target,
  offline,
  onOpenChange,
  onUpdated,
  onDeleted
}: {
  provider: ModelFabricProvider | null
  /** What the check found that opened this sheet; null when the reader opened it. */
  initialCheck?: ModelFabricCheck | null
  targetKey: string
  inUseCount: number
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onOpenChange: (open: boolean) => void
  onUpdated: (next: ModelFabricProvider) => void
  onDeleted: (providerId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const dirtySectionsRef = useRef({ endpoint: false, keys: false, models: false })
  const confirmingRef = useRef(false)
  const [deleting, setDeleting] = useState(false)
  const scopeKey = provider ? `${targetKey}:${provider.id}` : ''

  const clearDirty = useCallback(() => {
    dirtySectionsRef.current = { endpoint: false, keys: false, models: false }
  }, [])
  const setEndpointDirty = useCallback((dirty: boolean) => {
    dirtySectionsRef.current.endpoint = dirty
  }, [])
  const setKeysDirty = useCallback((dirty: boolean) => {
    dirtySectionsRef.current.keys = dirty
  }, [])
  const setModelsDirty = useCallback((dirty: boolean) => {
    dirtySectionsRef.current.models = dirty
  }, [])

  useEffect(() => {
    if (!provider) {
      clearDirty()
    }
  }, [clearDirty, provider])

  const checkBusy = useCallback(
    () => isProviderBodyBusy(bodyRef.current, deleting),
    [deleting]
  )

  const checkDirty = useCallback(() => {
    if (!provider) {
      return false
    }
    const { endpoint, keys, models } = dirtySectionsRef.current
    return endpoint || keys || models
  }, [provider])

  const requestClose = useCallback(async () => {
    if (checkBusy() || confirmingRef.current) {
      return
    }
    if (!checkDirty()) {
      clearDirty()
      onOpenChange(false)
      return
    }
    confirmingRef.current = true
    await runWithFinally(
      async () => {
        const ok = await confirmDiscard({
          title: t('pelago.modelFabric.sheet.discardTitle', 'Leave without saving?'),
          description: t(
            'pelago.modelFabric.sheet.discardDesc',
            'Your changes to the connection, keys or models are not saved yet.'
          )
        })
        if (ok) {
          clearDirty()
          onOpenChange(false)
        }
      },
      () => {
        confirmingRef.current = false
      }
    )
  }, [checkBusy, checkDirty, clearDirty, confirmDiscard, onOpenChange, t])

  const guardCloseEvent = (event: { preventDefault: () => void }) => {
    if (checkBusy() || checkDirty()) {
      event.preventDefault()
      void requestClose()
    }
  }

  return (
    <Sheet
      open={provider !== null}
      onOpenChange={(next) => {
        if (next) {
          onOpenChange(true)
        } else {
          void requestClose()
        }
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        onEscapeKeyDown={guardCloseEvent}
        onPointerDownOutside={guardCloseEvent}
        className="sm:max-w-[min(640px,92vw)]"
      >
        {provider ? (
          <ProviderSheetBody
            key={scopeKey}
            provider={provider}
            initialCheck={initialCheck}
            scopeKey={scopeKey}
            inUseCount={inUseCount}
            target={target}
            offline={offline}
            bodyRef={bodyRef}
            deleting={deleting}
            onDeletingChange={setDeleting}
            onEndpointDirtyChange={setEndpointDirty}
            onKeysDirtyChange={setKeysDirty}
            onModelsDirtyChange={setModelsDirty}
            onUpdated={onUpdated}
            onDeleted={onDeleted}
            onRequestClose={() => void requestClose()}
            onForceClose={() => {
              clearDirty()
              onOpenChange(false)
            }}
          />
        ) : (
          <>
            <SheetTitle className="sr-only">
              {t('pelago.modelFabric.configureBtn', 'Configure')}
            </SheetTitle>
            <SheetDescription className="sr-only">
              {t('pelago.modelFabric.sheet.endpointTitle', 'Connection')}
            </SheetDescription>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
