// Reusable global default Model Fabric indicator strip, stale cleanup & star pin button.
import { AlertTriangle, Star, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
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
      .catch(() => undefined)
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
  if (!globalDefault) {
    return null
  }
  const stale = !loading && !isModelFabricSelectionRunnable(globalDefault, providers, routeGroups)
  const clearDefault = (): void => {
    void useAppStore
      .getState()
      .updateSettings({ pelagoDefaultModelFabric: null })
      .then(() =>
        toast.success(t('pelago.modelFabric.default.cleared', 'Global default model cleared.'))
      )
      .catch(() => undefined)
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
        <Badge variant="secondary">
          <span className="max-w-64 truncate font-mono text-3xs">
            {formatDefaultRefLabel(globalDefault)}
          </span>
        </Badge>
        {stale ? (
          <Badge variant="outline">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.modelFabric.default.staleBadge', 'Unavailable · auto-fallback active')}
            </span>
          </Badge>
        ) : null}
      </div>
      <Button type="button" size="xs" variant="ghost" onClick={clearDefault}>
        <X className="size-3" aria-hidden />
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

  const handleToggle = (): void => {
    const next = isDefault ? null : selection
    void useAppStore
      .getState()
      .updateSettings({ pelagoDefaultModelFabric: next })
      .then(() => {
        toast.success(
          next
            ? t('pelago.modelFabric.default.setToast', 'Set "{{label}}" as global default model.', {
                label: displayLabel
              })
            : t('pelago.modelFabric.default.cleared', 'Global default model cleared.')
        )
      })
      .catch(() => undefined)
  }

  return (
    <Button
      type="button"
      size={compact ? 'icon-xs' : 'xs'}
      variant={isDefault ? 'secondary' : 'ghost'}
      disabled={disabled}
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
      <Star
        className={cn('size-3', isDefault ? 'fill-current text-primary' : 'text-muted-foreground')}
        aria-hidden
      />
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
