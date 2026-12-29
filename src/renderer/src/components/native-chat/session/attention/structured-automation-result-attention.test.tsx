// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import {
  chatPaneKey,
  structuredAgentSessionTabId
} from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../../../shared/bot-types'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import {
  automationResultNoteClientMessageId,
  makeAutomationResultNote,
  type AutomationResultNote
} from '../../../../../../shared/bots/bot-automation-result-note'
import type { NotificationDispatchRequest } from '../../../../../../shared/notifications/notification-settings-types'
import type { StructuredAgentSessionTurnCompletionListener } from '@/runtime/native-chat/status/structured-agent-session-turn-completion-feed'
import { isAgentSubjectUnread } from '@/attention/agent-attention-acknowledgement'
import { startOnScreenAttentionScan } from '@/attention/on-screen-attention-scan'
import { createUnreadBadgeCountSelector } from '@/attention/unread/unread-badge-count-selector'
import { buildUnreadBotKeyMap } from '@/pelago-shell/pelago-sidebar-scale-state'
import { StructuredAgentSessionAttentionBridge } from './StructuredAgentSessionAttentionBridge'

const listeners = new Set<StructuredAgentSessionTurnCompletionListener>()
const deliveredRequests: NotificationDispatchRequest[] = []
let mockedBots: Bot[] = []
let windowFocused = true
let presenceConfirmed = true

vi.mock('@/runtime/native-chat/status/structured-agent-session-turn-completion-feed', () => ({
  getStructuredAgentSessionTurnCompletionFeed: () => ({
    activate: () => () => {},
    subscribe: (listener: StructuredAgentSessionTurnCompletionListener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  })
}))

vi.mock('@/attention/agent-attention-notification-delivery', () => ({
  deliverAgentAttentionNotification: (request: NotificationDispatchRequest) => {
    deliveredRequests.push(request)
  },
  readAgentAttentionNotificationSound: () => ({ customSoundId: 'system', customSoundVolume: null })
}))

vi.mock('@/lib/bot-catalog', () => ({
  readBots: () => mockedBots
}))

vi.mock('@/attention/orca-window-foreground-focus', () => ({
  isOrcaWindowForegroundFocused: () => windowFocused
}))

vi.mock('@/attention/agent-auto-ack-presence', () => ({
  createAutoAckPresenceCheck: () => ({ request: () => {}, dispose: () => {} }),
  isPresenceConfirmed: () => presenceConfirmed,
  notePresence: () => {},
  setPresenceGated: () => {}
}))

const BOTS_PROJECT_GROUP_ID = 'pg-bots'
const BOT_FOLDER_ID = 'fw-chief'
const BOT_WORKSPACE_ID = `folder:${BOT_FOLDER_ID}`
const HOME_SESSION_ID = 'home-session-1'
const HOME_TAB_ID = structuredAgentSessionTabId(HOME_SESSION_ID)
const HOME_PANE_KEY = chatPaneKey(HOME_SESSION_ID)

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-chief',
    name: '总助',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'chief',
    folderWorkspaceId: BOT_FOLDER_ID,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: HOME_SESSION_ID,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeFolder(isUnread = false): FolderWorkspace {
  return {
    id: BOT_FOLDER_ID,
    projectGroupId: BOTS_PROJECT_GROUP_ID,
    name: '总助',
    folderPath: '/tmp/chief',
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    isUnread,
    isArchived: false,
    isPinned: false,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1
  } as FolderWorkspace
}

function makeNote(overrides: Partial<AutomationResultNote> = {}): AutomationResultNote {
  return makeAutomationResultNote({
    automationId: 'auto-drinks',
    automationName: '每晚饮品销量汇总',
    botName: '总助',
    runId: 'run-1',
    trigger: 'schedule',
    outcome: 'finished',
    result: '提醒：热美式少了 57%',
    at: 1_700_000_500_000,
    ...overrides
  })
}

function seedHomeChatStatus(at: number, outcome: 'success' | 'failure' = 'success'): void {
  useAppStore.getState().transactAgentStatuses((tx) => {
    tx.apply({
      paneKey: HOME_PANE_KEY,
      payload: {
        state: 'done',
        mainAgent: { state: 'done', outcome, stateStartedAt: at },
        interrupted: false,
        prompt: '',
        agentType: 'pelago-direct',
        lastAssistantMessage: '提醒：热美式少了 57%',
        sessionBoundary: false
      },
      terminalTitle: '总助',
      timing: { updatedAt: at, allowOlderTimestamp: true, stateStartedAt: at },
      routing: { tabId: HOME_TAB_ID, worktreeId: BOT_WORKSPACE_ID },
      metadata: { terminalResumeEligible: false }
    })
  })
}

function emitAutomationResult(note: AutomationResultNote): void {
  seedHomeChatStatus(note.at, note.outcome === 'finished' ? 'success' : 'failure')
  for (const listener of listeners) {
    listener({
      type: 'completion',
      completion: {
        scope: {
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          wslDistro: null,
          workspaceId: BOT_WORKSPACE_ID,
          workspaceKind: 'folder'
        },
        sessionId: HOME_SESSION_ID,
        turnId: automationResultNoteClientMessageId(note.runId),
        outcome: note.outcome === 'finished' ? 'success' : 'failure',
        completedAt: note.at,
        reason: 'turn-end',
        automationResult: note
      }
    })
  }
}

function setupStore(opts: {
  activeView?: string
  activeWorktreeId?: string | null
  folderUnread?: boolean
  ackedAt?: number
  bot?: Bot | null
  selectedAutomationId?: string | null
  navHistory?: unknown[]
} = {}): void {
  mockedBots = opts.bot === null ? [] : [opts.bot ?? makeBot()]
  const homeTab = makeStructuredChatTab({
    id: HOME_TAB_ID,
    entityId: HOME_SESSION_ID,
    worktreeId: BOT_WORKSPACE_ID,
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    label: '总助'
  })
  const activeWorktreeId =
    opts.activeWorktreeId !== undefined ? opts.activeWorktreeId : 'folder:other-workspace'
  useAppStore.setState({
    activeView: (opts.activeView ?? 'terminal') as never,
    activeWorktreeId,
    activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
    selectedAutomationId: opts.selectedAutomationId ?? null,
    worktreeNavHistory: (opts.navHistory ?? []) as never,
    worktreeNavHistoryIndex: opts.navHistory ? opts.navHistory.length - 1 : -1,
    folderWorkspaces: [makeFolder(opts.folderUnread ?? false)],
    worktreesByRepo: {},
    projectGroups: [
      {
        id: BOTS_PROJECT_GROUP_ID,
        name: 'Bots',
        parentPath: '/tmp/bots',
        createdFrom: 'manual',
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        createdAt: 1,
        updatedAt: 1
      } as never
    ],
    unifiedTabsByWorktree: {
      [BOT_WORKSPACE_ID]: [homeTab]
    },
    groupsByWorktree: {
      [BOT_WORKSPACE_ID]: [
        { id: 'group-1', worktreeId: BOT_WORKSPACE_ID, activeTabId: HOME_TAB_ID, tabOrder: [HOME_TAB_ID] }
      ]
    },
    activeGroupIdByWorktree: {
      [BOT_WORKSPACE_ID]: 'group-1'
    },
    acknowledgedAgentsByPaneKey: opts.ackedAt !== undefined ? { [HOME_PANE_KEY]: opts.ackedAt } : {},
    unreadAgentCompletionPanes: {},
    unreadTerminalTabs: {},
    unreadTerminalPanes: {},
    workspaceUnreadRaisedByMarkers: {},
    workspacesMarkedUnreadByUser: {},
    notificationsMutedByWorktree: {},
    updateFolderWorkspace: vi.fn(async () => {}) as never
  })
  useAppStore.getState().removeAgentStatus(HOME_PANE_KEY)
}

beforeEach(() => {
  listeners.clear()
  deliveredRequests.length = 0
  windowFocused = true
  presenceConfirmed = true
})

afterEach(() => {
  cleanup()
})

describe('automation-result unread & desktop notification attention flow', () => {
  it('marks unread across sidebar, chat list, home/dashboard, and dock badge, then clears when Home Chat opens', () => {
    const priorAt = 1_700_000_100_000
    setupStore({ activeView: 'ztc-dashboard', activeWorktreeId: null, ackedAt: priorAt })
    render(<StructuredAgentSessionAttentionBridge />)

    const note = makeNote({ at: 1_700_000_500_000 })
    act(() => emitAutomationResult(note))

    const afterArrival = useAppStore.getState()
    // 1. Sidebar employee (PelagoCompanySidebar -> buildUnreadBotKeyMap)
    const unreadMap = buildUnreadBotKeyMap(mockedBots, afterArrival.folderWorkspaces)
    expect([...unreadMap.values()]).toEqual([true])
    expect(afterArrival.folderWorkspaces[0]?.isUnread).toBe(true)
    // 2. Dock badge (UnreadDockBadgeSync -> createUnreadBadgeCountSelector)
    expect(createUnreadBadgeCountSelector()(afterArrival)).toBe(1)
    // 3. Chat list & Home/Dashboard (acknowledgedAgentsByPaneKey < stateStartedAt)
    expect(
      isAgentSubjectUnread(
        {
          liveTurns: afterArrival.agentStatusByPaneKey,
          acknowledgedTurnStartedAt: afterArrival.acknowledgedAgentsByPaneKey
        },
        HOME_PANE_KEY
      )
    ).toBe(true)
    // 4. Desktop notification dispatched with Home Chat click target and automationResult metadata
    expect(deliveredRequests).toHaveLength(1)
    expect(deliveredRequests[0]).toMatchObject({
      source: 'agent-task-complete',
      surface: 'agent-session',
      worktreeId: BOT_WORKSPACE_ID,
      paneKey: HOME_PANE_KEY,
      automationResult: {
        automationId: 'auto-drinks',
        automationName: '每晚饮品销量汇总',
        botName: '总助',
        outcome: 'finished',
        result: '提醒：热美式少了 57%'
      }
    })

    // Owner opens Home Chat -> on-screen attention scan clears unread everywhere.
    const stopScan = startOnScreenAttentionScan(useAppStore, {
      readDesktopAway: null,
      subscribeStructuredViews: () => () => {},
      subscribePresenceSignals: () => () => {}
    })
    try {
      act(() => {
        useAppStore.setState({
          activeView: 'terminal',
          activeWorktreeId: BOT_WORKSPACE_ID
        })
      })
      const afterOpen = useAppStore.getState()
      expect(afterOpen.folderWorkspaces[0]?.isUnread).toBe(false)
      expect(createUnreadBadgeCountSelector()(afterOpen)).toBe(0)
      expect(
        isAgentSubjectUnread(
          {
            liveTurns: afterOpen.agentStatusByPaneKey,
            acknowledgedTurnStartedAt: afterOpen.acknowledgedAgentsByPaneKey
          },
          HOME_PANE_KEY
        )
      ).toBe(false)
    } finally {
      stopScan()
    }
  })

  it('does not mark unread or send notification when owner is actively viewing Home Chat', () => {
    setupStore({ activeView: 'terminal', activeWorktreeId: BOT_WORKSPACE_ID })
    render(<StructuredAgentSessionAttentionBridge />)

    act(() => emitAutomationResult(makeNote()))

    const state = useAppStore.getState()
    expect(state.folderWorkspaces[0]?.isUnread).toBe(false)
    expect(state.unreadAgentCompletionPanes[HOME_PANE_KEY]).toBeUndefined()
    expect(deliveredRequests).toHaveLength(0)
  })

  it('keeps unseen automation results unread after an app restart until opened', () => {
    // Simulate state restored from disk after restart: persisted folder.isUnread,
    // persisted acknowledgedAt < restored statusStartedAt from savedStructuredAgentSessionStatus.
    const arrivalAt = 1_700_000_500_000
    setupStore({
      activeView: 'ztc-dashboard',
      activeWorktreeId: null,
      folderUnread: true,
      ackedAt: arrivalAt - 60_000
    })
    seedHomeChatStatus(arrivalAt, 'success')

    const restored = useAppStore.getState()
    expect(restored.folderWorkspaces[0]?.isUnread).toBe(true)
    expect(createUnreadBadgeCountSelector()(restored)).toBe(1)
    expect(
      isAgentSubjectUnread(
        {
          liveTurns: restored.agentStatusByPaneKey,
          acknowledgedTurnStartedAt: restored.acknowledgedAgentsByPaneKey
        },
        HOME_PANE_KEY
      )
    ).toBe(true)
  })

  it('suppresses manual Run now when actively viewing that automation page, but notifies when viewing elsewhere', () => {
    setupStore({
      activeView: 'automations',
      activeWorktreeId: null,
      selectedAutomationId: 'auto-drinks',
      navHistory: [
        { kind: 'automations-page', location: { page: 'detail', automationId: 'auto-drinks' } }
      ]
    })
    render(<StructuredAgentSessionAttentionBridge />)

    act(() => emitAutomationResult(makeNote({ runId: 'manual-1', manual: true })))
    expect(useAppStore.getState().folderWorkspaces[0]?.isUnread).toBe(false)
    expect(deliveredRequests).toHaveLength(0)

    // Viewing a different automation notifies normally.
    act(() => {
      useAppStore.setState({
        selectedAutomationId: 'other-auto',
        worktreeNavHistory: [
          { kind: 'automations-page', location: { page: 'detail', automationId: 'other-auto' } }
        ] as never,
        worktreeNavHistoryIndex: 0
      })
      emitAutomationResult(makeNote({ runId: 'manual-2', manual: true, at: 1_700_000_600_000 }))
    })
    expect(useAppStore.getState().folderWorkspaces[0]?.isUnread).toBe(true)
    expect(deliveredRequests).toHaveLength(1)
  })

  it('notifies failed runs, honors per-bot notification switches, and handles paused or deleted bots cleanly', () => {
    // Failed run (couldNotFinish)
    setupStore({ activeView: 'ztc-dashboard', activeWorktreeId: null })
    render(<StructuredAgentSessionAttentionBridge />)
    act(() =>
      emitAutomationResult(
        makeNote({ runId: 'fail-1', outcome: 'couldNotFinish', result: '权限不足' })
      )
    )
    expect(useAppStore.getState().folderWorkspaces[0]?.isUnread).toBe(true)
    expect(deliveredRequests).toHaveLength(1)
    expect(deliveredRequests[0]?.automationResult).toMatchObject({
      outcome: 'couldNotFinish',
      result: '权限不足'
    })

    // Per-bot switch off -> silenced
    deliveredRequests.length = 0
    setupStore({
      activeView: 'ztc-dashboard',
      activeWorktreeId: null,
      bot: makeBot({ notifications: { needsPermission: true, taskComplete: false, couldNotFinish: true } })
    })
    act(() => emitAutomationResult(makeNote({ runId: 'off-1', outcome: 'finished' })))
    expect(deliveredRequests).toHaveLength(0)

    // Paused bot -> silent and no error
    setupStore({
      activeView: 'ztc-dashboard',
      activeWorktreeId: null,
      bot: makeBot({ paused: true })
    })
    act(() => emitAutomationResult(makeNote({ runId: 'paused-1' })))
    expect(useAppStore.getState().folderWorkspaces[0]?.isUnread).toBe(false)
    expect(deliveredRequests).toHaveLength(0)

    // Deleted bot (no tab, no bot entry) -> no error
    setupStore({ activeView: 'ztc-dashboard', activeWorktreeId: null, bot: null })
    useAppStore.setState({ unifiedTabsByWorktree: {} })
    expect(() => act(() => emitAutomationResult(makeNote({ runId: 'deleted-1' })))).not.toThrow()
    expect(deliveredRequests).toHaveLength(0)
  })

  it('marks unread for every rapid repeat result even within the 10-minute notification cooldown window', () => {
    const firstAt = 1_700_000_500_000
    setupStore({ activeView: 'ztc-dashboard', activeWorktreeId: null, ackedAt: firstAt - 60_000 })
    render(<StructuredAgentSessionAttentionBridge />)

    act(() => emitAutomationResult(makeNote({ runId: 'burst-1', at: firstAt })))
    expect(useAppStore.getState().folderWorkspaces[0]?.isUnread).toBe(true)

    // User acknowledges first result, then a second result for the same automation arrives 2 min later.
    act(() => {
      useAppStore.setState({
        folderWorkspaces: [makeFolder(false)],
        acknowledgedAgentsByPaneKey: { [HOME_PANE_KEY]: firstAt },
        unreadAgentCompletionPanes: {}
      })
      emitAutomationResult(makeNote({ runId: 'burst-2', at: firstAt + 2 * 60_000 }))
    })
    expect(useAppStore.getState().folderWorkspaces[0]?.isUnread).toBe(true)
    expect(createUnreadBadgeCountSelector()(useAppStore.getState())).toBe(1)
  })
})
