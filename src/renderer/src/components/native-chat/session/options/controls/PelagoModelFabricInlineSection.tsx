// Dedicated provider-first "Model Fabric / Custom Models" section for inline composer & launch pickers.
import React, { useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronRight, GitFork, Layers, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import {
  modelFabricProtocolLabel,
  modelFabricRouteStrategyLabel
} from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { cn } from '@/lib/class-names'
import type { BotAgent } from '../../../../../../../shared/bot-types'
import {
  isManagedModelFabricAgent,
  pickDefaultHarnessForProtocol
} from '../../../../../../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  modelFabricSelectionsEqual,
  type ModelFabricProtocol,
  type ModelFabricSelectionRef
} from '../../../../../../../shared/model-fabric/model-fabric-identifiers'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  isRouteGroupSelection
} from '../../../../../../../shared/model-fabric/model-fabric-schemas'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  PelagoBotSwitchScopeToggle,
  type PelagoHarnessSwitchScope
} from './PelagoBotHarnessSwitchExtras'

const LOCAL_MANAGED_HARNESSES: readonly BotAgent[] = [
  'claude',
  'codex',
  'antigravity',
  'pelago-direct'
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
  onInheritBotDefault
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
}): React.JSX.Element | null {
  const t = useTranslate()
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

  const enabledProviders = useMemo(() => providers.filter((p) => p.enabled), [providers])
  const enabledGroups = useMemo(
    () => routeGroups.filter((g) => g.enabled && g.targets.length > 0),
    [routeGroups]
  )
  const totalItems = useMemo(
    () => enabledGroups.length + enabledProviders.reduce((sum, p) => sum + p.models.length, 0),
    [enabledGroups, enabledProviders]
  )

  if (!supportsModelFabric || unsupported) {
    return null
  }
  if (!loading && enabledProviders.length === 0 && enabledGroups.length === 0 && !activeSelection) {
    return null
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
    .map((p) => ({
      provider: p,
      models: normalizedQuery
        ? p.models.filter(
            (m) =>
              m.id.toLowerCase().includes(normalizedQuery) ||
              (m.displayName?.toLowerCase().includes(normalizedQuery) ?? false) ||
              p.label.toLowerCase().includes(normalizedQuery)
          )
        : p.models
    }))
    .filter((entry) => entry.models.length > 0)

  const isLocalHost = !target || target.kind === 'local'
  const managedHarnesses = isLocalHost ? LOCAL_MANAGED_HARNESSES : REMOTE_MANAGED_HARNESSES
  let installedSet: Set<BotAgent> | undefined
  if (installedAgents) {
    const next = new Set<BotAgent>(installedAgents)
    if (isLocalHost && (enabledProviders.length > 0 || enabledGroups.length > 0)) {
      next.add('pelago-direct')
    }
    if (next.size > 0) {
      installedSet = next
    }
  }
  const effectivePicked =
    pickedHarness && (!installedSet || installedSet.has(pickedHarness)) ? pickedHarness : null
  const resolveHarness = (proto: ModelFabricProtocol): BotAgent =>
    effectivePicked ??
    pickDefaultHarnessForProtocol(proto, installedSet) ??
    pickDefaultHarnessForProtocol(proto) ??
    'claude'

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
            {t('pelago.modelFabric.inline.title', 'Model Fabric / Custom Models')}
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

          <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1.5">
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
                    onClick={() => setPickedHarness((prev) => (prev === harness ? null : harness))}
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
            {canSetBotDefault ? (
              <PelagoBotSwitchScopeToggle scope={scope} disabled={disabled} onChange={setScope} />
            ) : null}
          </div>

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

          <div className="scrollbar-sleek max-h-36 space-y-1.5 overflow-y-auto pr-0.5 sm:max-h-44">
            {filteredGroups.length > 0 ? (
              <div className="space-y-0.5">
                <div className="flex items-center gap-1 px-1 text-3xs font-medium text-muted-foreground">
                  <GitFork className="size-3" aria-hidden />
                  <span>{t('pelago.modelFabric.groups.pickerHeading', 'Route Groups')}</span>
                </div>
                {filteredGroups.map((group) => {
                  const sel: ModelFabricSelectionRef = {
                    providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
                    modelId: group.id
                  }
                  const active = modelFabricSelectionsEqual(activeSelection, sel)
                  const firstProto =
                    group.targets
                      .map((item) => providers.find((p) => p.id === item.providerId && p.enabled))
                      .find((p) => p !== undefined)?.protocol ?? 'openai-chat'
                  return (
                    <button
                      key={group.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => onSelect(resolveHarness(firstProto), sel, scope)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active && 'bg-accent/70 font-medium'
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate">{group.label}</span>
                        <Badge variant="outline">
                          <span className="text-3xs">
                            {modelFabricRouteStrategyLabel(t, group.strategy)}
                          </span>
                        </Badge>
                      </span>
                      {active ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
                    </button>
                  )
                })}
              </div>
            ) : null}

            {filteredProviders.map(({ provider, models }) => (
              <div key={provider.id} className="space-y-0.5">
                <div className="flex items-center justify-between gap-2 px-1 text-3xs font-medium text-muted-foreground">
                  <span className="truncate">{provider.label}</span>
                  <span className="shrink-0 font-normal">
                    {modelFabricProtocolLabel(t, provider.protocol)}
                  </span>
                </div>
                {models.map((m) => {
                  const sel: ModelFabricSelectionRef = { providerId: provider.id, modelId: m.id }
                  const active = modelFabricSelectionsEqual(activeSelection, sel)
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => onSelect(resolveHarness(provider.protocol), sel, scope)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active && 'bg-accent/70 font-medium'
                      )}
                    >
                      <span className="min-w-0 truncate">
                        {m.displayName ? `${m.displayName} ` : ''}
                        <span className="font-mono text-2xs text-muted-foreground">{m.id}</span>
                      </span>
                      {active ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
                    </button>
                  )
                })}
              </div>
            ))}

            {filteredGroups.length === 0 && filteredProviders.length === 0 ? (
              <div className="px-2 py-1.5 text-2xs text-muted-foreground">
                {loading && totalItems === 0
                  ? t('common.loading', 'Loading…')
                  : t('pelago.modelFabric.inline.noMatches', 'No custom models match your filter.')}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
