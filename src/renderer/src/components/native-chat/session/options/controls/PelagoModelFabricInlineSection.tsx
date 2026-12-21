// Dedicated provider-first "Model Fabric / Custom Models" section for inline composer & launch pickers.
import React, { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Layers, Plus, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { isExternalAgentVisibleInPelago } from '../../../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { BotAgent } from '../../../../../../../shared/bot-types'
import {
  isManagedModelFabricAgent,
  pickDefaultHarnessForProtocol
} from '../../../../../../../shared/model-fabric/model-fabric-harness-capabilities'
import type {
  ModelFabricProtocol,
  ModelFabricSelectionRef
} from '../../../../../../../shared/model-fabric/model-fabric-identifiers'
import { isRouteGroupSelection } from '../../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  isModelFabricProviderRunnable,
  isModelFabricRouteGroupRunnable
} from '../../../../../../../shared/model-fabric/model-fabric-readiness'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  PelagoBotSwitchScopeToggle,
  type PelagoHarnessSwitchScope
} from './PelagoBotHarnessSwitchExtras'
import { PelagoModelFabricModelRows } from './PelagoModelFabricModelRows'

const LOCAL_MANAGED_HARNESSES: readonly BotAgent[] = [
  'pelago-direct',
  'claude',
  'codex',
  'antigravity'
]
const REMOTE_MANAGED_HARNESSES: readonly BotAgent[] = ['claude', 'codex', 'antigravity']

export function formatModelFabricPillLabel(selection: ModelFabricSelectionRef): string {
  return isRouteGroupSelection(selection)
    ? `group/${selection.modelId}`
    : `${selection.providerId}/${selection.modelId}`
}

export function resolveComposerModelLabel(
  liveModelLabel: string,
  shownAgentLabel: string | null,
  pendingSwitch: { model?: string; modelFabric?: ModelFabricSelectionRef | null } | null,
  effectiveModelFabric: ModelFabricSelectionRef | null | undefined
): string {
  if (pendingSwitch) {
    return pendingSwitch.modelFabric
      ? formatModelFabricPillLabel(pendingSwitch.modelFabric)
      : (pendingSwitch.model ?? shownAgentLabel ?? liveModelLabel)
  }
  return effectiveModelFabric ? formatModelFabricPillLabel(effectiveModelFabric) : liveModelLabel
}

function toSharedTarget(
  target: RuntimeClientTarget | undefined
): ZtcSharedRuntimeTarget | undefined {
  if (!target || target.kind === 'local') {
    return { kind: 'local' }
  }
  return { kind: 'environment', environmentId: target.environmentId }
}

export function PelagoModelFabricInlineSection({
  target,
  supportsModelFabric = true,
  activeAgent,
  activeSelection = null,
  installedAgents,
  disabled,
  canSetBotDefault,
  defaultExpanded,
  onSelect,
  onClear,
  onInheritBotDefault,
  onClose
}: {
  target?: RuntimeClientTarget
  supportsModelFabric?: boolean
  activeAgent?: string | null
  activeSelection?: ModelFabricSelectionRef | null
  installedAgents?: readonly BotAgent[]
  disabled?: boolean
  canSetBotDefault?: boolean
  defaultExpanded?: boolean
  onSelect: (
    agent: BotAgent,
    selection: ModelFabricSelectionRef,
    scope: PelagoHarnessSwitchScope
  ) => void
  onClear?: (scope: PelagoHarnessSwitchScope) => void
  onInheritBotDefault?: () => void
  onClose?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const sharedTarget = useMemo(() => toSharedTarget(target), [target])
  const { providers, routeGroups, loading, unsupported } = useModelFabricProviders({
    target: sharedTarget,
    enabled: supportsModelFabric
  })
  const [expanded, setExpanded] = useState(Boolean(defaultExpanded || activeSelection))
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<PelagoHarnessSwitchScope>('session')
  const [pickedHarness, setPickedHarness] = useState<BotAgent | null>(() =>
    activeAgent && isManagedModelFabricAgent(activeAgent) ? activeAgent : null
  )
  const [seenAgent, setSeenAgent] = useState(activeAgent)
  if (activeAgent !== seenAgent) {
    setSeenAgent(activeAgent)
    setPickedHarness(activeAgent && isManagedModelFabricAgent(activeAgent) ? activeAgent : null)
  }
  const hasSelection = activeSelection !== null
  const [seenHasSelection, setSeenHasSelection] = useState(hasSelection)
  if (hasSelection !== seenHasSelection) {
    setSeenHasSelection(hasSelection)
    if (hasSelection) {
      setExpanded(true)
    }
  }

  const enabledProviders = useMemo(
    () => providers.filter(isModelFabricProviderRunnable),
    [providers]
  )
  const enabledGroups = useMemo(() => {
    const byId = new Map(providers.map((p) => [p.id, p]))
    return routeGroups.filter((g) => isModelFabricRouteGroupRunnable(g, byId))
  }, [providers, routeGroups])
  const totalItems = useMemo(
    () =>
      enabledGroups.length +
      enabledProviders.reduce(
        (sum, p) =>
          sum + p.models.filter((m) => m.id.trim().length > 0 && m.enabled !== false).length,
        0
      ),
    [enabledGroups, enabledProviders]
  )

  if (!supportsModelFabric || unsupported) {
    return null
  }
  if (!loading && enabledProviders.length === 0 && enabledGroups.length === 0 && !activeSelection) {
    return (
      <div
        data-slot="pelago-model-fabric-inline-section"
        className="border-t border-border bg-muted/15 px-2.5 py-1.5"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => {
            onClose?.()
            const store = useAppStore.getState()
            store.openSettingsTarget({ pane: 'models', repoId: null })
            store.openSettingsPage()
          }}
          className="flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left text-2xs font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Layers className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="truncate">
              {t('pelago.modelFabric.inline.emptyCta', 'Add API Key / Route Group…')}
            </span>
          </span>
          <Plus className="size-3 shrink-0" aria-hidden />
        </button>
      </div>
    )
  }
  if (loading && enabledProviders.length === 0 && enabledGroups.length === 0 && !activeSelection) {
    return null
  }

  const normalizedQuery = query.trim().toLowerCase()
  const filteredGroups = normalizedQuery
    ? enabledGroups.filter(
        (g) =>
          g.label.toLowerCase().includes(normalizedQuery) ||
          g.id.toLowerCase().includes(normalizedQuery)
      )
    : enabledGroups
  const filteredProviders = enabledProviders
    .map((p) => {
      const enabledModels = p.models.filter((m) => m.id.trim().length > 0 && m.enabled !== false)
      return {
        provider: p,
        models: normalizedQuery
          ? enabledModels.filter(
              (m) =>
                m.id.toLowerCase().includes(normalizedQuery) ||
                (m.displayName?.toLowerCase().includes(normalizedQuery) ?? false) ||
                p.label.toLowerCase().includes(normalizedQuery)
            )
          : enabledModels
      }
    })
    .filter((entry) => entry.models.length > 0)

  const isLocalHost = !target || target.kind === 'local'
  const baseHarnesses = isLocalHost ? LOCAL_MANAGED_HARNESSES : REMOTE_MANAGED_HARNESSES
  const managedHarnesses = isLocalHost
    ? baseHarnesses.filter((harness) => isExternalAgentVisibleInPelago(harness, settings))
    : [...baseHarnesses]
  let allowedSet: Set<BotAgent> | undefined
  if (installedAgents) {
    const next = new Set<BotAgent>(
      installedAgents.filter(
        (harness) => !isLocalHost || isExternalAgentVisibleInPelago(harness, settings)
      )
    )
    if (isLocalHost && (enabledProviders.length > 0 || enabledGroups.length > 0)) {
      next.add('pelago-direct')
    }
    allowedSet = next
  } else if (isLocalHost && managedHarnesses.length > 0) {
    allowedSet = new Set<BotAgent>(managedHarnesses)
  }
  const effectivePicked =
    pickedHarness &&
    managedHarnesses.includes(pickedHarness) &&
    (!allowedSet || allowedSet.has(pickedHarness))
      ? pickedHarness
      : null
  const resolveHarness = (proto: ModelFabricProtocol): BotAgent => {
    if (effectivePicked) {
      return effectivePicked
    }
    if (isLocalHost && managedHarnesses.includes('pelago-direct') && managedHarnesses.length <= 1) {
      return 'pelago-direct'
    }
    const constrained =
      allowedSet && allowedSet.size > 0
        ? new Set<BotAgent>(managedHarnesses.filter((h) => allowedSet.has(h)))
        : new Set<BotAgent>(managedHarnesses)
    return (
      (constrained.size > 0 ? pickDefaultHarnessForProtocol(proto, constrained) : undefined) ??
      (isLocalHost && managedHarnesses.includes('pelago-direct')
        ? 'pelago-direct'
        : (managedHarnesses[0] ?? 'claude'))
    )
  }

  return (
    <div
      data-slot="pelago-model-fabric-inline-section"
      className="border-t border-border bg-muted/15"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') {
          e.stopPropagation()
        }
      }}
    >
      <button
        type="button"
        data-slot="pelago-model-fabric-inline-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-2xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="size-3 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="size-3 shrink-0" aria-hidden />
          )}
          <Layers className="size-3 shrink-0" aria-hidden />
          <span className="truncate">
            {t('pelago.modelFabric.inline.title', 'Model Routing Center / Custom Models')}
          </span>
        </span>
        {activeSelection ? (
          <Badge variant="secondary">
            <span className="max-w-36 truncate font-mono text-3xs">
              {formatModelFabricPillLabel(activeSelection)}
            </span>
          </Badge>
        ) : (
          <span className="shrink-0 text-3xs tabular-nums">{totalItems}</span>
        )}
      </button>

      {expanded ? (
        <div className="space-y-2 border-t border-border/60 px-2.5 py-2">
          {activeSelection && onClear ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/70 px-2 py-1 text-3xs">
              <span className="min-w-0 truncate font-mono text-foreground">
                {formatModelFabricPillLabel(activeSelection)}
              </span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled}
                onClick={() => onClear(scope)}
              >
                <RotateCcw className="size-3" aria-hidden />
                <span>{t('pelago.modelFabric.inline.clearBtn', 'Back to native')}</span>
              </Button>
            </div>
          ) : null}

          {!activeSelection && onInheritBotDefault ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/70 px-2 py-1 text-3xs">
              <span className="truncate text-muted-foreground">
                {t('pelago.modelFabric.inline.optedOutHint', 'Using native CLI for this chat')}
              </span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled}
                onClick={onInheritBotDefault}
              >
                <RotateCcw className="size-3" aria-hidden />
                <span>{t('pelago.modelFabric.inline.inheritDefaultBtn', 'Use bot default')}</span>
              </Button>
            </div>
          ) : null}

          {managedHarnesses.length > 1 || canSetBotDefault ? (
            <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1.5">
              {managedHarnesses.length > 1 ? (
                <div
                  role="group"
                  aria-label={t('pelago.modelFabric.inline.harnessGroupAria', 'Execution harness')}
                  className="flex items-center gap-1"
                >
                  <span className="text-3xs text-muted-foreground">
                    {t('pelago.modelFabric.inline.harnessLabel', 'Harness:')}
                  </span>
                  {managedHarnesses.map((harness) => {
                    const selected = effectivePicked === harness
                    return (
                      <button
                        key={harness}
                        type="button"
                        disabled={disabled}
                        aria-pressed={selected}
                        onClick={() =>
                          setPickedHarness((prev) => (prev === harness ? null : harness))
                        }
                        className={cn(
                          'rounded border px-1.5 py-0.5 text-3xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          selected
                            ? 'border-border bg-background font-medium text-foreground shadow-xs'
                            : 'border-transparent text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {getAgentLabel(harness)}
                      </button>
                    )
                  })}
                </div>
              ) : null}
              {canSetBotDefault ? (
                <PelagoBotSwitchScopeToggle scope={scope} disabled={disabled} onChange={setScope} />
              ) : null}
            </div>
          ) : null}

          {totalItems > 6 ? (
            <Input
              density="compact"
              value={query}
              disabled={disabled}
              aria-label={t('pelago.modelFabric.inline.searchAria', 'Search custom models')}
              placeholder={t(
                'pelago.modelFabric.inline.searchPlaceholder',
                'Filter custom models…'
              )}
              onChange={(e) => setQuery(e.target.value)}
            />
          ) : null}

          <PelagoModelFabricModelRows
            allProviders={providers}
            filteredGroups={filteredGroups}
            filteredProviders={filteredProviders}
            activeSelection={activeSelection}
            globalDefault={isLocalHost ? (settings?.pelagoDefaultModelFabric ?? null) : null}
            disabled={disabled}
            loading={loading}
            totalItems={totalItems}
            maxHeightClassName="max-h-36 sm:max-h-44"
            onPick={(proto, sel) => onSelect(resolveHarness(proto), sel, scope)}
          />
        </div>
      ) : null}
    </div>
  )
}
