// Opt-in visibility policy for external IDE/CLI harnesses and global default Model Fabric selection.
import type { TuiAgent } from './tui-agent'
import { isTuiAgent } from './tui-agent-config'
import { isTuiAgentEnabled, normalizeDisabledTuiAgents } from './tui-agent-selection'
import type { ProviderRateLimits } from '../../agent-usage/rate-limits/rate-limit-types'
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
import type { StatusBarItem } from '../../ui-chrome/ui-chrome-types'

export const MAX_EXTERNAL_AGENTS_SETTING_ITEMS = 256

export type ExternalUsageProviderId = ProviderRateLimits['provider']

/** Single source of truth mapping each of the 12 external quota providers to its opt-in TuiAgent IDs. */
export const STATUS_BAR_PROVIDER_EXTERNAL_AGENTS: Readonly<
  Record<ExternalUsageProviderId, readonly TuiAgent[]>
> = {
  claude: ['claude', 'claude-agent-teams'],
  codex: ['codex'],
  antigravity: ['antigravity'],
  'opencode-go': ['opencode', 'opencode2'],
  kimi: ['kimi'],
  // MiniMax has no standalone TuiAgent CLI; its legacy quota scraper remains off under Plan A.
  minimax: [],
  grok: ['grok'],
  cursor: ['cursor'],
  copilot: ['copilot'],
  zcode: ['zcode'],
  muse: ['muse'],
  deepseek: ['dsh', 'reasonix']
}

export const EXTERNAL_STATUS_BAR_USAGE_PROVIDERS: readonly ExternalUsageProviderId[] = [
  'claude',
  'codex',
  'antigravity',
  'opencode-go',
  'kimi',
  'minimax',
  'grok',
  'cursor',
  'copilot',
  'zcode',
  'muse',
  'deepseek'
]

export type PelagoAgentVisibilitySettings = {
  disabledTuiAgents?: readonly TuiAgent[]
  pelagoEnabledExternalAgents?: readonly TuiAgent[]
}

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

/** True when a status-bar item represents one of the 12 third-party external quota providers. */
export function isExternalStatusBarProvider(
  item: StatusBarItem | ExternalUsageProviderId
): item is ExternalUsageProviderId {
  return Object.hasOwn(STATUS_BAR_PROVIDER_EXTERNAL_AGENTS, item)
}

/** True when at least one external IDE/CLI harness has been opted into under Plan A. */
export function hasAnyEnabledExternalAgents(
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  return normalizePelagoEnabledExternalAgents(enabledExternalAgents).length > 0
}

/**
 * Single source of truth for whether a status-bar item or usage provider is allowed under Pelago Plan A.
 * - Non-usage chrome items (`ssh`, `resource-usage`, `ports`, `git-blame`) are always allowed.
 * - All 12 external quota providers are OFF by default when `enabledExternalAgents` is empty/absent,
 *   and allowed only when a backing external CLI/IDE harness is explicitly enabled.
 */
export function isStatusBarProviderAllowedByPelagoPolicy(
  providerId: StatusBarItem | ExternalUsageProviderId,
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  if (!isExternalStatusBarProvider(providerId)) {
    return true
  }
  const normalized = normalizePelagoEnabledExternalAgents(enabledExternalAgents)
  if (normalized.length === 0) {
    return false
  }
  return STATUS_BAR_PROVIDER_EXTERNAL_AGENTS[providerId].some((agent) => normalized.includes(agent))
}

export type ExternalAccountProviderSectionId =
  | Exclude<ExternalUsageProviderId, 'minimax' | 'kimi' | 'muse'>
  | 'opencode'
  | 'devin'

/** Single source of truth for whether an external CLI/IDE account section should render in Settings -> Accounts. */
export function isAccountProviderAllowedByPelagoPolicy(
  providerId: ExternalAccountProviderSectionId,
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  const normalized = normalizePelagoEnabledExternalAgents(enabledExternalAgents)
  if (normalized.length === 0) {
    return false
  }
  if (providerId === 'devin') {
    return normalized.includes('devin')
  }
  const key: ExternalUsageProviderId = providerId === 'opencode' ? 'opencode-go' : providerId
  return STATUS_BAR_PROVIDER_EXTERNAL_AGENTS[key].some((agent) => normalized.includes(agent))
}

export type ExternalStatsUsageTabId = 'claude' | 'codex' | 'opencode' | 'muse' | 'grok'

/** Single source of truth for whether an external CLI usage transcript tab should render in Settings -> Stats. */
export function isStatsUsageTabAllowedByPelagoPolicy(
  tabId: ExternalStatsUsageTabId,
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  const normalized = normalizePelagoEnabledExternalAgents(enabledExternalAgents)
  if (normalized.length === 0) {
    return false
  }
  const key: ExternalUsageProviderId = tabId === 'opencode' ? 'opencode-go' : tabId
  return STATUS_BAR_PROVIDER_EXTERNAL_AGENTS[key].some((agent) => normalized.includes(agent))
}

/**
 * Single source of truth for whether a bot harness agent is allowed under Pelago Plan A.
 * - Built-in `pelago-direct` is ALWAYS allowed.
 * - Every third-party external IDE/CLI harness requires explicit opt-in in `pelagoEnabledExternalAgents`.
 */
export function isBotAgentAllowedByPelagoPolicy(
  botAgent: TuiAgent,
  enabledExternalAgents?: readonly TuiAgent[] | null
): boolean {
  if (!isExternalIdeAgent(botAgent)) {
    return true
  }
  return normalizePelagoEnabledExternalAgents(enabledExternalAgents).includes(botAgent)
}

/**
 * Filters bot harness choices to `pelago-direct` (always first when present) plus enabled external agents,
 * optionally preserving already-saved values so existing user configs remain visible and editable.
 */
export function filterBotAgentsByPelagoPolicy<T extends TuiAgent>(
  agents: readonly T[],
  enabledExternalAgents?: readonly TuiAgent[] | null,
  preservedAgents?: Iterable<string | null | undefined>
): T[] {
  const preserved = new Set<string>()
  if (preservedAgents) {
    for (const id of preservedAgents) {
      if (id) {
        preserved.add(id)
      }
    }
  }
  const filtered = agents.filter(
    (agent) => isBotAgentAllowedByPelagoPolicy(agent, enabledExternalAgents) || preserved.has(agent)
  )
  const directIdx = filtered.indexOf('pelago-direct' as T)
  if (directIdx > 0) {
    return [filtered[directIdx]!, ...filtered.slice(0, directIdx), ...filtered.slice(directIdx + 1)]
  }
  return filtered
}
