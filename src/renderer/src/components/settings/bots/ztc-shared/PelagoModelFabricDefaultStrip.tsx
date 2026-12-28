// Reusable global default Model Fabric indicator strip, stale cleanup & star pin button.
import { useRef, useState } from 'react'
import { AlertTriangle, Loader2, Star, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import {
  modelFabricSelectionsEqual,
  type ModelFabricSelectionRef
} from '../../../../../../shared/model-fabric/model-fabric-identifiers'
import { isModelFabricSelectionRunnable } from '../../../../../../shared/model-fabric/model-fabric-readiness'
import {
  isRouteGroupSelection,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../../../../../shared/model-fabric/model-fabric-schemas'

function formatDefaultRefLabel(selection: ModelFabricSelectionRef): string {
  return isRouteGroupSelection(selection)
    ? `group/${selection.modelId}`
    : `${selection.providerId}/${selection.modelId}`
}

/** Clears `pelagoDefaultModelFabric` in local GlobalSettings when a deleted/disabled target matches. */
export function clearGlobalDefaultModelFabricIf(
  predicate: (current: ModelFabricSelectionRef) => boolean
): void {
  const current = useAppStore.getState().settings?.pelagoDefaultModelFabric ?? null
  if (current && predicate(current)) {
    void useAppStore
      .getState()
      .updateSettings({ pelagoDefaultModelFabric: null })
      .catch((err: unknown) => {
        toast.error(
          err instanceof Error
            ? err.message
            : i18n.t(
                'pelago.modelFabric.default.updateFailed',
                'Could not update global default model.'
              )
        )
      })
  }
}

export function PelagoModelFabricDefaultStrip({
  providers,
  routeGroups,
  loading = false
}: {
  providers: readonly ModelFabricProvider[]
  routeGroups: readonly ModelFabricRouteGroup[]
  loading?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const globalDefault = useAppStore((s) => s.settings?.pelagoDefaultModelFabric ?? null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  if (!globalDefault) {
    return null
  }
  const stale = !loading && !isModelFabricSelectionRunnable(globalDefault, providers, routeGroups)
  const clearDefault = (): void => {
    if (busyRef.current) {
      return
    }
    busyRef.current = true
    setBusy(true)
    void runWithFinally(
      async () => {
        try {
          await useAppStore.getState().updateSettings({ pelagoDefaultModelFabric: null })
          toast.success(t('pelago.modelFabric.default.cleared', 'Global default model cleared.'))
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t(
                  'pelago.modelFabric.default.updateFailed',
                  'Could not update global default model.'
                )
          )
        }
      },
      () => {
        busyRef.current = false
        setBusy(false)
      }
    )
  }
  return (
    <div
      data-slot="pelago-model-fabric-default-strip"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-1.5 text-2xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {stale ? (
          <AlertTriangle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <Star className="size-3.5 shrink-0 fill-current text-primary" aria-hidden />
        )}
        <span className="text-muted-foreground">
          {t('pelago.modelFabric.default.label', 'Global default model:')}
        </span>
        <Badge variant="secondary" className="max-w-full">
          <span className="max-w-[min(36rem,100%)] truncate font-mono text-3xs">
            {formatDefaultRefLabel(globalDefault)}
          </span>
        </Badge>
        {stale ? (
          <Badge variant="outline">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.modelFabric.default.staleBadge', 'Not available · using another model')}
            </span>
          </Badge>
        ) : null}
      </div>
      <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={clearDefault}>
        {busy ? (
          <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
        ) : (
          <X className="size-3" aria-hidden />
        )}
        <span>{t('pelago.modelFabric.default.clearBtn', 'Clear')}</span>
      </Button>
    </div>
  )
}

export function PelagoDefaultModelPinButton({
  selection,
  displayLabel,
  disabled,
  compact = false
}: {
  selection: ModelFabricSelectionRef
  displayLabel: string
  disabled?: boolean
  compact?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const globalDefault = useAppStore((s) => s.settings?.pelagoDefaultModelFabric ?? null)
  const isDefault = modelFabricSelectionsEqual(globalDefault, selection)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  const handleToggle = (): void => {
    if (disabled || busyRef.current) {
      return
    }
    const next = isDefault ? null : selection
    busyRef.current = true
    setBusy(true)
    void runWithFinally(
      async () => {
        try {
          await useAppStore.getState().updateSettings({ pelagoDefaultModelFabric: next })
          toast.success(
            next
              ? t('pelago.modelFabric.default.setToast', 'Set "{{label}}" as global default model.', {
                  label: displayLabel
                })
              : t('pelago.modelFabric.default.cleared', 'Global default model cleared.')
          )
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t(
                  'pelago.modelFabric.default.updateFailed',
                  'Could not update global default model.'
                )
          )
        }
      },
      () => {
        busyRef.current = false
        setBusy(false)
      }
    )
  }

  return (
    <Button
      type="button"
      size={compact ? 'icon-xs' : 'xs'}
      variant={isDefault ? 'secondary' : 'ghost'}
      disabled={disabled || busy}
      aria-pressed={isDefault}
      title={
        isDefault
          ? t('pelago.modelFabric.default.unsetTitle', 'Clear global default')
          : t('pelago.modelFabric.default.setTitle', 'Set as global default model')
      }
      aria-label={
        isDefault
          ? t('pelago.modelFabric.default.unsetTitle', 'Clear global default')
          : t('pelago.modelFabric.default.setTitle', 'Set as global default model')
      }
      onClick={handleToggle}
    >
      {busy ? (
        <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <Star
          className={cn('size-3', isDefault ? 'fill-current text-primary' : 'text-muted-foreground')}
          aria-hidden
        />
      )}
      {!compact ? (
        <span>
          {isDefault
            ? t('pelago.modelFabric.default.badge', 'Default')
            : t('pelago.modelFabric.default.setBtn', 'Set default')}
        </span>
      ) : null}
    </Button>
  )
}
