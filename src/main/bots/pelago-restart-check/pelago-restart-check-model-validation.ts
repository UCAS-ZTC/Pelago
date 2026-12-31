// Shared Model Routing Center selection validator reused across employees, scheduled tasks, and workflows.
// Only confirmed missing/disabled providers, disabled route groups, or explicitly disabled models count as broken;
// unlisted/custom models on an enabled provider count as `unchecked_unlisted` (never false-positive broken).
import { formatCompactModelLabel } from '../../../shared/agent-session/journal/pelago-message-attribution'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../../shared/model-fabric/model-fabric-identifiers'
import { isModelExplicitlyDisabledOnProvider } from '../../../shared/model-fabric/model-fabric-readiness'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'
import { parseModelSpecParts } from '../../../shared/model-fabric/model-fabric-spec-parser'
import { parsePelagoDirectModelOptionId } from '../../pelago-direct/pelago-direct-model-catalog'

export type ModelRoutingCheckVerdict =
  | { status: 'ok'; label: string }
  | { status: 'broken'; reason: 'provider_unavailable' | 'route_group_unavailable' | 'model_disabled'; label: string }
  | { status: 'unchecked_unlisted'; label: string }

/** The name the chats show under an answer: the model's own, without the service and its path. */
function modelNameForReaders(provider: ModelFabricProvider | undefined, modelId: string): string {
  const wanted = modelId.toLowerCase()
  const listed = provider?.models.find((entry) => entry.id.trim().toLowerCase() === wanted)
  return listed?.displayName?.trim() || formatCompactModelLabel(modelId) || provider?.label || ''
}

/**
 * Single source of truth for verifying a Model Routing Center selection across employees,
 * scheduled tasks, and workflows.
 */
export function evaluateModelRoutingSelection(
  selection: ModelFabricSelectionRef,
  providersById: ReadonlyMap<string, ModelFabricProvider>,
  routeGroups: readonly ModelFabricRouteGroup[]
): ModelRoutingCheckVerdict {
  const providerId = selection.providerId.trim()
  const modelId = selection.modelId.trim()

  if (providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    const group = routeGroups.find((g) => g.id === modelId)
    const label = group?.label?.trim() || modelId
    if (!group || !group.enabled) {
      return { status: 'broken', reason: 'route_group_unavailable', label }
    }
    return { status: 'ok', label }
  }

  const provider = providersById.get(providerId)
  const label = modelNameForReaders(provider, modelId)
  if (!provider || !provider.enabled) {
    return { status: 'broken', reason: 'provider_unavailable', label }
  }
  if (!modelId) {
    return { status: 'ok', label: provider.label || provider.id }
  }
  if (isModelExplicitlyDisabledOnProvider(provider, modelId)) {
    return { status: 'broken', reason: 'model_disabled', label }
  }
  const lower = modelId.toLowerCase()
  const listed = provider.models.some((m) => m.id.trim().toLowerCase() === lower && m.enabled !== false)
  return listed ? { status: 'ok', label } : { status: 'unchecked_unlisted', label }
}

/**
 * Extracts a Model Routing Center selection from an automation's explicit launch model.
 * External CLI model names (e.g. `openai/gpt-5`, `anthropic/claude-x`, or specs containing `@` / `::`)
 * on non-`pelago-direct` automations belong to the external CLI and return null.
 */
export function extractAutomationModelRoutingSelection(
  automation: Pick<Automation, 'agentId' | 'launchSetup' | 'launchPreferences' | 'bot'>,
  assignedBot: Pick<Bot, 'agent'> | null
): ModelFabricSelectionRef | null {
  const ownSetup = automation.bot?.runsIn === 'new' ? automation.bot.agentSetup : undefined
  const effectiveAgent = ownSetup?.agent ?? assignedBot?.agent ?? automation.agentId
  if (effectiveAgent !== 'pelago-direct') {
    return null
  }
  const raw =
    ownSetup?.launch?.model?.trim() ||
    automation.launchSetup?.launchPreferences?.model?.trim() ||
    automation.launchPreferences?.model?.trim() ||
    ''
  if (!raw || raw.includes('@') || raw.includes('::')) {
    return null
  }
  return parsePelagoDirectModelOptionId(raw)
}

/**
 * Extracts a Model Routing Center selection from a workflow step's `modelSpec`.
 * Skips tier selectors and external CLI model names that do not reference Model Routing Center.
 */
export function extractWorkflowStepModelRoutingSelection(
  rawSpec: string | null | undefined,
  targetBot: Pick<Bot, 'agent'> | null,
  providersById: ReadonlyMap<string, ModelFabricProvider>
): ModelFabricSelectionRef | null {
  const trimmed = rawSpec?.trim() ?? ''
  if (!trimmed || /^tier:/i.test(trimmed)) {
    return null
  }
  const knownProviderIds = new Set(providersById.keys())
  const knownSlashModelIds = new Set(
    [...providersById.values()].flatMap((p) =>
      p.models.filter((m) => m.enabled !== false && m.id.includes('/')).map((m) => m.id)
    )
  )
  const parsed = parseModelSpecParts(trimmed, { knownProviderIds, knownSlashModelIds })
  const directRef =
    !trimmed.includes('@') && !trimmed.includes('::')
      ? parsePelagoDirectModelOptionId(trimmed)
      : null

  const providerId = parsed.providerId ?? directRef?.providerId
  const modelId = parsed.modelId ?? directRef?.modelId
  if (!providerId || !modelId) {
    return null
  }
  if (providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    return { providerId, modelId }
  }
  // If an explicit non-direct agent prefix was specified and the provider isn't in Model Routing Center, it's external.
  if (parsed.agent && parsed.agent !== 'pelago-direct' && !knownProviderIds.has(providerId)) {
    return null
  }
  // On external CLI bots, unknown provider prefixes (e.g. `openai/gpt-5`, `anthropic/claude-x`) are external model IDs.
  const isDirectStep = parsed.agent === 'pelago-direct' || targetBot?.agent === 'pelago-direct'
  if (!isDirectStep && !knownProviderIds.has(providerId)) {
    return null
  }
  return { providerId, modelId }
}
