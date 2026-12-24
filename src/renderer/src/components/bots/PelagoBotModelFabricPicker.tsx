// Model-first two-axis selector: searchable BYOK / Local Magpie model picker + optional Execution Harness.
import React, { useId, useMemo, useState } from 'react'
import { AlertTriangle, ChevronsUpDown, Layers } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  DESTRUCTIVE_TEXT_CLASS,
  modelFabricRouteStrategyLabel,
  modelFabricTargetKey,
  providerNeedsApiKey
} from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { BotAgent } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  isRouteGroupSelection,
  type ModelFabricProtocol,
  type ModelFabricSelection
} from '../../../../shared/model-fabric/model-fabric-schemas'
import {
  NATIVE_VALUE,
  decodeBotModelFabricSelection,
  encodeBotModelFabricSelection,
  pickBestBotModelFabricAgent,
  resolveBotModelFabricHarnessCandidates,
  resolveModelFabricDefaultCopy
} from './pelago-bot-model-fabric-helpers'
import { PelagoBotHarnessSelector } from './PelagoBotHarnessSelector'
import { PelagoBotModelFabricPickerMenu } from './PelagoBotModelFabricPickerMenu'
import { useModelFabricProviders } from './use-model-fabric-providers'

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
  const settings = useAppStore((s) => s.settings)
  const selectId = useId()
  const isLocalHost = !target || target.kind === 'local'
  const { providers, routeGroups, loading, unsupported } = useModelFabricProviders({
    hostId,
    target
  })
  const [pickerOpen, setPickerOpen] = useState(false)
  const [harnessOpen, setHarnessOpen] = useState(false)
  const [manualProviderId, setManualProviderId] = useState<string | null>(null)
  const [manualModelId, setManualModelId] = useState('')

  const enabledProviders = useMemo(() => providers.filter((p) => p.enabled), [providers])
  const enabledGroups = useMemo(
    () => routeGroups.filter((g) => g.enabled && g.targets.length > 0),
    [routeGroups]
  )
  const { candidates: harnessCandidates, installedSet } = useMemo(
    () =>
      resolveBotModelFabricHarnessCandidates({
        isLocalHost,
        agent,
        installedAgents,
        settings
      }),
    [agent, installedAgents, isLocalHost, settings]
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
    ? encodeBotModelFabricSelection(value.providerId, matchedModel?.id ?? value.modelId)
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
  const defaultCopy = resolveModelFabricDefaultCopy(agent, t)
  const providerMissing = Boolean(!loading && value && (isGroup ? !activeGroup : !activeProvider))
  const providerDisabled = Boolean(
    !loading &&
    (isGroup ? activeGroup && !activeGroup.enabled : activeProvider && !activeProvider.enabled)
  )

  const unknownOptionLabel = value
    ? isGroup
      ? `${t('pelago.modelFabric.groups.badgePrefix', 'Group')} / ${activeGroup?.label ?? value.modelId}`
      : `${activeProvider?.label ?? value.providerId} / ${value.modelId}`
    : null

  const triggerLabel = !value
    ? defaultCopy.option
    : matchedGroup
      ? `${matchedGroup.label} · ${modelFabricRouteStrategyLabel(t, matchedGroup.strategy)}`
      : matchedModel
        ? matchedModel.displayName
          ? `${activeProvider?.label ?? value.providerId} · ${matchedModel.displayName} (${matchedModel.id})`
          : `${activeProvider?.label ?? value.providerId} · ${matchedModel.id}`
        : (unknownOptionLabel ?? defaultCopy.option)

  const pickBestAgent = (providerId: string, modelId?: string): BotAgent =>
    pickBestBotModelFabricAgent({
      agent,
      proto:
        providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID
          ? resolveGroupProtocol(modelId ?? '')
          : providers.find((p) => p.id === providerId)?.protocol,
      isLocalHost,
      installedSet,
      settings
    })

  const handlePrimaryChange = (raw: string) => {
    setPickerOpen(false)
    const decoded = decodeBotModelFabricSelection(raw)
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
            <span>{t('pelago.modelFabric.picker.title', 'Model Source (BYOK / Model Routing Center)')}</span>
          </span>
        </Label>
        {value ? (
          <Badge variant="secondary">
            <span className="max-w-44 truncate font-mono text-3xs">
              {unknownOptionLabel}
            </span>
          </Badge>
        ) : (
          <Badge variant="outline">
            <span className="text-3xs">{defaultCopy.badge}</span>
          </Badge>
        )}
      </div>

      <div className="min-w-0 overflow-hidden">
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger asChild>
            <Button
              id={selectId}
              type="button"
              role="combobox"
              aria-expanded={pickerOpen}
              variant="outline"
              size="xs"
              disabled={disabled}
              className="h-7 w-full min-w-0 justify-between text-left"
            >
              <span className="min-w-0 truncate text-xs">{triggerLabel}</span>
              <ChevronsUpDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
            </Button>
          </PopoverTrigger>
          {pickerOpen ? (
            <PopoverContent
              align="start"
              collisionPadding={8}
              className="w-[var(--radix-popover-trigger-width)] min-w-64"
            >
              <PelagoBotModelFabricPickerMenu
                selectValue={selectValue}
                defaultOptionLabel={defaultCopy.option}
                unknownOptionLabel={unknownOptionLabel}
                value={value}
                knownSelected={knownSelected}
                enabledGroups={enabledGroups}
                enabledProviders={enabledProviders}
                onSelect={handlePrimaryChange}
              />
            </PopoverContent>
          ) : null}
        </Popover>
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
              ? defaultCopy.warnMissing
              : providerDisabled
                ? t(
                    'pelago.modelFabric.picker.warnDisabled',
                    'Selected provider is disabled in Model Routing Center.'
                  )
                : t(
                    'pelago.modelFabric.picker.warnNoKey',
                    'Selected provider has no active API keys. Add a key in Shared Brain → Model Routing Center.'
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
