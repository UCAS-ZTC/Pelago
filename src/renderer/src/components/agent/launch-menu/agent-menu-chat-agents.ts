import * as ExecutionHost from '../../../../../shared/execution-host/execution-host'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { nativeChatPreferenceFor } from '../../../../../shared/agent-launch/choices/structured-native-chat-launch-route'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-subscriptions'
import { readHostStructuredAgents } from '@/runtime/native-chat/agent-catalogs/host-structured-agents'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'

export function collectObservedChatAgents(params: {
  local: boolean
  roster: readonly string[] | undefined
  executionHostId: string
  hostStatuses: RuntimeStatuses
  settings: Partial<GlobalSettings> | null | undefined
}): TuiAgent[] {
  const { local, roster, executionHostId, hostStatuses, settings } = params
  const localCatalog =
    local && roster
      ? roster
      : readHostStructuredAgents(ExecutionHost.LOCAL_EXECUTION_HOST_ID, hostStatuses)?.map(
          ({ agent }) => agent
        )
  const hostCatalog =
    roster ?? readHostStructuredAgents(executionHostId, hostStatuses)?.map(({ agent }) => agent)
  return [
    ...new Set([
      ...(local ? (['pelago-direct'] as const) : []),
      'claude',
      'codex',
      ...(localCatalog ?? []).filter((agent) => local || agent !== 'pelago-direct'),
      ...(hostCatalog ?? []),
      ...Object.keys(settings?.nativeChatProviders ?? {}).filter(
        (agent) => isTuiAgent(agent) && nativeChatPreferenceFor(settings, agent)
      )
    ])
  ].filter(isTuiAgent)
}
