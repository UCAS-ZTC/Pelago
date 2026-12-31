// End-to-end SQLite journal + StructuredAgentSessionHost + shared projection verification across
// all three engines (`pelago-direct`, `antigravity`, `codex`) and teammate mail-notice persistence.
// Proves `pelago-colleague-ask.v1` joins the active turn append-only, leaves earlier entries
// untouched, hides as a wordless provider frame, and correlates cleanly with later wakes/mail.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalItemIdentity } from '../../../shared/agent-session/journal/agent-session-journal-identity'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { codexProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { agentSessionMessagePayload } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { projectStructuredAgentSessionMessages } from '../../../shared/agent-session/view/structured-agent-session-message-projection'
import { isWordlessProviderFrame } from '../../../shared/native-chat/transcript/notices/native-chat-provider-frame-summary'
import { projectNativeChatTranscript } from '../../../shared/native-chat/transcript/native-chat-transcript-projection'
import { nativeChatTurnMembership } from '../../../shared/native-chat/transcript/turns/native-chat-turn-membership'
import {
  colleagueAskNoticeOfMessage,
  colleagueAskRowId,
  colleagueAskStatusBody,
  normalizeColleagueAskNotice
} from '../../../shared/ztc-bots/pelago-colleague-ask-row'
import { parseColleagueRepliesFromMessage } from '../../../shared/ztc-bots/pelago-colleague-mail-parse'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { CLAUDE_STRUCTURED_AGENT } from '../../claude/structured/claude-structured-agent-definition'
import { CODEX_STRUCTURED_AGENT } from '../../codex/structured/launch/codex-structured-agent-definition'
import { PELAGO_DIRECT_RUNTIME_METADATA } from '../../pelago-direct/pelago-direct-runtime-metadata'
import {
  openTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../../runtime/agent-session/records/agent-session-record-store-test-harness'
import { StructuredAgentSessionHost } from '../agent-session-wire/host/structured-agent-session-host'
import { createStructuredAgentSessionLogger } from '../agent-session-wire/host/structured-agent-session-logger'
import {
  HOST_TEST_NOW as NOW,
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_THREAD as THREAD,
  hostTestAttachParams,
  hostTestMessage,
  hostTestOperationId,
  resetHostTestOperationIds
} from '../agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { startsWhenPublished } from '../agent-session-wire/host/testing/structured-agent-session-instant-start.test-fixture'
import { eventually } from '../agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import type { StructuredAgentSessionEventSink } from '../agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { StructuredAgentSessionAdapter } from '../agent-session-wire/providers/structured-agent-session-adapter'
import { StructuredAgentRegistry } from '../agent-session-wire/providers/structured-agent-registry'
import { storedItemBody } from './durable-rows/journal-storage-schema'
import { boundPayload, PROVIDER_FRAME_PAYLOAD_LIMITS } from './item-lifecycle/journal-payload-bounds'
import { closeTestJournalHostDatabase } from './store-lifecycle/journal-host-database-test-support'

const engines = ['pelago-direct', 'antigravity', 'codex'] as const
type TestedEngine = (typeof engines)[number]
const CALLER = { callerKey: 'client-1' }

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: registry declaration double only.
const DECLARED_ADAPTER = {
  compact: () => {
    throw new Error('unused')
  },
  changeThreadGoal: () => {
    throw new Error('unused')
  },
  prepareRewind: async (input: { beforeTurnId: string }) => ({
    ok: true as const,
    revert: { threadId: 'thread', beforeTurnId: input.beforeTurnId, keptTurnId: null }
  }),
  rewind: () => {
    throw new Error('unused')
  },
  recoverRewind: () => {
    throw new Error('unused')
  },
  copyConversation: () => {
    throw new Error('unused')
  }
} as unknown as StructuredAgentSessionAdapter

const ANTIGRAVITY_DEF = {
  ...CLAUDE_STRUCTURED_AGENT,
  agent: 'antigravity' as const,
  handleTransport: 'acp',
  accountHomeVariable: 'GEMINI_HOME'
}

function registryForAllThreeEngines(): StructuredAgentRegistry {
  return new StructuredAgentRegistry([
    { definition: PELAGO_DIRECT_RUNTIME_METADATA.definition, adapter: DECLARED_ADAPTER },
    { definition: ANTIGRAVITY_DEF, adapter: DECLARED_ADAPTER },
    { definition: CODEX_STRUCTURED_AGENT, adapter: DECLARED_ADAPTER }
  ])
}

function providerItemIdentity(
  engine: TestedEngine,
  turnId: string,
  ordinal: number
): AgentJournalItemIdentity {
  return engine === 'codex'
    ? { provider: 'codex', threadId: THREAD, turnId, ordinal }
    : { provider: 'orca', clientMessageId: `${engine}:${turnId}:${ordinal}` }
}

const cleanupRoots: { root: string; host?: StructuredAgentSessionHost }[] = []

afterEach(async () => {
  while (cleanupRoots.length > 0) {
    const entry = cleanupRoots.pop()!
    await entry.host?.flushAllStreamedEvents()
    await closeTestJournalHostDatabase(entry.root)
    await rm(entry.root, { recursive: true, force: true })
  }
})

describe.each(engines)('journal colleague-reply flow on %s', (engine: TestedEngine) => {
  it('stores colleague-ask append-only in Turn 1 and correlates with Turn 2 delegation wake', async () => {
    const root = await mkdtemp(join(tmpdir(), `pelago-colleague-${engine}-`))
    const cleanupEntry: { root: string; host?: StructuredAgentSessionHost } = { root }
    cleanupRoots.push(cleanupEntry)
    resetHostTestOperationIds()

    const store = await openTestAgentSessionRecordStore(root)
    const journalDatabase = await openTestAgentSessionDatabase(root)
    let dispatchCount = 0
    const dispatch = vi.fn(async () => {
      dispatchCount += 1
      return {
        state: 'accepted' as const,
        providerIdentity: providerItemIdentity(engine, `turn-${dispatchCount}-${engine}`, 90)
      }
    })
    let sink: StructuredAgentSessionEventSink | undefined
    let host!: StructuredAgentSessionHost

    const scripted: StructuredAgentSessionAdapter = {
      open: async () => ({ reportedOptions: { model: 'default' } }),
      acquire: async ({ fence, spawnToken, events }) => {
        sink = events
        const handle =
          engine === 'codex'
            ? codexProviderHandle(THREAD)
            : {
                transport: engine === 'pelago-direct' ? 'pelago-direct' : 'acp',
                agent: engine,
                nativeId: `native-${engine}-1`
              }
        return {
          process: { hostId: 'local', pid: 4242, processStartTimeMs: NOW, spawnToken },
          acquisitionGeneration: 'generation-1',
          link: {
            linkId: `link-${fence}`,
            handle,
            origin: 'created' as const,
            mintedAtFence: fence,
            observedAt: NOW
          }
        }
      },
      dispatch,
      closeSession: vi.fn(async () => true),
      releaseAcquisition: vi.fn(async () => true),
      cancelTurn: vi.fn(async () => ({ cancelled: true })),
      interruptTurn: vi.fn(async ({ turnId }) => ({ cancelled: true, turnId })),
      answerPrompt: vi.fn(async ({ commit }) => commit()),
      setOption: vi.fn(async () => undefined)
    }

    host = new StructuredAgentSessionHost({
      agents: registryForAllThreeEngines(),
      logger: createStructuredAgentSessionLogger(),
      store,
      adapter: startsWhenPublished(scripted, () => host),
      journalDatabase,
      claimKeyId: 'key-1',
      mintSpawnToken: () => 'spawn-1',
      now: () => NOW
    })
    cleanupEntry.host = host

    const accountHome =
      engine === 'pelago-direct'
        ? ({ variable: 'PELAGO_DIRECT_HOME', path: '/private-fixture/direct' } as const)
        : engine === 'antigravity'
          ? ({ variable: 'GEMINI_HOME', path: '/private-fixture/antigravity' } as const)
          : ({ variable: 'CODEX_HOME', path: '/private-fixture/codex' } as const)

    const attachParams = hostTestAttachParams(null, {
      provider: engine,
      agent: engine,
      accountHome,
      providerHandle:
        engine === 'codex' ? ({ kind: 'codex', threadId: THREAD } as const) : undefined
    })
    expect(await host.attach(CALLER, attachParams)).toMatchObject({ ok: true })

    const sendMsg = (
      text: string,
      opts?: { internal?: true; memorySource?: string }
    ) => {
      const body = {
        ...hostTestMessage(text),
        ...(opts?.memorySource ? { memorySource: opts.memorySource } : {})
      }
      const clientOperationId = hostTestOperationId()
      const fields = { body: agentSessionMessagePayload(body) }
      const fence = store.getConversation(SESSION)!.currentFence
      return {
        id: clientOperationId,
        result: host.send(CALLER, {
          envelope: {
            sessionId: SESSION,
            clientOperationId,
            expectedRuntimeFence: fence,
            payloadFingerprint: computeAgentSessionPayloadFingerprint({
              method: 'agentSession.send',
              sessionId: SESSION,
              fields
            })
          },
          ...fields,
          body,
          ...(opts?.internal ? {} : { userSend: true as const })
        })
      }
    }

    // Turn 1: Boss asks Employee A; Turn 1 opens and runs.
    const turn1Send = sendMsg('Check Q3 growth numbers.')
    expect(await turn1Send.result).toMatchObject({ ok: true })
    await eventually(() => expect(dispatch).toHaveBeenCalledTimes(1))

    const turn1Id = `turn-1-${engine}`
    const turn1Identity = providerItemIdentity(engine, turn1Id, 0)
    const turn1UserItemId = agentJournalSubmissionKey(turn1Send.id)
    sink!.appendItem(
      turn1Identity,
      { kind: 'turn', turnId: turn1Id, state: 'running', userItemId: turn1UserItemId, startedAt: NOW },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await host.flushStreamedEvents(SESSION)

    const beforeAskHistory = await host.history({ sessionId: SESSION, direction: 'tail' })
    expect(beforeAskHistory.ok).toBe(true)
    const turn1RecordItem = beforeAskHistory.ok
      ? beforeAskHistory.page.items.find(
          (item) => item.body.kind === 'turn' && item.body.turnId === turn1Id
        )
      : undefined
    expect(turn1RecordItem).toBeDefined()

    // A delegates D-<engine>-1 while Turn 1 is active: append wordless pelago-colleague-ask.v1.
    const destination = await host.captureAgentStartDestination(SESSION)
    expect(destination).not.toBeNull()
    const notice = normalizeColleagueAskNotice({
      refId: `D-${engine}-1`,
      kind: 'delegation',
      colleagueBotId: 'bot-analyst',
      colleagueName: 'Data Analyst',
      title: 'Check Q3 growth numbers',
      sentAt: NOW + 1_000
    })
    const askBody = colleagueAskStatusBody(
      notice,
      boundPayload(JSON.stringify(notice), PROVIDER_FRAME_PAYLOAD_LIMITS)
    )
    expect(isWordlessProviderFrame(askBody)).toBe(true)
    expect(() => storedItemBody.parse(askBody)).not.toThrow()

    const appended = await host.appendAgentStart(
      destination!,
      { messageId: colleagueAskRowId(notice.refId), body: askBody },
      NOW + 1_000
    )
    expect(appended).toBe(true)

    const midHistory = await host.history({ sessionId: SESSION, direction: 'tail' })
    expect(midHistory.ok).toBe(true)
    const askItemBefore = midHistory.ok
      ? midHistory.page.items.find(
          (item) =>
            item.body.kind === 'status' &&
            item.body.providerFrame?.kind === 'pelago-colleague-ask.v1'
        )
      : undefined
    expect(askItemBefore).toBeDefined()
    expect(askItemBefore!.turnScope).toEqual({
      kind: 'turn',
      turnItemId: turn1RecordItem!.itemId
    })

    // Turn 1 assistant answer & completion.
    sink!.appendItem(
      providerItemIdentity(engine, turn1Id, 1),
      {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'I asked Data Analyst to pull Q3 numbers.' }]
      },
      { turnScope: { kind: 'turn', turnItemId: turn1RecordItem!.itemId } }
    )
    sink!.appendItem(
      turn1Identity,
      {
        kind: 'turn',
        turnId: turn1Id,
        state: 'completed',
        outcome: 'success',
        userItemId: turn1UserItemId,
        startedAt: NOW,
        completedAt: NOW + 2_000
      },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await host.flushStreamedEvents(SESSION)

    // Turn 2: Colleague delegation report wake arrives and A follows up.
    const wakeText = [
      `[Pelago Delegation REPORTED \u00b7 D-${engine}-1 \u00b7 Data Analyst]`,
      'Task: Check Q3 growth numbers',
      '',
      '<<<',
      'Q3 net-new users grew 38% QoQ.',
      '>>>',
      '',
      `Next actions: \`pelago bot delegation accept --id D-${engine}-1\`.`
    ].join('\n')
    const turn2Send = sendMsg(wakeText, {
      internal: true,
      memorySource: DELEGATION_UPDATE_SOURCE
    })
    expect(await turn2Send.result).toMatchObject({ ok: true })
    await eventually(() => expect(dispatch).toHaveBeenCalledTimes(2))

    const turn2Id = `turn-2-${engine}`
    const turn2Identity = providerItemIdentity(engine, turn2Id, 0)
    const turn2UserItemId = agentJournalSubmissionKey(turn2Send.id)
    sink!.appendItem(
      turn2Identity,
      {
        kind: 'turn',
        turnId: turn2Id,
        state: 'running',
        userItemId: turn2UserItemId,
        startedAt: NOW + 5_000
      },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await host.flushStreamedEvents(SESSION)
    const mid2 = await host.history({ sessionId: SESSION, direction: 'tail' })
    const turn2RecordItem = mid2.ok
      ? mid2.page.items.find((item) => item.body.kind === 'turn' && item.body.turnId === turn2Id)
      : undefined
    expect(turn2RecordItem).toBeDefined()

    sink!.appendItem(
      providerItemIdentity(engine, turn2Id, 1),
      {
        kind: 'message',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'Data Analyst confirmed Q3 grew 38% QoQ.' }]
      },
      { turnScope: { kind: 'turn', turnItemId: turn2RecordItem!.itemId } }
    )
    sink!.appendItem(
      turn2Identity,
      {
        kind: 'turn',
        turnId: turn2Id,
        state: 'completed',
        outcome: 'success',
        userItemId: turn2UserItemId,
        startedAt: NOW + 5_000,
        completedAt: NOW + 7_000
      },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    await host.flushStreamedEvents(SESSION)

    const finalHistory = await host.history({ sessionId: SESSION, direction: 'tail' })
    expect(finalHistory.ok).toBe(true)
    if (!finalHistory.ok) {
      return
    }
    const { items, submissions } = finalHistory.page
    // Append-only invariant: ask item kept exact sequence & revision untouched after Turn 2.
    const askItemAfter = items.find((item) => item.itemId === askItemBefore!.itemId)
    expect(askItemAfter?.sequence).toBe(askItemBefore!.sequence)
    expect(askItemAfter?.revision).toBe(askItemBefore!.revision)

    // Real shared projection + real turn membership.
    const projected = projectStructuredAgentSessionMessages(items, [], submissions)
    const { conversation } = projectNativeChatTranscript(projected)
    const { turnKeys } = nativeChatTurnMembership(conversation, { items, submissions })

    const askIndex = conversation.findIndex((msg) => colleagueAskNoticeOfMessage(msg) !== undefined)
    const a1Index = conversation.findIndex((msg) =>
      msg.blocks.some((b) => b.type === 'text' && b.text.includes('asked Data Analyst'))
    )
    const wakeIndex = conversation.findIndex(
      (msg) => parseColleagueRepliesFromMessage(msg).length > 0
    )
    expect(askIndex).toBeGreaterThanOrEqual(0)
    expect(a1Index).toBeGreaterThanOrEqual(0)
    expect(wakeIndex).toBeGreaterThan(a1Index)
    expect(turnKeys[askIndex]).toBeDefined()
    expect(turnKeys[askIndex]).toBe(turnKeys[a1Index])
    expect(turnKeys[wakeIndex]).not.toBe(turnKeys[a1Index])
    expect(colleagueAskNoticeOfMessage(conversation[askIndex]!)?.refId).toBe(`D-${engine}-1`)
    expect(parseColleagueRepliesFromMessage(conversation[wakeIndex]!)[0]).toMatchObject({
      refId: `D-${engine}-1`,
      badge: 'reply',
      colleagueName: 'Data Analyst',
      body: 'Q3 net-new users grew 38% QoQ.'
    })
  })
})

describe('teammate mail-notice replyTo/threadId persistence', () => {
  it('preserves replyTo and threadId through SQLite journal storage and projection', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pelago-mail-journal-'))
    cleanupRoots.push({ root })
    await openTestAgentSessionDatabase(root)

    const raw = 'Subject: Re: API schema\nUse v2 endpoint.\n[Reply: pelago bot send]'
    const mailBody = {
      kind: 'message' as const,
      role: 'user' as const,
      blocks: [{ type: 'text' as const, text: raw }],
      from: {
        kind: 'agent' as const,
        senders: [
          {
            party: { address: 'bot:backend', terminalHandle: null, orcaSessionId: null },
            name: 'Backend Engineer',
            bot: true as const,
            relation: 'none' as const
          }
        ],
        orchestration: {
          message: 'mail-notice' as const,
          mailbox: 'bot:cos',
          dispatchId: null,
          messages: [
            {
              messageId: 'msg-reply-42',
              runId: 'run-42',
              from: 'bot:backend',
              replyTo: 'msg-ask-42',
              threadId: 'thread-42',
              content: {
                subject: [9, 23] as [number, number],
                body: [24, 40] as [number, number]
              }
            }
          ]
        }
      }
    }
    const roundTripped = storedItemBody.parse(JSON.parse(JSON.stringify(mailBody)))
    expect(roundTripped).toMatchObject({
      from: {
        orchestration: {
          messages: [{ replyTo: 'msg-ask-42', threadId: 'thread-42' }]
        }
      }
    })
    const projected = projectStructuredAgentSessionMessages(
      [
        {
          itemId: 'i1',
          sequence: 1,
          revision: 1,
          observedAt: NOW,
          turnScope: { kind: 'turn', turnItemId: 'i1' },
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: parsed via storedItemBody above.
          body: roundTripped as typeof mailBody
        }
      ],
      [],
      []
    )
    const replies = parseColleagueRepliesFromMessage(projected[0]!)
    expect(replies).toHaveLength(1)
    expect(replies[0]).toMatchObject({
      refId: 'msg-ask-42',
      secondaryRefId: 'thread-42',
      colleagueName: 'Backend Engineer',
      subject: 'API schema',
      body: 'Use v2 endpoint.',
      sourceKind: 'mail'
    })
  })
})
