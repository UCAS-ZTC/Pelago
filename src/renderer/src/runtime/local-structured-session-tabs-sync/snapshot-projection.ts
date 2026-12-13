import {
  isPelagoIdeOwnedAgentSession,
  syncPelagoIdeOwnedSessionsFromSnapshot
} from '@/pelago-shell/pelago-ide-agent-session-registry'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { RuntimeMobileSessionTabsResult } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { projectAgentSessionTabsSnapshot } from '../../../../shared/remote-runtime/session-graph/agent-session-tabs-projection'

/** Narrow a host inventory snapshot to structured agent-session tabs, excluding Coding IDE sidebar-owned sessions. */
export function projectLocalStructuredSessionTabs(
  snapshot: RuntimeMobileSessionTabsResult
): RuntimeMobileSessionTabsResult {
  syncPelagoIdeOwnedSessionsFromSnapshot(LOCAL_EXECUTION_HOST_ID, snapshot.worktree, snapshot.tabs)
  const filteredTabs = snapshot.tabs.filter(
    (tab) =>
      tab.type !== 'agent-session' ||
      !isPelagoIdeOwnedAgentSession(
        LOCAL_EXECUTION_HOST_ID,
        snapshot.worktree,
        tab.sessionId,
        tab.replacesSessionId
      )
  )
  const scopedSnapshot =
    filteredTabs.length === snapshot.tabs.length ? snapshot : { ...snapshot, tabs: filteredTabs }
  return projectAgentSessionTabsSnapshot(scopedSnapshot)
}
