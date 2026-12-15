import { normalizePelagoEnabledExternalAgents } from '../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { normalizeDisabledTuiAgents } from '../../shared/agent-launch/catalog/tui-agent-selection'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { getAiVaultSessionSources } from '../ai-vault/discovery/ai-vault-session-sources-registry'
import type { AiVaultSessionSearchInit } from '../ai-vault/scan-service/session-scanner-service-protocol'
import { sessionSearchDatabasePath } from './session-search-database-path'
import { sessionSearchPolicy } from './session-search-policy'

// Keep early imports inert until the composition root installs the data path.
let databasePath: string | null = null

export function installSessionSearchDataRoot(dataRoot: string): void {
  databasePath = sessionSearchDatabasePath(dataRoot)
}

export function sessionSearchServiceInit(): AiVaultSessionSearchInit | null {
  if (!databasePath) {
    return null
  }
  const visibility = getAiVaultSessionSources().getAgentVisibilitySettings?.()
  const enabledExternalAgents =
    visibility?.pelagoEnabledExternalAgents !== undefined
      ? normalizePelagoEnabledExternalAgents(visibility.pelagoEnabledExternalAgents)
      : undefined
  const disabledTuiAgents =
    visibility?.disabledTuiAgents !== undefined
      ? normalizeDisabledTuiAgents(visibility.disabledTuiAgents)
      : undefined
  return {
    databasePath,
    settings: sessionSearchPolicy(),
    roots: {
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      ...(enabledExternalAgents !== undefined
        ? { pelagoEnabledExternalAgents: enabledExternalAgents }
        : {}),
      ...(disabledTuiAgents !== undefined ? { disabledTuiAgents } : {})
    }
  }
}
