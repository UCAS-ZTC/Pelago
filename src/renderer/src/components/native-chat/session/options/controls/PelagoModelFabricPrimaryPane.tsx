// First-class Model Fabric picker pane shown as Tab #1 inside the chat model/harness switcher.
import React, { useMemo, useState } from 'react'
import {
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal
} from 'lucide-react'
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
import {
  isModelFabricProviderRunnable,
  isModelFabricRouteGroupRunnable
} from '../../../../../../../shared/model-fabric/model-fabric-readiness'
import { normalizePelagoDefaultModelFabric } from '../../../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  PelagoBotSwitchScopeToggle,
  type PelagoHarnessSwitchScope
} from './PelagoBotHarnessSwitchExtras'
import { formatModelFabricPillLabel } from './PelagoModelFabricInlineSection'
import { PelagoModelFabricModelRows } from './PelagoModelFabricModelRows'

const LOCAL_MANAGED_HARNESSES: readonly BotAgent[] = [
  'pelago-direct',
  'claude',
  'codex',
  'antigravity'
]
const REMOTE_MANAGED_HARNESSES: readonly BotAgent[] = ['claude', 'codex', 'antigravity']

function toSharedTarget(
  target: RuntimeClientTarget | undefined
): ZtcSharedRuntimeTarget | undefined {
  if (!target || target.kind === 'local') {
    return { kind: 'local' }
  }
  return { kind: 'environment', environmentId: target.environmentId }
}

function parseDirectModelOption(raw: string | null | undefined): ModelFabricSelectionRef | null {
  const trimmed = raw?.trim() ?? ''
  const slash = trimmed.indexOf('/')
  if (slash <= 0 || slash >= trimmed.length - 1) {
    return null
  }
  return normalizePelagoDefaultModelFabric({
    providerId: trimmed.slice(0, slash).trim(),
    modelId: trimmed.slice(slash + 1).trim()
  })
}

export function PelagoModelFabricPrimaryPane({
  target,
  liveAgent,
  activeAgent,
  activeSelection = null,
  activeModelValue,
  disabled,
  canSetBotDefault,
  onSelect,
  onClear,
  onInheritBotDefault,
  onClose
}: {
  target?: RuntimeClientTarget
  liveAgent?: string | null
  activeAgent?: string | null
  activeSelection?: ModelFabricSelectionRef | null
  activeModelValue?: string | null
  disabled?: boolean
  canSetBotDefault?: boolean
  onSelect: (
    agent: BotAgent,
    selection: ModelFabricSelectionRef,
    scope: PelagoHarnessSwitchScope
  ) => void
  onClear?: (scope: PelagoHarnessSwitchScope) => void
  onInheritBotDefault?: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const isLocalHost = !target || target.kind === 'local'
  const globalDefault = isLocalHost ? (settings?.pelagoDefaultModelFabric ?? null) : null
  const sharedTarget = useMemo(() => toSharedTarget(target), [target])
  const { providers, routeGroups, loading } = useModelFabricProviders({
    target: sharedTarget,
    enabled: true
  })
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<PelagoHarnessSwitchScope>('session')
  const [pickedHarness, setPickedHarness] = useState<BotAgent | null>(() =>
    activeAgent && isManagedModelFabricAgent(activeAgent) ? activeAgent : 'pelago-direct'
  )
  const [seenAgent, setSeenAgent] = useState(activeAgent)
  if (activeAgent !== seenAgent) {
    setSeenAgent(activeAgent)
    setPickedHarness(
      activeAgent && isManagedModelFabricAgent(activeAgent) ? activeAgent : 'pelago-direct'
    )
  }

  const resolvedActiveSelection = useMemo(
    () =>
      activeSelection ??
      ((liveAgent ?? activeAgent) === 'pelago-direct'
        ? parseDirectModelOption(activeModelValue)
        : null),
    [activeAgent, activeModelValue, activeSelection, liveAgent]
  )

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

  const visibleHarnesses = useMemo(() => {
    const base = isLocalHost ? LOCAL_MANAGED_HARNESSES : REMOTE_MANAGED_HARNESSES
    return isLocalHost
      ? base.filter((harness) => isExternalAgentVisibleInPelago(harness, settings))
      : [...base]
  }, [isLocalHost, settings])

  const effectiveHarness =
    pickedHarness && visibleHarnesses.includes(pickedHarness) ? pickedHarness : null
  const resolveHarness = (proto: ModelFabricProtocol): BotAgent => {
    if (effectiveHarness) {
      return effectiveHarness
    }
    if (isLocalHost) {
      return 'pelago-direct'
    }
    const allowed = new Set<BotAgent>(visibleHarnesses)
    return (
      (allowed.size > 0 ? pickDefaultHarnessForProtocol(proto, allowed) : undefined) ??
      pickDefaultHarnessForProtocol(proto) ??
      'claude'
    )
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

  const openModelsSettings = (): void => {
    onClose()
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane: 'models', repoId: null })
    store.openSettingsPage()
  }
  const openExternalAgentsSettings = (): void => {
    onClose()
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane: 'agents', repoId: null })
    store.openSettingsPage()
  }

  const isEmpty = !loading && enabledProviders.length === 0 && enabledGroups.length === 0

  return (
    <div
      data-slot="pelago-model-fabric-primary-pane"
      className="flex min-w-0 flex-col"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') {
          e.stopPropagation()
        }
      }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Layers className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate text-xs font-semibold text-foreground">
            {t('pelago.modelFabric.switcher.title', 'My Models & Route Groups')}
          </span>
        </div>
        <Button type="button" size="xs" variant="ghost" onClick={openModelsSettings}>
          <Settings2 className="size-3" aria-hidden />
          <span>{t('pelago.modelFabric.switcher.manageBtn', 'Manage')}</span>
        </Button>
      </div>

      {loading && totalItems === 0 ? (
        <div className="flex items-center justify-center gap-2 px-3 py-6 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          <span>{t('pelago.modelFabric.loading', 'Loading AI services…')}</span>
        </div>
      ) : isEmpty ? (
        <div className="space-y-3 p-3">
          <div className="space-y-1 rounded-lg border border-dashed border-border bg-muted/20 p-3">
            <p className="text-xs font-medium text-foreground">
              {t('pelago.modelFabric.switcher.emptyTitle', 'No API keys or route groups yet')}
            </p>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              {t(
                'pelago.modelFabric.switcher.emptyDesc',
                'Add your own API keys (OpenAI, Anthropic, Gemini, DeepSeek, Ollama, local compatible gateway) or build cross-provider route groups. Optional external IDEs can be enabled in Settings.'
              )}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Button type="button" size="sm" className="w-full" onClick={openModelsSettings}>
              <Plus className="size-3.5" aria-hidden />
              <span>{t('pelago.modelFabric.switcher.addKeyCta', 'Add API Key / Route Group')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="w-full"
              onClick={openExternalAgentsSettings}
            >
              <SlidersHorizontal className="size-3" aria-hidden />
              <span>
                {t('pelago.modelFabric.switcher.externalIdesCta', 'Enable External IDE Engines')}
              </span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-2 p-2">
          {resolvedActiveSelection && onClear && (liveAgent ?? activeAgent) !== 'pelago-direct' ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/25 px-2 py-1 text-3xs">
              <span className="min-w-0 truncate font-mono text-foreground">
                {formatModelFabricPillLabel(resolvedActiveSelection)}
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
            <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/25 px-2 py-1 text-3xs">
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

          {visibleHarnesses.length > 1 || canSetBotDefault ? (
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              {visibleHarnesses.length > 1 ? (
                <div
                  role="group"
                  aria-label={t('pelago.modelFabric.inline.harnessGroupAria', 'Execution harness')}
                  className="flex flex-wrap items-center gap-1"
                >
                  <span className="text-3xs text-muted-foreground">
                    {t('pelago.modelFabric.inline.harnessLabel', 'Harness:')}
                  </span>
                  {visibleHarnesses.map((harness) => {
                    const selected = effectiveHarness === harness
                    return (
                      <button
                        key={harness}
                        type="button"
                        disabled={disabled}
                        aria-pressed={selected}
                        onClick={() => setPickedHarness(harness)}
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

          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              ref={(node) => {
                node?.setAttribute('cmdk-input', '')
              }}
              density="compact"
              inset="leadingIcon"
              value={query}
              disabled={disabled}
              aria-label={t('pelago.modelFabric.inline.searchAria', 'Search custom models')}
              placeholder={t(
                'pelago.modelFabric.switcher.searchPlaceholder',
                'Search models or route groups…'
              )}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <PelagoModelFabricModelRows
            allProviders={providers}
            filteredGroups={filteredGroups}
            filteredProviders={filteredProviders}
            activeSelection={resolvedActiveSelection}
            globalDefault={globalDefault}
            disabled={disabled}
            loading={loading}
            totalItems={totalItems}
            showKeyCount
            maxHeightClassName="max-h-60"
            onPick={(proto, sel) => onSelect(resolveHarness(proto), sel, scope)}
          />
        </div>
      )}

      {!isEmpty ? (
        <div className="flex items-center justify-between gap-1.5 border-t border-border/70 bg-muted/15 px-2 py-1.5">
          <Button type="button" size="xs" variant="ghost" onClick={openModelsSettings}>
            <Plus className="size-3" aria-hidden />
            <span>{t('pelago.modelFabric.switcher.addKeyShort', 'Add Key / Route Group')}</span>
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={openExternalAgentsSettings}>
            <SlidersHorizontal className="size-3" aria-hidden />
            <span>{t('pelago.modelFabric.switcher.externalIdesShort', 'External IDEs')}</span>
          </Button>
        </div>
      ) : null}
    </div>
  )
}
