import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../shared/execution-host/execution-host'
import {
  automationResultNoteBody,
  automationResultNoteClientMessageId,
  makeAutomationResultNote,
  type AutomationResultNote
} from '../../shared/bots/bot-automation-result-note'
import { AUTOMATION_RESULT_NOTIFICATION_COOLDOWN_MS } from '../../shared/bots/bot-automation-result-notification'
import type { AgentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionTurnCompletionEvent } from '../../shared/agent-session/view/agent-session-turn-completion-wire'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { latestStructuredAgentSessionRequest } from '../../shared/agent-session/requests/structured-agent-session-latest-request'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import type { NotificationSettings } from '../../shared/notifications/notification-settings-types'
import pelagoEn from '../../shared/i18n/pelago-en.json'
import pelagoZh from '../../shared/i18n/pelago-zh.json'
import pelagoZhHant from '../../shared/i18n/pelago-zh-Hant.json'
import Database from '../sqlite/sync-database'
import { JOURNAL_DOMAIN_SCHEMA_001 } from '../native-chat/agent-session-journal/database/journal-domain-schema-001'
import { journalItemStatusMetadata } from '../native-chat/agent-session-journal/journal-item-status-metadata'
import { JournalSqlScope } from '../native-chat/agent-session-journal/journal-sql-scope'
import { JournalSqlStatusContext } from '../native-chat/agent-session-journal/journal-sql-status-context'
import { readJournalSqlStatusState } from '../native-chat/agent-session-journal/journal-sql-status-state'
import { AGENT_SESSION_ITEM_WIRE_VERSION } from '../native-chat/agent-session-wire/publication/history/agent-session-item-presentation-contract'
import {
  StructuredAgentSessionSavedStatus,
  savedStructuredAgentSessionStatus
} from '../native-chat/agent-session-wire/observations/structured-agent-session-saved-status'
import { StructuredAgentSessionTurnCompletionFeed } from '../native-chat/agent-session-wire/observations/structured-agent-session-turn-completion-feed'
import { createNotificationDeliveryService } from '../notifications/notification-delivery-service'
import { buildNotificationOptions } from '../ipc/notifications/notification-options'
import {
  createStructuredAttentionMobileDelivery,
  isStructuredAttentionMuted
} from '../runtime/agent-session/lifecycle/structured-agent-session-mobile-attention'
import { deliverBotRunResult, type BotRunDeliveryDependencies, type BotRunResult } from './bot-run-results'
import { botAutomationSessions } from './bot-automation-sessions'
import {
  isQuietAutomationRunSession,
  resetQuietAutomationRunSessionsForTests
} from './bot-quiet-automation-runs'
import { runtimeNoteToChat } from './bot-run-result-note'

afterEach(() => {
  resetQuietAutomationRunSessionsForTests()
  vi.restoreAllMocks()
})

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-chief',
    name: '总助',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'chief',
    folderWorkspaceId: 'fw-chief',
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'home-session-1',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeNote(overrides: Partial<AutomationResultNote> = {}): AutomationResultNote {
  return makeAutomationResultNote({
    automationId: 'auto-drinks',
    automationName: '每晚饮品销量汇总',
    botName: '总助',
    runId: 'run-1',
    trigger: 'schedule',
    outcome: 'finished',
    result: '| 饮品 | 今日 | 昨日 |\n|---|---|---|\n| 热美式 | 30 | 70 |\n\n提醒：热美式少了 57%',
    at: 1_700_000_000_000,
    ...overrides
  })
}

function createJournalDb() {
  const db = new Database(':memory:')
  db.exec(JOURNAL_DOMAIN_SCHEMA_001)
  let sequence = 0
  const insert = db.prepare(`INSERT INTO journal_items(
    session_id, epoch, item_id, ordinal, revision, sequence, sequence_index, owner_fence,
    root, kind, message_role, command_entry, lifecycle_state, assistant_prose, turn_scope_kind,
    turn_id, turn_item_id, wire_version, payload_json
  ) VALUES('home-session-1','epoch',?,?,1,?,0,1,1,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(session_id, epoch, item_id) DO UPDATE SET
    revision=journal_items.revision+1, payload_json=excluded.payload_json`)
  const upsertState = db.prepare(`INSERT INTO journal_chat_state(
    session_id, workspace_id, epoch, last_sequence, highest_fence, last_activity_at
  ) VALUES('home-session-1','folder:fw-chief','epoch',?,1,?)
  ON CONFLICT(session_id) DO UPDATE SET
    last_sequence=excluded.last_sequence, last_activity_at=excluded.last_activity_at`)
  upsertState.run(0, 0)

  const add = (
    itemId: string,
    body: AgentJournalItemBody,
    opts: { observedAt?: number; turnItemId?: string | null; turnScope?: AgentJournalRenderItem['turnScope'] } = {}
  ) => {
    sequence += 1
    const item: AgentJournalRenderItem = {
      itemId,
      sequence,
      revision: 1,
      observedAt: opts.observedAt ?? 1_700_000_000_000,
      body,
      turnScope: opts.turnScope ?? { kind: 'thread' }
    }
    insert.run(
      itemId,
      sequence,
      sequence,
      body.kind,
      ...journalItemStatusMetadata(item),
      body.kind === 'turn' ? body.turnId : null,
      opts.turnItemId ?? null,
      AGENT_SESSION_ITEM_WIRE_VERSION,
      JSON.stringify(item)
    )
    upsertState.run(sequence, item.observedAt)
    return { itemId, sequence }
  }

  const readState = () =>
    readJournalSqlStatusState(
      new JournalSqlStatusContext(new JournalSqlScope(db, 'home-session-1', 'epoch')),
      1,
      undefined,
      true
    )

  return { db, add, readState, currentSequence: () => sequence }
}

function lookupLocaleKey(catalog: Record<string, unknown>, key: string): string {
  const value = key.split('.').reduce<unknown>((cur, part) => {
    if (cur && typeof cur === 'object' && part in cur) {
      return (cur as Record<string, unknown>)[part]
    }
    return undefined
  }, catalog)
  if (typeof value !== 'string') {
    throw new Error(`Missing locale key: ${key}`)
  }
  return value
}

function makeSettings(overrides: Partial<NotificationSettings> = {}): NotificationSettings {
  return {
    enabled: true,
    agentTaskComplete: true,
    agentNeedsInput: true,
    terminalBell: false,
    suppressWhenFocused: false,
    customSoundId: 'system',
    customSoundPath: null,
    customSoundVolume: 1,
    mutedNotificationSourceIds: [],
    notifyHiddenWorkspaces: true,
    dockUnreadBadge: true,
    ...overrides
  }
}

describe('SQL journal status, saved-status restart persistence, and TurnCompletionFeed', () => {
  it.each<BotAgent>(['pelago-direct', 'claude', 'codex'])(
    'projects automation-result notes, persists lastTurn across restart, and emits one completion edge for %s',
    async (provider) => {
      const harness = createJournalDb()
      try {
        const note1 = makeNote({ runId: 'run-a', at: 1_700_000_100_000 })
        const note1Id = agentJournalItemKey({
          provider: 'orca',
          clientMessageId: automationResultNoteClientMessageId(note1.runId)
        })

        // Baseline feed while Home Chat is empty.
        let cursorSeq = 0
        const events: AgentSessionTurnCompletionEvent[] = []
        const location = {
          executionHostId: LOCAL_EXECUTION_HOST_ID as ExecutionHostId,
          wslDistro: null,
          workspaceId: 'folder:fw-chief',
          workspaceKind: 'folder' as const
        }
        const feed = new StructuredAgentSessionTurnCompletionFeed({
          sessions: new Map([
            [
              'home-session-1',
              { journal: { cursor: () => ({ epoch: 'epoch', sequence: cursorSeq }) }, params: { location } }
            ]
          ]),
          now: () => note1.at,
          readStatusState: async () => harness.readState(),
          readChildWork: () => undefined
        })
        feed.subscribe({ id: 'test-sub', emit: (ev) => events.push(ev) })

        // Cold open baseline before any note.
        feed.observeProjection(
          'home-session-1',
          { epoch: 'epoch', sequence: 0, state: harness.readState() },
          { historical: true }
        )
        expect(events).toHaveLength(0)

        // Automation result arrives on an empty Home Chat.
        harness.add(note1Id, automationResultNoteBody(note1), { observedAt: note1.at })
        cursorSeq = harness.currentSequence()
        const state1 = harness.readState()
        expect(state1.summary.status).toBe('idle')
        expect(state1.summary.turnOutcome).toBe('success')
        expect(state1.summary.statusStartedAt).toBe(note1.at)
        expect(state1.summary.lastAssistantMessage).toContain('提醒：热美式少了 57%')
        expect(state1.latestRequest).toMatchObject({
          kind: 'automation-result',
          id: note1Id,
          settledAt: note1.at
        })

        // Feed emits exactly one completion edge carrying automationResult.
        feed.observeProjection('home-session-1', {
          epoch: 'epoch',
          sequence: cursorSeq,
          state: state1
        })
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
          type: 'completion',
          completion: {
            sessionId: 'home-session-1',
            turnId: note1Id,
            outcome: 'success',
            automationResult: note1
          }
        })

        // In-place readWith revision must NOT re-emit a second completion edge.
        harness.add(note1Id, automationResultNoteBody({ ...note1, readWith: 'user-msg-1' }), {
          observedAt: note1.at + 5_000
        })
        cursorSeq = harness.currentSequence()
        feed.observeProjection('home-session-1', {
          epoch: 'epoch',
          sequence: cursorSeq,
          state: harness.readState()
        })
        expect(events).toHaveLength(1)

        // Persist lastTurn via StructuredAgentSessionSavedStatus and verify restart hydration.
        let savedRecord: AgentSessionConversationView = {
          sessionId: 'home-session-1',
          provider,
          location,
          createdAt: 1,
          updatedAt: 1,
          currentFence: 1,
          providerHandleChain: []
        } as unknown as AgentSessionConversationView
        const savedStatus = new StructuredAgentSessionSavedStatus(() => ({
          store: {
            getRecord: () => savedRecord,
            updateRecord: async (_id, patch) => {
              if (patch.kind === 'last-turn') {
                savedRecord = { ...savedRecord, lastTurn: patch.lastTurn }
              }
            }
          } as never,
          logger: { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() } as never
        }))
        savedStatus.observe({
          sessionId: 'home-session-1',
          workspaceId: 'folder:fw-chief',
          agent: provider,
          runtimePermission: null,
          updatedAt: note1.at,
          ...state1.summary
        })
        await savedStatus.drain()

        // After app restart, savedStructuredAgentSessionStatus re-seeds statusStartedAt = note1.at
        // so unread comparisons against persisted acknowledgedAgentsByPaneKey stay unread.
        const restored = savedStructuredAgentSessionStatus(savedRecord)
        expect(restored.status).toBe('idle')
        expect(restored.turnOutcome).toBe('success')
        expect(restored.statusStartedAt).toBe(note1.at)
        expect(restored.lastAssistantMessage).toContain('提醒：热美式少了 57%')
      } finally {
        harness.db.close()
      }
    }
  )

  it('still tells that a turn ended when a result came while it ran, and tells of a result that came after it', () => {
    const harness = createJournalDb()
    try {
      const at = 1_700_000_100_000
      const turn = (state: 'running' | 'completed', completedAt?: number): AgentJournalItemBody =>
        ({
          kind: 'turn',
          turnId: 'turn-1',
          state,
          startedAt: at - 60_000,
          ...(completedAt ? { completedAt, outcome: 'success' } : {})
        }) as AgentJournalItemBody
      const arrive = (runId: string, when: number) => {
        const note = makeNote({ runId, at: when })
        harness.add(
          agentJournalItemKey({
            provider: 'orca',
            clientMessageId: automationResultNoteClientMessageId(runId)
          }),
          automationResultNoteBody(note),
          { observedAt: when }
        )
      }
      const bothReads = () => {
        const items = harness.db
          .prepare('SELECT payload_json FROM journal_items ORDER BY ordinal')
          .all()
          .map((row) => JSON.parse(String(row.payload_json)) as AgentJournalRenderItem)
        return [harness.readState().latestRequest, latestStructuredAgentSessionRequest(items, [])]
      }

      harness.add('turn-row', turn('running'), { observedAt: at - 60_000 })
      arrive('run-mid', at)
      for (const request of bothReads()) {
        expect(request).toMatchObject({ kind: 'turn', id: 'turn-1', turnState: 'running' })
      }
      harness.add('turn-row', turn('completed', at + 30_000), { observedAt: at + 30_000 })
      for (const request of bothReads()) {
        expect(request).toMatchObject({ kind: 'turn', id: 'turn-1', outcome: 'success' })
      }
      arrive('run-after', at + 90_000)
      for (const request of bothReads()) {
        expect(request).toMatchObject({ kind: 'automation-result', settledAt: at + 90_000 })
      }
    } finally {
      harness.db.close()
    }
  })

  it('keeps quiet/stopped notes silent in SQL status projection while still projecting couldNotFinish', () => {
    const harness = createJournalDb()
    try {
      const quiet = makeNote({ runId: 'r-quiet', result: 'NO_REPLY', at: 1_700_000_100_000 })
      harness.add(
        agentJournalItemKey({
          provider: 'orca',
          clientMessageId: automationResultNoteClientMessageId(quiet.runId)
        }),
        automationResultNoteBody(quiet),
        { observedAt: quiet.at }
      )
      expect(harness.readState().summary.status).toBeNull()

      const failed = makeNote({
        runId: 'r-fail',
        outcome: 'couldNotFinish',
        result: 'Network connection reset',
        at: 1_700_000_200_000
      })
      harness.add(
        agentJournalItemKey({
          provider: 'orca',
          clientMessageId: automationResultNoteClientMessageId(failed.runId)
        }),
        automationResultNoteBody(failed),
        { observedAt: failed.at }
      )
      const state = harness.readState()
      expect(state.summary.status).toBe('idle')
      expect(state.summary.turnOutcome).toBe('failure')
      expect(state.summary.statusStartedAt).toBe(failed.at)
      expect(state.turnFailure).toBeUndefined()
    } finally {
      harness.db.close()
    }
  })
})

describe('deliverBotRunResult, quiet background runs, and deleted-bot safety', () => {
  function makeDeps(overrides: Partial<BotRunDeliveryDependencies> = {}) {
    const notes: AutomationResultNote[] = []
    const notices: unknown[] = []
    const sentToChat: string[] = []
    const deps: BotRunDeliveryDependencies = {
      noteToChat: vi.fn(async (_bot, note) => {
        notes.push(note)
      }),
      sendToChat: vi.fn(async (_bot, text) => {
        sentToChat.push(text)
      }),
      postAsBot: vi.fn(() => null),
      cloudSignedOut: () => false,
      noteToRun: vi.fn(async () => {}),
      replyInThread: vi.fn(() => null),
      turnForOf: vi.fn(async () => ({ kind: 'owner' }) as never),
      notify: vi.fn((notice) => {
        notices.push(notice)
      }),
      ...overrides
    }
    return { deps, notes, notices, sentToChat }
  }

  function makeResult(overrides: Partial<BotRunResult> = {}): BotRunResult {
    return {
      automation: {
        id: 'auto-1',
        name: '饮品盘点',
        dtstart: Date.UTC(2026, 0, 1, 21, 0, 0),
        bot: { botId: 'bot-chief', runsIn: 'new', resultsTo: 'chat' }
      },
      run: { id: 'run-1', trigger: 'scheduled' },
      bot: makeBot(),
      target: { runsIn: 'new', resultsTo: 'chat', letBotReact: false },
      sessionId: 'bg-run-session',
      ended: { outcome: 'success', message: '提醒：热美式少了 57%' },
      ...overrides
    }
  }

  it('writes couldNotFinish note with failure reason without double-notifying via notifyBotCouldNotFinish', async () => {
    const { deps, notes, notices } = makeDeps()
    const res = await deliverBotRunResult(
      deps,
      makeResult({ ended: { outcome: 'failure', message: '', error: 'API quota exceeded' } })
    )
    expect(res.status).toBe('dispatch_failed')
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({
      outcome: 'couldNotFinish',
      result: 'API quota exceeded'
    })
    expect(notices).toHaveLength(0)
  })

  it('stamps manual: true for manual Run now and stopped: true for cancellation', async () => {
    const { deps, notes } = makeDeps()
    await deliverBotRunResult(deps, makeResult({ run: { id: 'r-manual', trigger: 'manual' } }))
    await deliverBotRunResult(
      deps,
      makeResult({
        run: { id: 'r-stop', trigger: 'scheduled' },
        ended: { outcome: 'cancellation', message: '' }
      })
    )
    expect(notes[0]?.manual).toBe(true)
    expect(notes[1]?.stopped).toBe(true)
  })

  it('skips note and notification on NO_REPLY or empty result, and leaves letBotReact / channel untouched', async () => {
    const { deps, notes, sentToChat } = makeDeps()
    await deliverBotRunResult(
      deps,
      makeResult({ ended: { outcome: 'success', message: 'NO_REPLY' } })
    )
    expect(notes).toHaveLength(0)

    // letBotReact: true sends to Home Chat for the bot to reply instead of writing a note.
    await deliverBotRunResult(
      deps,
      makeResult({ target: { runsIn: 'new', resultsTo: 'chat', letBotReact: true } })
    )
    expect(notes).toHaveLength(0)
    expect(sentToChat).toHaveLength(1)

    // resultsTo: 'none' writes neither note nor chat message.
    await deliverBotRunResult(
      deps,
      makeResult({ target: { runsIn: 'new', resultsTo: 'none', letBotReact: false } })
    )
    expect(notes).toHaveLength(0)
    expect(sentToChat).toHaveLength(1)

    // resultsTo: { channel } posts only to the channel without writing a Home Chat note.
    const channelDeps = makeDeps({
      postAsBot: vi.fn(async () => ({ ok: true as const, value: { notices: [] } }))
    })
    await deliverBotRunResult(
      channelDeps.deps,
      makeResult({
        target: { runsIn: 'new', resultsTo: { channel: 'ch-ops' }, letBotReact: false }
      })
    )
    expect(channelDeps.notes).toHaveLength(0)
    expect(channelDeps.deps.postAsBot).toHaveBeenCalledTimes(1)
  })

  it('silences background run session when quietTurnEnd is set and skips deleted bots without throwing', async () => {
    const sessions = botAutomationSessions({
      chats: { sendToChat: vi.fn(), sendToSession: vi.fn() },
      chatTakingMail: vi.fn(async () => null),
      startSession: vi.fn(async (_bot, _title, _msg, _actsFor, sessionId) => sessionId ?? 'sid-1'),
      sendToGroupRoom: vi.fn()
    })
    const quietSend = await sessions.startConversation(makeBot(), {
      text: 'run prompt',
      title: 'Run',
      actsFor: { actsFor: [{ kind: 'owner' }] },
      quietTurnEnd: true
    })
    expect(isQuietAutomationRunSession(quietSend.sessionId)).toBe(true)

    const loudSend = await sessions.startConversation(makeBot(), {
      text: 'run prompt',
      title: 'Run',
      actsFor: { actsFor: [{ kind: 'owner' }] }
    })
    expect(isQuietAutomationRunSession(loudSend.sessionId)).toBe(false)

    // Deleted bot: runtimeNoteToChat exits cleanly with zero errors.
    const fakeRuntime = { bots: { list: () => [] } } as never
    const noteToChat = runtimeNoteToChat(fakeRuntime, { ensure: vi.fn() } as never)
    await expect(noteToChat(makeBot(), makeNote())).resolves.toBeUndefined()
  })
})

describe('desktop notification delivery, 10-minute cooldown, toggles, and 3-locale copy', () => {
  it('formats title & body in en, zh, and zh-Hant for finished and couldNotFinish runs', () => {
    const locales = [
      ['en', pelagoEn],
      ['zh', pelagoZh],
      ['zh-Hant', pelagoZhHant]
    ] as const
    const finishedReq = {
      source: 'agent-task-complete' as const,
      automationResult: {
        automationId: 'auto-drinks',
        automationName: '饮品汇总',
        botName: '总助',
        outcome: 'finished' as const,
        result: '| 饮品 | 销量 |\n|---|---|\n| 拿铁 | 120 |\n提醒：热美式少了 57%'
      }
    }
    const failedReq = {
      source: 'agent-task-complete' as const,
      automationResult: {
        automationId: 'auto-drinks',
        automationName: '饮品汇总',
        botName: '总助',
        outcome: 'couldNotFinish' as const,
        result: '工具调用超时'
      }
    }

    for (const [lang, catalog] of locales) {
      const translate = (key: string) => lookupLocaleKey(catalog as Record<string, unknown>, key)
      const ok = buildNotificationOptions(finishedReq, translate)
      expect(ok.title).toBe('总助 · 饮品汇总')
      expect(ok.body).toContain('提醒：热美式少了 57%')
      expect(ok.body).not.toContain('|')

      const fail = buildNotificationOptions(failedReq, translate)
      expect(fail.title).toBe('总助 · 饮品汇总')
      if (lang === 'en') {
        expect(fail.body).toBe("Couldn't finish: 工具调用超时")
      } else if (lang === 'zh') {
        expect(fail.body).toBe('没能完成：工具调用超时')
      } else {
        expect(fail.body).toBe('未能完成：工具调用超时')
      }
    }
  })

  it('respects global notification switches and enforces 10-minute cooldown per automation', async () => {
    let now = 1_000_000
    let settings = makeSettings()
    const delivered: { title: string; body: string; paneKey?: string }[] = []
    const service = createNotificationDeliveryService({
      readNotificationSettings: () => settings,
      findActiveWindow: () => null,
      isWindowVisible: () => false,
      setTrayAttention: vi.fn(),
      isNotificationSupported: () => true,
      dispatchMobileNotification: null,
      readAuthorizationStatus: async () => 'authorized',
      recordDeliveryOutcome: vi.fn(),
      deliverNative: (req, opts) => {
        delivered.push({ title: opts.title, body: opts.body, paneKey: req.paneKey })
        return { delivered: true }
      },
      platform: 'win32',
      now: () => now
    })

    const req = (automationId: string, runId: string) => ({
      source: 'agent-task-complete' as const,
      surface: 'agent-session' as const,
      worktreeId: 'folder:fw-chief',
      paneKey: chatPaneKey('home-session-1'),
      notificationId: `agent-attention:home:${runId}`,
      attentionKey: `agent-attention:home:${runId}`,
      agentState: 'done' as const,
      agentTurnOutcome: 'success' as const,
      automationResult: {
        automationId,
        automationName: '价格监控',
        botName: '总助',
        outcome: 'finished' as const,
        result: `提醒：事件 ${runId}`
      }
    })

    // Toggle off -> suppressed and does not consume the 10-minute window.
    settings = makeSettings({ agentTaskComplete: false })
    expect(await service.dispatch(req('auto-A', 'r0'))).toEqual({
      delivered: false,
      reason: 'source-disabled'
    })
    expect(delivered).toHaveLength(0)

    // Turn back on -> 1st result delivers immediately.
    settings = makeSettings({ agentTaskComplete: true })
    expect(await service.dispatch(req('auto-A', 'r1'))).toEqual({ delivered: true })
    expect(delivered).toHaveLength(1)
    expect(delivered[0]?.paneKey).toBe(chatPaneKey('home-session-1'))

    // 2nd result within 10 minutes for same automation -> throttled.
    now += 2 * 60 * 1000
    expect(await service.dispatch(req('auto-A', 'r2'))).toEqual({
      delivered: false,
      reason: 'cooldown'
    })
    expect(delivered).toHaveLength(1)

    // Different automation within the same 10 minutes -> delivers independently.
    expect(await service.dispatch(req('auto-B', 'r3'))).toEqual({ delivered: true })
    expect(delivered).toHaveLength(2)

    // After 10 minutes -> automation A notifies again.
    now = 1_000_000 + AUTOMATION_RESULT_NOTIFICATION_COOLDOWN_MS
    expect(await service.dispatch(req('auto-A', 'r4'))).toEqual({ delivered: true })
    expect(delivered).toHaveLength(3)

    // Master notifications switch off -> blocked.
    settings = makeSettings({ enabled: false })
    now += AUTOMATION_RESULT_NOTIFICATION_COOLDOWN_MS
    expect(await service.dispatch(req('auto-A', 'r5'))).toEqual({
      delivered: false,
      reason: 'disabled'
    })
    expect(delivered).toHaveLength(3)
  })

  it('silences paused bots and applies 10-minute cooldown on host mobile push', () => {
    const scope = {
      executionHostId: LOCAL_EXECUTION_HOST_ID as ExecutionHostId,
      wslDistro: null,
      workspaceId: 'folder:fw-chief',
      workspaceKind: 'folder' as const
    }
    expect(
      isStructuredAttentionMuted(
        { isWorkspaceMuted: () => false, bots: () => [makeBot({ paused: true })] },
        scope,
        { agentState: 'done', outcome: 'success' },
        { automationResult: true }
      )
    ).toBe(true)

    let now = 2_000_000
    const pushes: unknown[] = []
    const mobile = createStructuredAttentionMobileDelivery({
      readNotificationSettings: () => makeSettings(),
      readWorkspaceLabels: () => ({ worktreeLabel: '总助' }),
      isMuted: () => false,
      readOrchestration: () => undefined,
      dispatch: (ev) => pushes.push(ev),
      reconcile: vi.fn(),
      now: () => now
    })
    const makeEdge = (runId: string) => ({
      type: 'completion' as const,
      completion: {
        scope,
        sessionId: 'home-session-1',
        turnId: `orca:automation-result%3A${runId}`,
        outcome: 'success' as const,
        completedAt: now,
        automationResult: makeNote({ runId })
      }
    })
    mobile.deliver(makeEdge('m1'), undefined)
    now += 60_000
    mobile.deliver(makeEdge('m2'), undefined)
    expect(pushes).toHaveLength(1)
  })
})
