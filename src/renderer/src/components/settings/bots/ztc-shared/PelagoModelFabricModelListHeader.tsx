// Header badges, manual model add form, and filter bar for PelagoModelFabricModelList.
import type React from 'react'
import { Layers, Plus, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoModelFabricModelListHeader({
  modelCount,
  routeGroupCount,
  newModelId,
  search,
  isLocked,
  onNewModelIdChange,
  onAddModel,
  onSearchChange
}: {
  modelCount: number
  routeGroupCount: number
  newModelId: string
  search: string
  isLocked: boolean
  onNewModelIdChange: (value: string) => void
  onAddModel: (event: React.FormEvent) => void
  onSearchChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
          <Layers className="size-3.5 text-muted-foreground" aria-hidden />
          <span>{t('pelago.modelFabric.models.title', 'Models & Pricing')}</span>
          <Badge variant="outline">
            <span className="text-3xs tabular-nums">{modelCount}</span>
          </Badge>
          {routeGroupCount > 0 ? (
            <Badge variant="secondary">
              <span className="text-3xs tabular-nums">
                {t('pelago.modelFabric.models.routeGroupCount', '{{count}} model groups', {
                  count: routeGroupCount
                })}
              </span>
            </Badge>
          ) : null}
        </div>
      </div>

      <p className="text-3xs text-muted-foreground">
        {t(
          'pelago.modelFabric.models.nameHint',
          'A model name is the exact ID of a model from this service (such as deepseek-chat). "Update model list" usually fills this in for you.'
        )}
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <form onSubmit={onAddModel} className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <Input
              density="compact"
              spellCheck={false}
              disabled={isLocked}
              aria-label={t('pelago.modelFabric.models.addInputAria', 'New model ID')}
              value={newModelId}
              placeholder={t(
                'pelago.modelFabric.models.addPlaceholder',
                'Model name (e.g. deepseek-chat)'
              )}
              onChange={(e) => onNewModelIdChange(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="xs"
            variant="secondary"
            disabled={isLocked || !newModelId.trim()}
          >
            <Plus className="size-3.5" aria-hidden />
            <span>{t('pelago.modelFabric.models.addBtn', 'Add')}</span>
          </Button>
        </form>
        {modelCount > 6 ? (
          <div className="relative w-full sm:w-44">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-muted-foreground" />
            <Input
              density="compact"
              inset="leadingIcon"
              data-pelago-filter-input="true"
              aria-label={t('pelago.modelFabric.models.filterInputAria', 'Filter models')}
              value={search}
              placeholder={t('pelago.modelFabric.models.filterPlaceholder', 'Filter…')}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
        ) : null}
      </div>
    </>
  )
}
