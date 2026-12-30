// End-to-end tests for Codex empty-answer detection, single internal auto-nudge, visible failure,
// usage accounting across both calls, and exclusions.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { computeAgentSessionPayloadFingerprint } from '../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { latestNativeChatFailedTurnRetry } from '../../../../shared/native-chat/transcript/continuation/native-chat-failed-turn-retry'
import { ownerChatLines } from '../../../bots/bot-memory-tidy-up'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  HOST_TEST_SESSION,
  hostTestOperationId
} from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER
} from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { StructuredAgentRegistry } from '../../../native-chat/agent-session-wire/providers/structured-agent-registry'
import { StructuredAgentSessionAdapterRouter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import { CODEX_STRUCTURED_AGENT } from '../launch/codex-structured-agent-definition'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_USER_INPUT_METHOD
} from '../prompts/codex-prompt-registry'
import { CodexStructuredSessionAdapter } from '../session-lifecycle/codex-structured-session-adapter'

const disposers: (() => Promise<void> | void)[] = []
afterEach(async () => {
  while (disposers.length > 0) {
    await disposers.pop()?.()
  }
})

type FakeCodexHandlers = {
  onNotification?: (method: string, params: unknown) => void
  onServerRequest?: (request: { id: number | string; method: string; params: unknown }) => void
}

async function openCodexRig(options: { readOnly?: 'look-around' | 'reply-only' } = {}) {
  const fakeHome = mkdtempSync(join(tmpdir(), 'pelago-codex-empty-'))
  disposers.push(() => rmSync(fakeHome, { recursive: true, force: true }))
  let handlers: FakeCodexHandlers = {}
  let turnSeq = 0
  const turnStarts: { turnId: string; params: Record<string, unknown> }[] = []

  const request = async (
    method: string,
    params: Record<string, unknown> = {},
    reqOptions?: { onReply?: (reply: unknown) => void }
  ): Promise<unknown> => {
    const reply = ((): unknown => {
      switch (method) {
        case 'thread/start':
          return { thread: { id: 'thread-1', turns: [] }, model: 'gpt-5-codex', modelProvider: 'openai' }
        case 'turn/start': {
          turnSeq += 1
          const turnId = `turn-${turnSeq}`
          turnStarts.push({ turnId, params })
          return { turn: { id: turnId, status: 'inProgress' } }
        }
        case 'config/read':
          return { config: {}, origins: {} }
        case 'turn/interrupt':
        case 'thread/compact/start':
          return {}
        default:
          return {}
      }
    })()
    reqOptions?.onReply?.(reply)
    return reply
  }
  const connection = {
    pid: 1,
    closed: false,
    request,
    notify: () => {},
    respond: () => {},
    respondWithError: () => {},
    close: async () => true
  }

  let host: StructuredAgentSessionHost | undefined
  const adapter = new CodexStructuredSessionAdapter({
    resolveLaunch: async () => ({
      command: 'codex',
      args: ['app-server'],
      cwd: fakeHome,
      codexHome: fakeHome,
      resumeThreadId: null,
      ...(options.readOnly ? { readOnly: options.readOnly } : {}),
      envToDelete: [],
      env: {}
    }),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stands in for the child process.
    openConnection: (async (_launch: unknown, nextHandlers: FakeCodexHandlers = {}) => {
      handlers = nextHandlers
      return connection
    }) as never,
    readProcessStartTime: async () => 1,
    onDispatchSettledLate: (settlement) => host?.settleLateDispatch(settlement),
    onEvent: (event) => {
      if (
        event.type === 'options-reported' ||
        event.type === 'retiring' ||
        (event.type === 'ended' && 'fence' in event)
      ) {
        host?.handleAdapterEvent(event)
      }
    }
  })
  const agents = new StructuredAgentRegistry([{ definition: CODEX_STRUCTURED_AGENT, adapter }])
  const router = new StructuredAgentSessionAdapterRouter(agents, () => adapter.closeAll())
  const rig = await createQueuedMessageTestRig({
    attach: {
      provider: 'codex',
      agent: 'codex',
      providerHandle: undefined,
      accountHome: { variable: 'CODEX_HOME', path: fakeHome }
    },
    hostDeps: { agents, adapter: router }
  })
  host = rig.host
  disposers.push(async () => {
    await router.closeAll()
    await rig.dispose()
  })
  const emit = (method: string, params: Record<string, unknown>) => {
    handlers.onNotification?.(method, { threadId: 'thread-1', ...params })
  }
  const serverRequest = (id: number, method: string, params: Record<string, unknown>) => {
    handlers.onServerRequest?.({ id, method, params: { threadId: 'thread-1', ...params } })
  }
  const waitTurnStart = async (index: number) => {
    await vi.waitFor(() => expect(turnStarts).toHaveLength(index + 1))
    return turnStarts[index]!
  }
  const waitSettledTurn = async (sendId: string) => {
    let items: AgentJournalRenderItem[] = []
    let turnItem: (typeof items)[number] | undefined
    await eventually(async () => {
      const history = await rig.host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
      expect(history.ok).toBe(true)
      items = history.ok ? history.page.items : []
      turnItem = items.find(
        (item) =>
          item.body.kind === 'turn' &&
          item.body.userItemId === agentJournalSubmissionKey(sendId) &&
          item.body.state !== 'running'
      )
      expect(turnItem).toBeDefined()
    })
    const snapshot = await rig.host
      .collaboratorsForTests()
      .sessions.get(HOST_TEST_SESSION)!
      .journal.reads.continuationContext()
    return {
      items,
      submissions: snapshot.submissions,
      turn: turnItem!.body.kind === 'turn' ? turnItem!.body : undefined
    }
  }
  const declineOpenApproval = async () => {
    let approval: { itemId: string; revision: number } | undefined
    await eventually(async () => {
      const history = await rig.host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
      const found = history.ok
        ? history.page.items.find(
            (item) => item.body.kind === 'approval' && item.body.resolution.state === 'pending'
          )
        : undefined
      expect(found).toBeDefined()
      approval = { itemId: found!.itemId, revision: found!.revision }
    })
    const fields = {
      itemId: approval!.itemId,
      expectedRevision: approval!.revision,
      optionId: 'decline'
    }
    const answerRes = await rig.host.respondToPrompt(QUEUED_RIG_CALLER, {
      envelope: {
        sessionId: HOST_TEST_SESSION,
        clientOperationId: hostTestOperationId(),
        expectedRuntimeFence: 1,
        payloadFingerprint: computeAgentSessionPayloadFingerprint({
          method: 'agentSession.respondTo:approval',
          sessionId: HOST_TEST_SESSION,
          fields
        })
      },
      kind: 'approval',
      ...fields
    })
    expect(answerRes).toMatchObject({ ok: true })
  }
  return { rig, emit, serverRequest, turnStarts, waitTurnStart, waitSettledTurn, declineOpenApproval }
}

describe('Codex empty-answer guard', () => {
  it.each([
    [
      'pure reasoning',
      (emit: (m: string, p: Record<string, unknown>) => void, turnId: string) => {
        emit('item/started', { turnId, item: { id: 'r1', type: 'reasoning', summary: [], content: [] } })
        emit('item/reasoning/textDelta', { turnId, itemId: 'r1', contentIndex: 0, delta: 'Thinking...' })
        emit('item/completed', { turnId, item: { id: 'r1', type: 'reasoning', summary: ['T'], content: ['Thinking...'] } })
      }
    ],
    [
      'newline only',
      (emit: (m: string, p: Record<string, unknown>) => void, turnId: string) => {
        emit('item/completed', { turnId, item: { id: 'm1', type: 'agentMessage', text: '\n' } })
      }
    ],
    [
      'zero-width only',
      (emit: (m: string, p: Record<string, unknown>) => void, turnId: string) => {
        emit('item/completed', { turnId, item: { id: 'm2', type: 'agentMessage', text: '\u200B\uFEFF' } })
      }
    ]
  ] as const)('%s nudges once internally and fails visibly with Retry when still empty', async (_label, produce) => {
    const chat = await openCodexRig()
    const send = chat.rig.send('Summarize today.')
    expect(await send.result).toMatchObject({ ok: true })
    const t1 = await chat.waitTurnStart(0)

    chat.emit('turn/started', { turn: { id: t1.turnId } })
    chat.emit('item/completed', {
      turnId: t1.turnId,
      item: { id: 'u-1', type: 'userMessage', content: [{ type: 'text', text: 'Summarize today.' }] }
    })
    produce(chat.emit, t1.turnId)
    chat.emit('turn/completed', { turn: { id: t1.turnId, status: 'completed' } })

    const t2 = await chat.waitTurnStart(1)
    const inputArr = t2.params.input as { text?: string }[]
    expect(inputArr[0]?.text).toContain('without redoing completed steps')
    expect(t2.params.clientUserMessageId).toBeUndefined()

    chat.emit('turn/started', { turn: { id: t2.turnId } })
    chat.emit('item/completed', { turnId: t2.turnId, item: { id: 'm-empty', type: 'agentMessage', text: ' \n ' } })
    chat.emit('turn/completed', { turn: { id: t2.turnId, status: 'completed' } })

    const settled = await chat.waitSettledTurn(send.id)
    expect(settled.turn?.outcome).toBe('failure')
    expect(chat.turnStarts).toHaveLength(2)
    const errRow = settled.items.find((i) => i.body.kind === 'status' && i.body.tone === 'error')
    expect(errRow?.body.kind === 'status' ? errRow.body.text : '').toMatch(/^reasoning_only_empty_response:/)
    const retry = latestNativeChatFailedTurnRetry(settled.items, settled.submissions)
    expect(retry?.errorItemId).toBe(errRow?.itemId)
    expect(retry?.promptText).toBe('Summarize today.')
  })

  it('catches empty body after a tool call and accepts visible body after a tool call', async () => {
    const emptyAfterTool = await openCodexRig()
    const s1 = emptyAfterTool.rig.send('Run ls.')
    expect(await s1.result).toMatchObject({ ok: true })
    const t1 = await emptyAfterTool.waitTurnStart(0)
    emptyAfterTool.emit('turn/started', { turn: { id: t1.turnId } })
    emptyAfterTool.emit('item/completed', { turnId: t1.turnId, item: { id: 'pre', type: 'agentMessage', text: 'Running ls.' } })
    emptyAfterTool.emit('item/started', { turnId: t1.turnId, item: { id: 'cmd-1', type: 'commandExecution', command: 'ls', status: 'inProgress' } })
    emptyAfterTool.emit('item/completed', { turnId: t1.turnId, item: { id: 'cmd-1', type: 'commandExecution', command: 'ls', status: 'completed' } })
    emptyAfterTool.emit('turn/completed', { turn: { id: t1.turnId, status: 'completed' } })
    const t2 = await emptyAfterTool.waitTurnStart(1)
    emptyAfterTool.emit('turn/started', { turn: { id: t2.turnId } })
    emptyAfterTool.emit('turn/completed', { turn: { id: t2.turnId, status: 'completed' } })
    const r1 = await emptyAfterTool.waitSettledTurn(s1.id)
    expect(r1.turn?.outcome).toBe('failure')
    expect(emptyAfterTool.turnStarts).toHaveLength(2)

    const bodyAfterTool = await openCodexRig()
    const s2 = bodyAfterTool.rig.send('Run ls.')
    expect(await s2.result).toMatchObject({ ok: true })
    const t3 = await bodyAfterTool.waitTurnStart(0)
    bodyAfterTool.emit('turn/started', { turn: { id: t3.turnId } })
    bodyAfterTool.emit('item/started', { turnId: t3.turnId, item: { id: 'cmd-2', type: 'commandExecution', command: 'ls', status: 'inProgress' } })
    bodyAfterTool.emit('item/completed', { turnId: t3.turnId, item: { id: 'cmd-2', type: 'commandExecution', command: 'ls', status: 'completed' } })
    bodyAfterTool.emit('item/completed', { turnId: t3.turnId, item: { id: 'ans-2', type: 'agentMessage', text: 'Found 3 files.' } })
    bodyAfterTool.emit('turn/completed', { turn: { id: t3.turnId, status: 'completed' } })
    const r2 = await bodyAfterTool.waitSettledTurn(s2.id)
    expect(r2.turn?.outcome).toBe('success')
    expect(bodyAfterTool.turnStarts).toHaveLength(1)
  })

  it('succeeds when answered after nudge without adding a user bubble, and records usage across both calls', async () => {
    const chat = await openCodexRig()
    const send = chat.rig.send('Check build.')
    expect(await send.result).toMatchObject({ ok: true })
    const t1 = await chat.waitTurnStart(0)
    chat.emit('turn/started', { turn: { id: t1.turnId } })
    chat.emit('item/completed', { turnId: t1.turnId, item: { id: 'r-1', type: 'reasoning', content: ['Checking...'] } })
    chat.emit('thread/tokenUsage/updated', {
      turnId: t1.turnId,
      tokenUsage: { last: { totalTokens: 12_000 }, modelContextWindow: 200_000 }
    })
    chat.emit('turn/completed', { turn: { id: t1.turnId, status: 'completed' } })

    const t2 = await chat.waitTurnStart(1)
    chat.emit('turn/started', { turn: { id: t2.turnId } })
    // Even if Codex echoes the internal nudge as a userMessage, no user bubble is added.
    chat.emit('item/completed', {
      turnId: t2.turnId,
      item: { id: 'u-internal', type: 'userMessage', content: [{ type: 'text', text: 'internal nudge' }] }
    })
    chat.emit('item/completed', { turnId: t2.turnId, item: { id: 'a-2', type: 'agentMessage', text: 'Build passed.' } })
    chat.emit('thread/tokenUsage/updated', {
      turnId: t2.turnId,
      tokenUsage: { last: { totalTokens: 18_500 }, modelContextWindow: 200_000 }
    })
    chat.emit('turn/completed', { turn: { id: t2.turnId, status: 'completed' } })

    const settled = await chat.waitSettledTurn(send.id)
    expect(settled.turn?.outcome).toBe('success')
    expect(chat.turnStarts).toHaveLength(2)
    expect(settled.items.filter((i) => i.body.kind === 'message' && i.body.role === 'user')).toHaveLength(1)
    expect(settled.items.filter((i) => i.body.kind === 'turn')).toHaveLength(1)
    expect(ownerChatLines(settled.items, 0).every((l) => !l.text.includes('without redoing'))).toBe(true)
    const used = settled.turn?.contextUsage?.used
    expect(used?.kind === 'report' ? used.usedTokens : undefined).toBe(18_500)
  })

  it('nudges once and fails visibly on denied approval when still empty, while leaving interrupt, open approval, running background command, question card, and silent wake alone', async () => {
    // Interrupted
    const intChat = await openCodexRig()
    const sInt = intChat.rig.send('Stop me.')
    expect(await sInt.result).toMatchObject({ ok: true })
    const tInt = await intChat.waitTurnStart(0)
    intChat.emit('turn/started', { turn: { id: tInt.turnId } })
    intChat.emit('turn/completed', { turn: { id: tInt.turnId, status: 'interrupted' } })
    const rInt = await intChat.waitSettledTurn(sInt.id)
    expect(rInt.turn?.outcome).toBe('cancellation')
    expect(intChat.turnStarts).toHaveLength(1)

    // Denied approval followed by silence: nudges ONCE; if still empty, fails visibly with Retry pointing to boss's original prompt.
    const denyChat = await openCodexRig()
    const sDeny = denyChat.rig.send('Run rm.')
    expect(await sDeny.result).toMatchObject({ ok: true })
    const tDeny = await denyChat.waitTurnStart(0)
    denyChat.emit('turn/started', { turn: { id: tDeny.turnId } })
    denyChat.emit('item/completed', {
      turnId: tDeny.turnId,
      item: { id: 'u-deny', type: 'userMessage', content: [{ type: 'text', text: 'Run rm.' }] }
    })
    denyChat.emit('item/started', { turnId: tDeny.turnId, item: { id: 'c-deny', type: 'commandExecution', command: 'rm a', status: 'inProgress' } })
    denyChat.serverRequest(1, CODEX_COMMAND_APPROVAL_METHOD, { turnId: tDeny.turnId, itemId: 'c-deny', command: 'rm a' })
    await denyChat.declineOpenApproval()
    denyChat.emit('item/completed', { turnId: tDeny.turnId, item: { id: 'c-deny', type: 'commandExecution', command: 'rm a', status: 'declined' } })
    denyChat.emit('turn/completed', { turn: { id: tDeny.turnId, status: 'completed' } })
    const tDeny2 = await denyChat.waitTurnStart(1)
    denyChat.emit('turn/started', { turn: { id: tDeny2.turnId } })
    denyChat.emit('item/completed', {
      turnId: tDeny2.turnId,
      item: { id: 'u-nudge-echo', type: 'userMessage', content: [{ type: 'text', text: (tDeny2.params.input as { text: string }[])[0]!.text }] }
    })
    denyChat.emit('turn/completed', { turn: { id: tDeny2.turnId, status: 'completed' } })
    const rDeny = await denyChat.waitSettledTurn(sDeny.id)
    expect(rDeny.turn?.outcome).toBe('failure')
    expect(denyChat.turnStarts).toHaveLength(2)
    const denyErr = rDeny.items.find((i) => i.body.kind === 'status' && i.body.tone === 'error')
    expect(denyErr?.body.kind === 'status' ? denyErr.body.text : '').toMatch(/^reasoning_only_empty_response:/)
    const denyRetry = latestNativeChatFailedTurnRetry(rDeny.items, rDeny.submissions)
    expect(denyRetry?.promptText).toBe('Run rm.')

    // Open/pending approval card still waiting for boss: NOT an empty answer.
    const openChat = await openCodexRig()
    const sOpen = openChat.rig.send('Run deploy.')
    expect(await sOpen.result).toMatchObject({ ok: true })
    const tOpen = await openChat.waitTurnStart(0)
    openChat.emit('turn/started', { turn: { id: tOpen.turnId } })
    openChat.serverRequest(10, CODEX_COMMAND_APPROVAL_METHOD, { turnId: tOpen.turnId, itemId: 'c-open', command: 'deploy.sh' })
    await eventually(async () => {
      const history = await openChat.rig.host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
      expect(
        history.ok &&
          history.page.items.some((i) => i.body.kind === 'approval' && i.body.resolution.state === 'pending')
      ).toBe(true)
    })
    openChat.emit('turn/completed', { turn: { id: tOpen.turnId, status: 'completed' } })
    const rOpen = await openChat.waitSettledTurn(sOpen.id)
    expect(rOpen.turn?.outcome).toBe('success')
    expect(openChat.turnStarts).toHaveLength(1)

    // Background command running (processId marks command outliving the turn)
    const bgChat = await openCodexRig()
    const sBg = bgChat.rig.send('Run server.')
    expect(await sBg.result).toMatchObject({ ok: true })
    const tBg = await bgChat.waitTurnStart(0)
    bgChat.emit('turn/started', { turn: { id: tBg.turnId } })
    bgChat.emit('item/started', {
      turnId: tBg.turnId,
      item: { id: 'c-bg', type: 'commandExecution', command: 'npm run dev', processId: '4242', status: 'inProgress' }
    })
    bgChat.emit('turn/completed', { turn: { id: tBg.turnId, status: 'completed' } })
    const rBg = await bgChat.waitSettledTurn(sBg.id)
    expect(rBg.turn?.outcome).toBe('success')
    expect(bgChat.turnStarts).toHaveLength(1)

    // Question card ending
    const qChat = await openCodexRig()
    const sQ = qChat.rig.send('Ask me.')
    expect(await sQ.result).toMatchObject({ ok: true })
    const tQ = await qChat.waitTurnStart(0)
    qChat.emit('turn/started', { turn: { id: tQ.turnId } })
    qChat.serverRequest(2, CODEX_USER_INPUT_METHOD, {
      turnId: tQ.turnId,
      itemId: 'q-1',
      questions: [{ id: 'q1', header: 'Choice', question: 'Pick one?', options: [{ label: 'A', description: 'Opt A' }] }]
    })
    await eventually(async () => {
      const history = await qChat.rig.host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
      expect(history.ok && history.page.items.some((i) => i.body.kind === 'question')).toBe(true)
    })
    qChat.emit('turn/completed', { turn: { id: tQ.turnId, status: 'completed' } })
    const rQ = await qChat.waitSettledTurn(sQ.id)
    expect(rQ.turn?.outcome).toBe('success')
    expect(qChat.turnStarts).toHaveLength(1)

    // Silent wake (`look-around`)
    const silent = await openCodexRig({ readOnly: 'look-around' })
    const sSilent = silent.rig.send('Look around.')
    expect(await sSilent.result).toMatchObject({ ok: true })
    const tSilent = await silent.waitTurnStart(0)
    silent.emit('turn/started', { turn: { id: tSilent.turnId } })
    silent.emit('turn/completed', { turn: { id: tSilent.turnId, status: 'completed' } })
    const rSilent = await silent.waitSettledTurn(sSilent.id)
    expect(rSilent.turn?.outcome).toBe('success')
    expect(silent.turnStarts).toHaveLength(1)
  })
})
