// Opt-in visibility policy for external IDE/CLI harnesses and global default Model Fabric selection.
import type { TuiAgent } from './tui-agent'
import { isTuiAgent } from './tui-agent-config'
import { isTuiAgentEnabled, normalizeDisabledTuiAgents } from './tui-agent-selection'
import {
  isSafeModelFabricModelId,
  isSafeModelFabricProviderId,
  type ModelFabricSelectionRef
} from '../../model-fabric/model-fabric-identifiers'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  isReservedRouteGroupProviderId
} from '../../model-fabric/model-fabric-schemas'
import type { GlobalSettings } from '../../settings/global-settings-types'

export const MAX_EXTERNAL_AGENTS_SETTING_ITEMS = 256

export type PelagoAgentVisibilitySettings = Partial<
  Pick<GlobalSettings, 'disabledTuiAgents' | 'pelagoEnabledExternalAgents'>
>

/** True for third-party external IDE/CLI harnesses (everything except Pelago's built-in Model Fabric engine). */
export function isExternalIdeAgent(agent: TuiAgent): boolean {
  return agent !== 'pelago-direct'
}

/** Normalizes and deduplicates the opt-in list of enabled external IDE/CLI harnesses. */
export function normalizePelagoEnabledExternalAgents(value: unknown): TuiAgent[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<TuiAgent>()
  const limit = Math.min(value.length, MAX_EXTERNAL_AGENTS_SETTING_ITEMS)
  for (let i = 0; i < limit; i += 1) {
    const item = value[i]
    if (isTuiAgent(item) && isExternalIdeAgent(item)) {
      seen.add(item)
    }
  }
  return [...seen]
}

/** Validates and normalizes the global default Model Fabric selection ref stored in settings. */
export function normalizePelagoDefaultModelFabric(value: unknown): ModelFabricSelectionRef | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  if (!Object.hasOwn(value, 'providerId') || !Object.hasOwn(value, 'modelId')) {
    return null
  }
  const record = value as Record<string, unknown>
  const providerId = typeof record.providerId === 'string' ? record.providerId.trim() : ''
  const modelId = typeof record.modelId === 'string' ? record.modelId.trim() : ''
  if (providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    if (!isSafeModelFabricProviderId(modelId) || isReservedRouteGroupProviderId(modelId)) {
      return null
    }
    return { providerId, modelId }
  }
  if (!isSafeModelFabricProviderId(providerId) || !isSafeModelFabricModelId(modelId)) {
    return null
  }
  return { providerId, modelId }
}

/**
 * Determines whether an agent is visible in Pelago pickers and launch menus.
 * - `pelago-direct` (built-in Model Fabric) is always visible unless explicitly disabled.
 * - External IDE/CLI engines are opt-in when `pelagoEnabledExternalAgents` is present (defaults to `[]` in GlobalSettings).
 * - Preserves legacy callers/tests that omit `pelagoEnabledExternalAgents` completely.
 */
export function isExternalAgentVisibleInPelago(
  agent: TuiAgent,
  settings?: PelagoAgentVisibilitySettings | null
): boolean {
  if (!isTuiAgentEnabled(agent, settings?.disabledTuiAgents)) {
    return false
  }
  if (!isExternalIdeAgent(agent)) {
    return true
  }
  if (settings?.pelagoEnabledExternalAgents !== undefined) {
    return normalizePelagoEnabledExternalAgents(settings.pelagoEnabledExternalAgents).includes(
      agent
    )
  }
  return true
}

/** Filters an agent collection down to built-in Pelago Direct plus user-enabled external IDEs. */
export function filterVisiblePelagoAgents<T extends TuiAgent>(
  agents: Iterable<T>,
  settings?: PelagoAgentVisibilitySettings | null
): T[] {
  return [...agents].filter((agent) => isExternalAgentVisibleInPelago(agent, settings))
}

/** Computes a GlobalSettings patch that toggles an external IDE engine's opt-in visibility cleanly. */
export function buildPelagoExternalAgentToggleUpdate(
  settings: Pick<
    GlobalSettings,
    'defaultTuiAgent' | 'disabledTuiAgents' | 'pelagoEnabledExternalAgents'
  >,
  agent: TuiAgent,
  enabled: boolean
): Partial<GlobalSettings> {
  if (!isExternalIdeAgent(agent)) {
    const latestDisabled = normalizeDisabledTuiAgents(settings.disabledTuiAgents)
    const nextDisabled = enabled
      ? latestDisabled.filter((id) => id !== agent)
      : latestDisabled.includes(agent)
        ? latestDisabled
        : [...latestDisabled, agent]
    return {
      disabledTuiAgents: nextDisabled,
      ...(settings.defaultTuiAgent === agent && !enabled ? { defaultTuiAgent: null } : {})
    }
  }

  const latestEnabled = normalizePelagoEnabledExternalAgents(settings.pelagoEnabledExternalAgents)
  const latestDisabled = normalizeDisabledTuiAgents(settings.disabledTuiAgents)

  if (enabled) {
    const nextEnabled = latestEnabled.includes(agent) ? latestEnabled : [...latestEnabled, agent]
    const nextDisabled = latestDisabled.filter((id) => id !== agent)
    return {
      pelagoEnabledExternalAgents: nextEnabled,
      disabledTuiAgents: nextDisabled
    }
  }

  const nextEnabled = latestEnabled.filter((id) => id !== agent)
  return {
    pelagoEnabledExternalAgents: nextEnabled,
    ...(settings.defaultTuiAgent === agent ? { defaultTuiAgent: null } : {})
  }
}

/** Computes a GlobalSettings patch that turns off all optional external IDE/CLI harnesses at once. */
export function buildDisableAllExternalAgentsUpdate(
  settings: Pick<GlobalSettings, 'defaultTuiAgent'>
): Partial<GlobalSettings> {
  const clearDefault =
    settings.defaultTuiAgent &&
    settings.defaultTuiAgent !== 'blank' &&
    isExternalIdeAgent(settings.defaultTuiAgent)
  return {
    pelagoEnabledExternalAgents: [],
    ...(clearDefault ? { defaultTuiAgent: null } : {})
  }
}
