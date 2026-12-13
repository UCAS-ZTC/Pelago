import type { AgentCatalogEntry } from '@/lib/agent-catalog/agent-catalog'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { normalizeDefaultTuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent-selection'
import { isExternalAgentVisibleInPelago } from '../../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'

export const DEFAULT_AGENT_AUTO_VALUE = 'auto'
export const DEFAULT_AGENT_BLANK_VALUE = 'blank'

export type DefaultAgentSelectValue =
  | typeof DEFAULT_AGENT_AUTO_VALUE
  | typeof DEFAULT_AGENT_BLANK_VALUE
  | TuiAgent

export function defaultTuiAgentToSelectValue(value: unknown): DefaultAgentSelectValue {
  const normalized = normalizeDefaultTuiAgent(value)
  if (normalized === null) {
    return DEFAULT_AGENT_AUTO_VALUE
  }
  return normalized
}

export function selectValueToDefaultTuiAgent(value: string): GlobalSettings['defaultTuiAgent'] {
  if (value === DEFAULT_AGENT_AUTO_VALUE) {
    return null
  }
  if (value === DEFAULT_AGENT_BLANK_VALUE) {
    return 'blank'
  }
  return isTuiAgent(value) ? value : null
}

export function resolveDefaultAgentSelectOptions({
  installedAgents,
  disabledTuiAgents,
  pelagoEnabledExternalAgents,
  savedDefault,
  catalog
}: {
  installedAgents: readonly AgentCatalogEntry[]
  disabledTuiAgents?: readonly TuiAgent[] | null
  pelagoEnabledExternalAgents?: readonly TuiAgent[] | null
  savedDefault: GlobalSettings['defaultTuiAgent'] | undefined
  catalog: readonly AgentCatalogEntry[]
}): AgentCatalogEntry[] {
  const visibilitySettings = {
    ...(disabledTuiAgents !== undefined
      ? { disabledTuiAgents: disabledTuiAgents ? [...disabledTuiAgents] : [] }
      : {}),
    ...(pelagoEnabledExternalAgents !== undefined
      ? {
          pelagoEnabledExternalAgents: pelagoEnabledExternalAgents
            ? [...pelagoEnabledExternalAgents]
            : []
        }
      : {})
  }
  const enabledInstalled = installedAgents.filter((agent) =>
    isExternalAgentVisibleInPelago(agent.id, visibilitySettings)
  )
  const normalized = normalizeDefaultTuiAgent(savedDefault)
  if (
    !normalized ||
    normalized === 'blank' ||
    enabledInstalled.some((agent) => agent.id === normalized)
  ) {
    return enabledInstalled
  }
  const savedEntry = catalog.find((agent) => agent.id === normalized)
  return savedEntry ? [...enabledInstalled, savedEntry] : enabledInstalled
}
