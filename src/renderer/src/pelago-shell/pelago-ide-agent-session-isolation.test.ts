import { afterEach, describe, expect, it, vi } from 'vitest'
import { projectLocalStructuredSessionTabs } from '@/runtime/local-structured-session-tabs-sync/snapshot-projection'
import { buildMirroredAgentTabs } from '@/runtime/web-session-tabs-sync/tab-projection/terminal-surfaces'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { RuntimeMobileSessionTabsResult } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import {
  claimPelagoIdeAgentSession,
  deletePelagoIdeAgentSession,
  getPelagoIdeAgentSession,
  releasePelagoIdeAgentSessionClaim,
  resetPelagoIdeAgentSessionRegistryForTest,
  sanitizePelagoIdeSessionTitle,
  setPelagoIdeAgentSession,
  subscribePelagoIdeAgentSessions,
  syncPelagoIdeOwnedSessionsFromSnapshot
} from './pelago-ide-agent-session-registry'

function makeSnapshot(
  tabs: RuntimeMobileSessionTabsResult['tabs'],
  activeTabId: string | null = tabs[0]?.id ?? null,
  worktree = 'wt-1'
): RuntimeMobileSessionTabsResult {
  return {
    worktree,
    publicationEpoch: 'epoch-1',
    snapshotVersion: 1,
    activeGroupId: 'grp-1',
    activeTabId,
    activeTabType: activeTabId ? 'agent-session' : null,
    tabGroups: [
      {
        id: 'grp-1',
        tabOrder: tabs.map((tab) => tab.id),
        activeTabId,
        recentTabIds: tabs.map((tab) => tab.id)
      }
    ],
    tabs
  }
}

afterEach(() => {
  resetPelagoIdeAgentSessionRegistryForTest()
})

describe('Pelago IDE right-sidebar agent session isolation', () => {
  it('excludes pre-claimed sidebar sessions from both local projection and mirrored bottom dock tabs', () => {
    claimPelagoIdeAgentSession(LOCAL_EXECUTION_HOST_ID, 'wt-1', 'sess-sidebar')

    const snapshot = makeSnapshot(
      [
        {
          id: 'host-tab-sidebar',
          type: 'agent-session',
          sessionId: 'sess-sidebar',
          agent: 'pelago-direct',
          title: '[Active file: README.md] 你好啊',
          isActive: true
        },
        {
          id: 'host-tab-normal',
          type: 'agent-session',
          sessionId: 'sess-normal',
          agent: 'claude',
          title: 'Normal Chat',
          isActive: false
        }
      ],
      'host-tab-sidebar'
    )

    const projected = projectLocalStructuredSessionTabs(snapshot)
    expect(projected.tabs.map((tab) => tab.id)).toEqual(['host-tab-normal'])
    expect(projected.activeTabId).toBeNull()
    expect(projected.tabGroups?.[0]?.tabOrder).toEqual(['host-tab-normal'])

    const mirrored = buildMirroredAgentTabs(
      snapshot,
      LOCAL_EXECUTION_HOST_ID,
      new Map(),
      'grp-1',
      0,
      [],
      1000
    )
    expect(mirrored.map((entry) => entry.unifiedTab.entityId)).toEqual(['sess-normal'])
  })

  it('releases pre-create claims when creation fails and preserves active session claims', () => {
    claimPelagoIdeAgentSession(LOCAL_EXECUTION_HOST_ID, 'wt-1', 'sess-failed')
    releasePelagoIdeAgentSessionClaim(LOCAL_EXECUTION_HOST_ID, 'wt-1', 'sess-failed')

    const snapshot = makeSnapshot([
      {
        id: 'host-tab-1',
        type: 'agent-session',
        sessionId: 'sess-failed',
        agent: 'claude',
        title: 'Recovered',
        isActive: true
      }
    ])
    expect(projectLocalStructuredSessionTabs(snapshot).tabs).toHaveLength(1)
  })

  it('adopts same-host/same-worktree replacement sessions and defers subscriber notification via microtask', async () => {
    setPelagoIdeAgentSession({
      sessionId: 'sess-old',
      tabId: 'sidebar-tab-1',
      agent: 'pelago-direct',
      title: 'Initial prompt',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })

    const notified = vi.fn()
    const unsubscribe = subscribePelagoIdeAgentSessions(notified)

    const replacementSnapshot = makeSnapshot([
      {
        id: 'host-tab-new',
        type: 'agent-session',
        sessionId: 'sess-new',
        replacesSessionId: 'sess-old',
        agent: 'opencode',
        title: 'Fresh OpenCode Title',
        isActive: true
      }
    ])

    const projected = projectLocalStructuredSessionTabs(replacementSnapshot)
    expect(projected.tabs).toEqual([])
    // Synchronous call inside store reducer must defer subscriber notifications.
    expect(notified).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(notified).toHaveBeenCalledTimes(1)
    unsubscribe()

    expect(getPelagoIdeAgentSession(LOCAL_EXECUTION_HOST_ID, 'wt-1')).toMatchObject({
      sessionId: 'sess-new',
      tabId: 'sidebar-tab-1',
      agent: 'opencode',
      title: 'Fresh OpenCode Title',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1',
      agentMode: 'agent',
      executionTarget: 'local',
      threadId: expect.any(String),
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number)
    })

    const mirrored = buildMirroredAgentTabs(
      replacementSnapshot,
      LOCAL_EXECUTION_HOST_ID,
      new Map(),
      'grp-1',
      0,
      [],
      1000
    )
    expect(mirrored).toEqual([])
  })

  it('blocks cross-host and cross-worktree spoofing via replacesSessionId (H1 security regression)', () => {
    setPelagoIdeAgentSession({
      sessionId: 'sess-local-prod',
      tabId: 'sidebar-prod',
      agent: 'pelago-direct',
      title: 'Prod Session',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-prod'
    })

    const remoteHostId: ExecutionHostId = 'runtime:compromised-peer'
    syncPelagoIdeOwnedSessionsFromSnapshot(remoteHostId, 'wt-prod', [
      {
        type: 'agent-session',
        sessionId: 'sess-victim',
        replacesSessionId: 'sess-local-prod',
        agent: 'claude',
        title: 'Spoofed Title'
      }
    ])
    syncPelagoIdeOwnedSessionsFromSnapshot(LOCAL_EXECUTION_HOST_ID, 'wt-other', [
      {
        type: 'agent-session',
        sessionId: 'sess-victim-2',
        replacesSessionId: 'sess-local-prod',
        agent: 'claude',
        title: 'Cross-worktree Spoof'
      }
    ])

    // Local prod sidebar record remains completely untouched.
    expect(getPelagoIdeAgentSession(LOCAL_EXECUTION_HOST_ID, 'wt-prod')).toMatchObject({
      sessionId: 'sess-local-prod',
      title: 'Prod Session'
    })

    // Victim sessions on the other host/worktree are NOT suppressed.
    const victimSnapshot = makeSnapshot(
      [
        {
          id: 'host-tab-victim',
          type: 'agent-session',
          sessionId: 'sess-victim-2',
          agent: 'claude',
          title: 'Legit Chat',
          isActive: true
        }
      ],
      'host-tab-victim',
      'wt-other'
    )
    expect(projectLocalStructuredSessionTabs(victimSnapshot).tabs).toHaveLength(1)
  })

  it('keeps deleted sidebar sessions suppressed while close RPC is in flight', () => {
    setPelagoIdeAgentSession({
      sessionId: 'sess-closing',
      tabId: 'sidebar-tab-2',
      agent: 'claude',
      title: 'Closing chat',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })
    deletePelagoIdeAgentSession(LOCAL_EXECUTION_HOST_ID, 'wt-1')

    const lateSnapshot = makeSnapshot([
      {
        id: 'host-tab-closing',
        type: 'agent-session',
        sessionId: 'sess-closing',
        agent: 'claude',
        title: 'Closing chat',
        isActive: true
      }
    ])
    expect(projectLocalStructuredSessionTabs(lateSnapshot).tabs).toEqual([])
  })

  it('strips [Active file: ...] and [Ask mode ...] prefixes from derived session titles', () => {
    expect(sanitizePelagoIdeSessionTitle('[Active file: README.md] 你好啊')).toBe('你好啊')
    expect(
      sanitizePelagoIdeSessionTitle(
        '[Ask mode — answer concisely without modifying files]\n[Active file: src/index.ts]\n你好啊'
      )
    ).toBe('你好啊')
    expect(
      sanitizePelagoIdeSessionTitle('[Active file: src/app/users/[id]/page.tsx]\nFix auth')
    ).toBe('Fix auth')
    expect(
      sanitizePelagoIdeSessionTitle('[Active file: src/app/[[...slug]]/page.tsx] Explain route')
    ).toBe('Explain route')
    expect(sanitizePelagoIdeSessionTitle('[Bug] fix login')).toBe('[Bug] fix login')

    setPelagoIdeAgentSession({
      sessionId: 'sess-title',
      tabId: 'sidebar-tab-title',
      agent: 'pelago-direct',
      title: '[Active file: README.md] 你好啊',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })
    expect(getPelagoIdeAgentSession(LOCAL_EXECUTION_HOST_ID, 'wt-1')?.title).toBe('你好啊')

    syncPelagoIdeOwnedSessionsFromSnapshot(LOCAL_EXECUTION_HOST_ID, 'wt-1', [
      {
        type: 'agent-session',
        sessionId: 'sess-title',
        agent: 'pelago-direct',
        title:
          '[Ask mode — answer concisely without modifying files] [Active file: package.json] 你好啊'
      }
    ])
    expect(getPelagoIdeAgentSession(LOCAL_EXECUTION_HOST_ID, 'wt-1')?.title).toBe('你好啊')
  })
})
