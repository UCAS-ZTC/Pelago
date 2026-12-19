// Compact cross-provider Route Groups sub-block mounted inside PelagoModelFabricSection.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { GitFork, Plus, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { isModelFabricRouteGroupRunnable } from '../../../../../../shared/model-fabric/model-fabric-readiness'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  clearGlobalDefaultModelFabricIf,
  PelagoDefaultModelPinButton
} from './PelagoModelFabricDefaultStrip'
import { upsertModelFabricRouteGroup } from './pelago-model-fabric-client'
import { modelFabricRouteStrategyLabel } from './pelago-model-fabric-labels'
import { PelagoModelFabricRouteGroupSheet } from './PelagoModelFabricRouteGroupSheet'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoModelFabricRouteGroupsBlock({
  providers,
  routeGroups,
  targetKey,
  target,
  offline,
  onChanged
}: {
  providers: readonly ModelFabricProvider[]
  routeGroups: readonly ModelFabricRouteGroup[]
  targetKey: string
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onChanged: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [sheetState, setSheetState] = useState<{ open: boolean; groupId: string | null }>({
    open: false,
    groupId: null
  })
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<string>>(() => new Set())
  const mountedRef = useRef(true)
  const targetKeyRef = useRef(targetKey)
  useEffect(() => {
    mountedRef.current = true
    targetKeyRef.current = targetKey
    return () => {
      mountedRef.current = false
    }
  }, [targetKey])
  const providersById = useMemo(() => new Map(providers.map((p) => [p.id, p])), [providers])
  const existingIds = useMemo(() => new Set(routeGroups.map((g) => g.id)), [routeGroups])
  const activeGroup = useMemo(
    () =>
      sheetState.groupId ? (routeGroups.find((g) => g.id === sheetState.groupId) ?? null) : null,
    [routeGroups, sheetState.groupId]
  )

  if (providers.length === 0 && routeGroups.length === 0) {
    return null
  }

  const setGroupToggling = (id: string, active: boolean) => {
    setTogglingIds((prev) => {
      const next = new Set(prev)
      if (active) {
        next.add(id)
      } else {
        next.delete(id)
      }
      return next
    })
  }

  const handleToggle = (group: ModelFabricRouteGroup, enabled: boolean) => {
    const opTarget = targetKey
    setGroupToggling(group.id, true)
    void runWithFinally(
      async () => {
        try {
          await upsertModelFabricRouteGroup(
            {
              id: group.id,
              label: group.label,
              strategy: group.strategy,
              cacheAffinity: group.cacheAffinity ?? null,
              enabled,
              targets: group.targets
            },
            target
          )
          if (!enabled && (!target || target.kind === 'local')) {
            clearGlobalDefaultModelFabricIf(
              (cur) => cur.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID && cur.modelId === group.id
            )
          }
          if (mountedRef.current && targetKeyRef.current === opTarget) {
            onChanged()
          }
        } catch (err: unknown) {
          if (mountedRef.current && targetKeyRef.current === opTarget) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.modelFabric.groups.saveFailed', 'Could not save route group.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current && targetKeyRef.current === opTarget) {
          setGroupToggling(group.id, false)
        }
      }
    )
  }

  return (
    <div
      data-slot="pelago-model-fabric-route-groups"
      className="space-y-2 border-t border-border pt-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <GitFork className="size-3.5 text-muted-foreground" aria-hidden />
            <span>{t('pelago.modelFabric.groups.title', 'Route Groups (Cross-Provider)')}</span>
          </div>
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.modelFabric.groups.desc',
              'Pool models across providers with automatic failover, rate-limit pacing, or Cheapest cost routing.'
            )}
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={Boolean(offline) || providers.length === 0}
          onClick={() => setSheetState({ open: true, groupId: null })}
        >
          <Plus className="size-3.5" aria-hidden />
          <span>{t('pelago.modelFabric.groups.addBtn', 'Add route group')}</span>
        </Button>
      </div>

      {routeGroups.length > 0 ? (
        <div className="divide-y divide-border/70 rounded-lg border border-border bg-background/50">
          {routeGroups.map((group) => (
            <div
              key={group.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-xs font-medium text-foreground">
                    {group.label}
                  </span>
                  <code
                    className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground"
                    title={group.id}
                  >
                    {group.id}
                  </code>
                  <Badge variant="secondary">
                    <span className="text-3xs">
                      {modelFabricRouteStrategyLabel(t, group.strategy)}
                    </span>
                  </Badge>
                </div>
                <div className="text-3xs text-muted-foreground tabular-nums">
                  {t('pelago.modelFabric.groups.targetCount', '{{count}} target(s)', {
                    count: group.targets.length
                  })}
                  {group.targets.length > 0
                    ? ` · ${group.targets
                        .slice(0, 3)
                        .map((item) => `${item.providerId}/${item.modelId}`)
                        .join(', ')}${group.targets.length > 3 ? '…' : ''}`
                    : ''}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {(!target || target.kind === 'local') &&
                isModelFabricRouteGroupRunnable(group, providersById) ? (
                  <PelagoDefaultModelPinButton
                    selection={{ providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: group.id }}
                    displayLabel={group.label}
                    disabled={Boolean(offline)}
                  />
                ) : null}
                <Switch
                  size="compact"
                  checked={group.enabled}
                  disabled={Boolean(offline) || togglingIds.has(group.id)}
                  aria-label={t('pelago.modelFabric.toggleAria', 'Enable {{label}}', {
                    label: group.label
                  })}
                  onCheckedChange={(checked) => handleToggle(group, checked)}
                />
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setSheetState({ open: true, groupId: group.id })}
                >
                  <Settings2 className="size-3.5" aria-hidden />
                  <span>{t('pelago.modelFabric.configureBtn', 'Configure')}</span>
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <PelagoModelFabricRouteGroupSheet
        open={sheetState.open}
        group={activeGroup}
        targetKey={targetKey}
        providers={providers}
        existingIds={existingIds}
        target={target}
        offline={offline}
        onOpenChange={(open) => setSheetState((prev) => ({ ...prev, open }))}
        onSaved={onChanged}
        onDeleted={onChanged}
      />
    </div>
  )
}
