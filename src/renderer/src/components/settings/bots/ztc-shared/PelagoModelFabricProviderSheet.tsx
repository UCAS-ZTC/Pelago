// Right-side slide-over detail drawer for configuring a single Model Fabric provider, keys & models.
import React, { useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ModelFabricProvider } from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { deleteModelFabricProvider } from './pelago-model-fabric-client'
import { clearGlobalDefaultModelFabricIf } from './PelagoModelFabricDefaultStrip'
import { PelagoModelFabricEndpointForm } from './PelagoModelFabricEndpointForm'
import { PelagoModelFabricKeyList } from './PelagoModelFabricKeyList'
import { PelagoModelFabricModelList } from './PelagoModelFabricModelList'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

function ProviderSheetBody({
  provider,
  scopeKey,
  inUseCount,
  target,
  offline,
  onUpdated,
  onDeleted,
  onClose
}: {
  provider: ModelFabricProvider
  scopeKey: string
  inUseCount: number
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onUpdated: (next: ModelFabricProvider) => void
  onDeleted: (providerId: string) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const busy = deleting || Boolean(offline)

  const handleDelete = () => {
    setDeleting(true)
    void runWithFinally(
      async () => {
        try {
          await deleteModelFabricProvider(provider.id, target)
          if (!target || target.kind === 'local') {
            clearGlobalDefaultModelFabricIf((cur) => cur.providerId === provider.id)
          }
          onDeleted(provider.id)
          onClose()
          toast.success(t('pelago.modelFabric.sheet.deleted', 'Provider removed.'))
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.modelFabric.sheet.deleteFailed', 'Could not delete provider.')
          )
        }
      },
      () => setDeleting(false)
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle>
              <span className="block max-w-64 truncate">{provider.label}</span>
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
          aria-label={t('pelago.common.close', 'Close')}
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </div>

      <div className="scrollbar-sleek min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <PelagoModelFabricEndpointForm
          key={`${scopeKey}:ep`}
          provider={provider}
          target={target}
          offline={offline}
          onUpdated={onUpdated}
        />

        <PelagoModelFabricKeyList
          key={`${scopeKey}:keys`}
          provider={provider}
          target={target}
          disabled={offline}
          onUpdated={onUpdated}
        />

        <PelagoModelFabricModelList
          key={`${scopeKey}:models`}
          provider={provider}
          target={target}
          disabled={offline}
          onUpdated={onUpdated}
        />

        <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5">
          <div className="min-w-0 flex-1 text-2xs">
            <div className="font-medium text-foreground">
              {t('pelago.modelFabric.sheet.deleteTitle', 'Remove provider')}
            </div>
            <p className="text-3xs text-muted-foreground">
              {inUseCount > 0
                ? t(
                    'pelago.modelFabric.sheet.deleteInUseWarn',
                    'Currently assigned to {{count}} employee(s). Active gateway tokens will be revoked.',
                    { count: inUseCount }
                  )
                : t(
                    'pelago.modelFabric.sheet.deleteHint',
                    'Permanently removes this endpoint and its encrypted API keys.'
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
  targetKey,
  inUseCount,
  target,
  offline,
  onOpenChange,
  onUpdated,
  onDeleted
}: {
  provider: ModelFabricProvider | null
  targetKey: string
  inUseCount: number
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onOpenChange: (open: boolean) => void
  onUpdated: (next: ModelFabricProvider) => void
  onDeleted: (providerId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const scopeKey = provider ? `${targetKey}:${provider.id}` : ''
  return (
    <Sheet open={provider !== null} onOpenChange={onOpenChange}>
      <SheetContent side="right" showCloseButton={false} className="sm:max-w-[540px]">
        {provider ? (
          <ProviderSheetBody
            key={scopeKey}
            provider={provider}
            scopeKey={scopeKey}
            inUseCount={inUseCount}
            target={target}
            offline={offline}
            onUpdated={onUpdated}
            onDeleted={onDeleted}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <>
            <SheetTitle className="sr-only">
              {t('pelago.modelFabric.configureBtn', 'Configure')}
            </SheetTitle>
            <SheetDescription className="sr-only">
              {t('pelago.modelFabric.sheet.endpointTitle', 'Endpoint & Failover')}
            </SheetDescription>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
