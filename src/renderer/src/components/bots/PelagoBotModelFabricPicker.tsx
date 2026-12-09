// Model-first two-axis selector: pick a custom BYOK / Local Magpie model first, optionally tune Execution Harness.
import React, { useId, useMemo, useState } from 'react'
import { AlertTriangle, Layers } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  DESTRUCTIVE_TEXT_CLASS,
  modelFabricProtocolLabel,
  modelFabricRouteStrategyLabel,
  modelFabricTargetKey,
  providerNeedsApiKey
} from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BOT_AGENTS, type BotAgent } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  isHarnessCompatibleWithProtocol,
  pickDefaultHarnessForProtocol
} from '../../../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  isRouteGroupSelection,
  type ModelFabricProtocol,
  type ModelFabricSelection
} from '../../../../shared/model-fabric/model-fabric-schemas'
import { PelagoBotHarnessSelector } from './PelagoBotHarnessSelector'
import { useModelFabricProviders } from './use-model-fabric-providers'

const NATIVE_VALUE = '__native__'
const CUSTOM_PREFIX = '__custom__:'
const CORE_MANAGED_HARNESSES: readonly BotAgent[] = [
  'claude',
  'codex',
  'antigravity',
  'pelago-direct'
]
const REMOTE_MANAGED_HARNESSES: readonly BotAgent[] = ['claude', 'codex', 'antigravity']

function encodeSelection(providerId: string, modelId: string): string {
  return `m:${providerId}\u0000${modelId}`
}

function decodeSelection(
  raw: string
):
  | { kind: 'native' }
  | { kind: 'custom'; providerId: string }
  | { kind: 'model'; providerId: string; modelId: string } {
  if (raw === NATIVE_VALUE) {
    return { kind: 'native' }
  }
  if (raw.startsWith(CUSTOM_PREFIX)) {
    return { kind: 'custom', providerId: raw.slice(CUSTOM_PREFIX.length) }
  }
  if (raw.startsWith('m:')) {
    const rest = raw.slice(2)
    const sep = rest.indexOf('\u0000')
    if (sep > 0) {
      return { kind: 'model', providerId: rest.slice(0, sep), modelId: rest.slice(sep + 1) }
    }
  }
  return { kind: 'native' }
}

function PickerBody({
  hostId,
  target,
  agent,
  installedAgents,
  value,
  disabled,
  compact,
  onChange
}: {
  hostId?: ExecutionHostId
  target?: ZtcSharedRuntimeTarget
  agent: BotAgent
  installedAgents?: readonly BotAgent[]
  value: ModelFabricSelection | null | undefined
  disabled?: boolean
  compact: boolean
  onChange: (next: { agent: BotAgent; modelFabric: ModelFabricSelection | null }) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const selectId = useId()
  const { providers, routeGroups, loading, unsupported } = useModelFabricProviders({
    hostId,
    target
  })
  const [harnessOpen, setHarnessOpen] = useState(false)
  const [manualProviderId, setManualProviderId] = useState<string | null>(null)
  const [manualModelId, setManualModelId] = useState('')

  const enabledProviders = useMemo(() => providers.filter((p) => p.enabled), [providers])
  const enabledGroups = useMemo(
    () => routeGroups.filter((g) => g.enabled && g.targets.length > 0),
    [routeGroups]
  )
  const installedSet = useMemo(
    () => (installedAgents && installedAgents.length > 0 ? new Set(installedAgents) : undefined),
    [installedAgents]
  )
  const isGroup = Boolean(value && isRouteGroupSelection(value))
  const activeGroup = useMemo(
    () => (isGroup && value ? (routeGroups.find((g) => g.id === value.modelId) ?? null) : null),
    [isGroup, routeGroups, value]
  )
  const activeProvider = useMemo(
    () => (!isGroup && value ? (providers.find((p) => p.id === value.providerId) ?? null) : null),
    [isGroup, providers, value]
  )

  if (unsupported || (enabledProviders.length === 0 && enabledGroups.length === 0 && !value)) {
    return null
  }

  const matchedGroup = isGroup && activeGroup?.enabled ? activeGroup : undefined
  const matchedModel =
    !isGroup && value && activeProvider?.enabled
      ? activeProvider.models.find((m) => m.id.toLowerCase() === value.modelId.toLowerCase())
      : undefined
  const knownSelected = isGroup ? matchedGroup !== undefined : matchedModel !== undefined
  const selectValue = value
    ? encodeSelection(value.providerId, matchedModel?.id ?? value.modelId)
    : NATIVE_VALUE

  const resolveGroupProtocol = (groupId: string): ModelFabricProtocol => {
    const grp = routeGroups.find((g) => g.id === groupId)
    const firstProvider = grp?.targets
      .map((item) => providers.find((p) => p.id === item.providerId && p.enabled))
      .find((p) => p !== undefined)
    return firstProvider?.protocol ?? 'openai-chat'
  }
  const activeProtocol: ModelFabricProtocol | null = isGroup
    ? activeGroup
      ? resolveGroupProtocol(activeGroup.id)
      : null
    : (activeProvider?.protocol ?? null)
  const groupHasReadyTarget = activeGroup
    ? activeGroup.targets.some((item) => {
        const p = providers.find((candidate) => candidate.id === item.providerId)
        return p !== undefined && p.enabled && !providerNeedsApiKey(p)
      })
    : false
  const missingKey = isGroup
    ? Boolean(activeGroup?.enabled && !groupHasReadyTarget)
    : activeProvider
      ? providerNeedsApiKey(activeProvider)
      : false
  const providerMissing = Boolean(!loading && value && (isGroup ? !activeGroup : !activeProvider))
  const providerDisabled = Boolean(
    !loading &&
    (isGroup ? activeGroup && !activeGroup.enabled : activeProvider && !activeProvider.enabled)
  )

  const pickBestAgent = (providerId: string, modelId?: string): BotAgent => {
    const proto =
      providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID
        ? resolveGroupProtocol(modelId ?? '')
        : providers.find((p) => p.id === providerId)?.protocol
    if (!proto) {
      return agent
    }
    if (isHarnessCompatibleWithProtocol(agent, proto)) {
      return agent
    }
    return (
      pickDefaultHarnessForProtocol(proto, installedSet) ??
      pickDefaultHarnessForProtocol(proto) ??
      agent
    )
  }

  const handlePrimaryChange = (raw: string) => {
    const decoded = decodeSelection(raw)
    if (decoded.kind === 'native') {
      setManualProviderId(null)
      onChange({ agent, modelFabric: null })
      return
    }
    if (decoded.kind === 'custom') {
      setManualProviderId(decoded.providerId)
      setManualModelId(value?.providerId === decoded.providerId ? value.modelId : '')
      return
    }
    setManualProviderId(null)
    onChange({
      agent: pickBestAgent(decoded.providerId, decoded.modelId),
      modelFabric: { providerId: decoded.providerId, modelId: decoded.modelId }
    })
  }

  const handleApplyManual = () => {
    const trimmed = manualModelId.trim()
    if (!manualProviderId || !trimmed) {
      return
    }
    onChange({
      agent: pickBestAgent(manualProviderId),
      modelFabric: { providerId: manualProviderId, modelId: trimmed }
    })
    setManualProviderId(null)
  }

  const coreHarnesses =
    !target || target.kind === 'local' ? CORE_MANAGED_HARNESSES : REMOTE_MANAGED_HARNESSES
  const harnessCandidates: readonly BotAgent[] =
    installedAgents && installedAgents.length > 0
      ? [...new Set<BotAgent>([...installedAgents, agent, ...coreHarnesses])]
      : BOT_AGENTS

  return (
    <div
      data-slot="pelago-bot-model-fabric-picker"
      className={
        compact
          ? 'min-w-0 space-y-2 rounded-lg border border-border/80 bg-muted/15 px-3 py-2'
          : 'min-w-0 space-y-2 rounded-lg border border-border bg-muted/15 px-3 py-2.5'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={selectId} variant="settings">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Layers className="size-3.5 text-muted-foreground" aria-hidden />
            <span>{t('pelago.modelFabric.picker.title', 'Model Source (BYOK / Magpie)')}</span>
          </span>
        </Label>
        {value ? (
          <Badge variant="secondary">
            <span className="max-w-44 truncate font-mono text-3xs">
              {isGroup
                ? `${t('pelago.modelFabric.groups.badgePrefix', 'Group')} / ${activeGroup?.label ?? value.modelId}`
                : `${activeProvider?.label ?? value.providerId} / ${value.modelId}`}
            </span>
          </Badge>
        ) : (
          <Badge variant="outline">
            <span className="text-3xs">
              {t('pelago.modelFabric.picker.nativeBadge', 'Native CLI')}
            </span>
          </Badge>
        )}
      </div>

      <div className="min-w-0 overflow-hidden">
        <Select value={selectValue} disabled={disabled} onValueChange={handlePrimaryChange}>
          <SelectTrigger id={selectId} size="xs" density="compact" className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NATIVE_VALUE}>
              {t('pelago.modelFabric.picker.nativeOption', 'Use native CLI model (default)')}
            </SelectItem>
            {value && !knownSelected ? (
              <SelectItem value={encodeSelection(value.providerId, value.modelId)}>
                {isGroup
                  ? `${t('pelago.modelFabric.groups.badgePrefix', 'Group')} / ${activeGroup?.label ?? value.modelId}`
                  : `${activeProvider?.label ?? value.providerId} / ${value.modelId}`}
              </SelectItem>
            ) : null}
            {enabledGroups.length > 0 ? (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>
                    <span className="text-3xs">
                      {t('pelago.modelFabric.groups.pickerHeading', 'Route Groups')}
                    </span>
                  </SelectLabel>
                  {enabledGroups.map((group) => (
                    <SelectItem
                      key={group.id}
                      value={encodeSelection(PELAGO_ROUTE_GROUP_PROVIDER_ID, group.id)}
                    >
                      {`${group.label} · ${modelFabricRouteStrategyLabel(t, group.strategy)}`}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </>
            ) : null}
            {enabledProviders.map((provider) => {
              const groups = provider.models.filter((m) => m.isRouteGroup)
              const normals = provider.models.filter((m) => !m.isRouteGroup)
              return (
                <React.Fragment key={provider.id}>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>
                      <span className="flex w-full items-center justify-between gap-2 text-3xs">
                        <span className="truncate">{provider.label}</span>
                        <span className="shrink-0 font-normal text-muted-foreground">
                          {modelFabricProtocolLabel(t, provider.protocol)}
                        </span>
                      </span>
                    </SelectLabel>
                    {groups.map((m) => (
                      <SelectItem key={m.id} value={encodeSelection(provider.id, m.id)}>
                        {`${m.id} · ${t('pelago.modelFabric.models.routeGroupBadge', 'Route group')}`}
                      </SelectItem>
                    ))}
                    {normals.map((m) => (
                      <SelectItem key={m.id} value={encodeSelection(provider.id, m.id)}>
                        {m.displayName ? `${m.displayName} (${m.id})` : m.id}
                      </SelectItem>
                    ))}
                    <SelectItem value={`${CUSTOM_PREFIX}${provider.id}`}>
                      {t('pelago.modelFabric.picker.customModelId', 'Enter custom model ID…')}
                    </SelectItem>
                  </SelectGroup>
                </React.Fragment>
              )
            })}
          </SelectContent>
        </Select>
      </div>

      {manualProviderId && enabledProviders.some((p) => p.id === manualProviderId) ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            variant="code"
            density="compact"
            spellCheck={false}
            className="min-w-0 flex-1"
            disabled={disabled}
            aria-label={t('pelago.modelFabric.picker.manualModelAria', 'Custom model ID')}
            value={manualModelId}
            placeholder={t(
              'pelago.modelFabric.models.addPlaceholder',
              'Add model ID (e.g. deepseek-chat)'
            )}
            onChange={(e) => setManualModelId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleApplyManual()
              }
            }}
          />
          <Button
            type="button"
            size="xs"
            disabled={disabled || !manualModelId.trim()}
            onClick={handleApplyManual}
          >
            {t('pelago.modelFabric.picker.applyCustomModelBtn', 'Apply')}
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setManualProviderId(null)}>
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
        </div>
      ) : null}

      {providerMissing || providerDisabled || missingKey ? (
        <div
          role="alert"
          className={cn('flex items-start gap-1.5 text-3xs', DESTRUCTIVE_TEXT_CLASS)}
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {providerMissing
              ? t(
                  'pelago.modelFabric.picker.warnMissing',
                  'Selected provider was deleted. Pick another model or revert to Native CLI.'
                )
              : providerDisabled
                ? t(
                    'pelago.modelFabric.picker.warnDisabled',
                    'Selected provider is disabled in Model Fabric.'
                  )
                : t(
                    'pelago.modelFabric.picker.warnNoKey',
                    'Selected provider has no active API keys. Add a key in Shared Brain → Model Routing.'
                  )}
          </span>
        </div>
      ) : null}

      {value && activeProtocol ? (
        <PelagoBotHarnessSelector
          agent={agent}
          protocol={activeProtocol}
          candidates={harnessCandidates}
          open={harnessOpen}
          disabled={disabled}
          onToggleOpen={() => setHarnessOpen((prev) => !prev)}
          onSelect={(candidate) => onChange({ agent: candidate, modelFabric: value })}
        />
      ) : null}
    </div>
  )
}

export function PelagoBotModelFabricPicker(props: {
  hostId?: ExecutionHostId
  target?: ZtcSharedRuntimeTarget
  agent: BotAgent
  installedAgents?: readonly BotAgent[]
  value: ModelFabricSelection | null | undefined
  disabled?: boolean
  compact?: boolean
  onChange: (next: { agent: BotAgent; modelFabric: ModelFabricSelection | null }) => void
}): React.JSX.Element {
  const scopeKey = `${props.hostId ?? ''}:${modelFabricTargetKey(props.target)}`
  return <PickerBody key={scopeKey} {...props} compact={props.compact ?? false} />
}
