// End-to-end tests for ACP empty-answer detection, Antigravity single auto-nudge, visible failure,
// non-Antigravity dialect fail-without-nudge, usage accounting, and exclusions.
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { latestNativeChatFailedTurnRetry } from '../../../shared/native-chat/transcript/continuation/native-chat-failed-turn-retry'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { ownerChatLines } from '../../bots/bot-memory-tidy-up'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import {
  HOST_TEST_SESSION,
  hostTestOperationId
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { StructuredAgentRegistry } from '../../native-chat/agent-session-wire/providers/structured-agent-registry'
import { StructuredAgentSessionAdapterRouter } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import { GENERIC_ACP_DIALECT, type AcpDialect } from '../acp-dialects/acp-dialect'
import { ACP_PROTOCOL_VERSION } from '../generated/acp-protocol.generated'
import { AcpScriptedAgent } from '../process/testing/acp-scripted-agent.test-support'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { acpStructuredAgentDefinition } from '../session/acp-structured-agent-definitions'
import { AcpStructuredSessionAdapter } from '../session/acp-structured-session-adapter'
import {
  acquireAntigravityTestSession,
  ConfigOption,
  createRefusalTestCleanup,
  PromptParams
} from './acp-refusal-continuation.test-fixture'

vi.mock('../../antigravity/native-account-launch', () => ({
  restoreSelectedAntigravityAccount: async () => undefined
}))

const cleanup = createRefusalTestCleanup()
afterEach(async () => {
  await cleanup.disposeAll()
})

async function openAcpRig(options: { dialectOverride?: AcpDialect } = {}) {
  const fakeHome = await cleanup.makeTemp('pelago-acp-empty-')
  const base = ANTIGRAVITY_LAUNCH_SPEC
  const spec = {
    ...base,
    ...(options.dialectOverride ? { dialect: options.dialectOverride } : {}),
    account: { ...base.account, prepare: undefined },
    resumePreference: 'resume' as const
  }
  const modeConfig = (currentValue: string) => [
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue,
      options: [
        { value: 'default', name: 'Ask' },
        { value: 'accept-edits', name: 'Accept Edits' }
      ]
    }
  ]
  const agent = new AcpScriptedAgent()
  agent.on('initialize', (frame) =>
    agent.reply(frame, {
      protocolVersion: ACP_PROTOCOL_VERSION,
      agentCapabilities: { sessionCapabilities: { resume: {} } }
    })
  )
  agent.on('session/new', (frame) =>
    agent.reply(frame, { sessionId: 'agy-empty-1', configOptions: modeConfig('default') })
  )
  agent.on('session/set_config_option', (frame) => {
    const { value } = ConfigOption.parse(frame.params)
    agent.reply(frame, { configOptions: modeConfig(value) })
  })
  const launch = async () => ({
    spec,
    command: spec.command,
    prefixArgs: [],
    args: ['acp'],
    cwd: fakeHome,
    env: { HOME: fakeHome, USERPROFILE: fakeHome },
    envToDelete: [],
    fullAccess: false,
    resume: null
  })
  let host: StructuredAgentSessionHost | undefined
  const adapter = new AcpStructuredSessionAdapter({
    spec,
    resolveLaunch: launch,
    readLaunch: () => launch(),
    dataDirectory: fakeHome,
    readProcessStartTime: async () => 1,
    stopGraceMs: 4_000,
    connect: (input, connectOptions) => new FakeAcpChild(input, connectOptions, agent),
    onDispatchSettledLate: (settlement) => host?.settleLateDispatch(settlement),
    onEvent: (event) => host?.handleAdapterEvent(event)
  })
  const agents = new StructuredAgentRegistry([
    { definition: acpStructuredAgentDefinition(spec), adapter }
  ])
  const router = new StructuredAgentSessionAdapterRouter(agents, () => adapter.closeAll())
  const rig = await createQueuedMessageTestRig({
    attach: {
      provider: 'antigravity',
      agent: 'antigravity',
      providerHandle: undefined,
      accountHome: { variable: 'GEMINI_HOME', path: join(fakeHome, 'agent-account') }
    },
    hostDeps: { agents, adapter: router }
  })
  host = rig.host
  cleanup.onDispose(async () => {
    await router.closeAll()
    await rig.dispose()
    agent.close()
  })
  const promptFrames = () => agent.frames.filter((frame) => frame.method === 'session/prompt')
  const waitPrompt = async (index: number) => {
    await vi.waitFor(() => expect(promptFrames()).toHaveLength(index + 1))
    return promptFrames()[index]!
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
    const snapshot = await rig.host.collaboratorsForTests().sessions.get(HOST_TEST_SESSION)!.journal.reads.continuationContext()
    return {
      items,
      submissions: snapshot.submissions,
      turn: turnItem!.body.kind === 'turn' ? turnItem!.body : undefined
    }
  }
  const denyOpenApproval = async () => {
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
      optionId: 'deny'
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
  return { rig, agent, fakeHome, promptFrames, waitPrompt, waitSettledTurn, denyOpenApproval }
}

describe('ACP / Antigravity empty-answer guard', () => {
  it.each([
    ['pure reasoning', [{ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Deep reasoning only...' } }]],
    [
      'thought + newline only',
      [
        { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking for 3325 chars...' } },
        { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '\n' } }
      ]
    ],
    [
      'zero-width character only',
      [{ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '\u200B\uFEFF ' } }]
    ]
  ] as const)('%s nudges once and fails visibly with Retry when still empty', async (_label, updates) => {
    const chat = await openAcpRig()
    const send = chat.rig.send('Summarize today.')
    expect(await send.result).toMatchObject({ ok: true })
    const p1 = await chat.waitPrompt(0)
    for (const update of updates) {
      chat.agent.notify('session/update', { sessionId: 'agy-empty-1', update })
    }
    chat.agent.reply(p1, { stopReason: 'end_turn' })

    const p2 = await chat.waitPrompt(1)
    const nudgeText = PromptParams.parse(p2.params).prompt[0]!.text
    expect(nudgeText).toContain('without redoing completed steps')
    chat.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '\n' } }
    })
    chat.agent.reply(p2, { stopReason: 'end_turn' })

    const settled = await chat.waitSettledTurn(send.id)
    expect(settled.turn?.outcome).toBe('failure')
    expect(chat.promptFrames()).toHaveLength(2)
    const errRow = settled.items.find(
      (item) => item.body.kind === 'status' && item.body.tone === 'error'
    )
    expect(errRow?.body.kind === 'status' ? errRow.body.text : '').toMatch(
      /^reasoning_only_empty_response:/
    )
    const retry = latestNativeChatFailedTurnRetry(settled.items, settled.submissions)
    expect(retry?.errorItemId).toBe(errRow?.itemId)
  })

  it('catches empty body after a tool call even when text appeared before the tool, and accepts body after tool', async () => {
    const emptyAfterTool = await openAcpRig()
    const s1 = emptyAfterTool.rig.send('Check file.')
    expect(await s1.result).toMatchObject({ ok: true })
    const p1 = await emptyAfterTool.waitPrompt(0)
    emptyAfterTool.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Checking now.' } }
    })
    emptyAfterTool.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'read', title: 'read_file', status: 'completed' }
    })
    emptyAfterTool.agent.reply(p1, { stopReason: 'end_turn' })
    const p2 = await emptyAfterTool.waitPrompt(1)
    emptyAfterTool.agent.reply(p2, { stopReason: 'end_turn' })
    const r1 = await emptyAfterTool.waitSettledTurn(s1.id)
    expect(r1.turn?.outcome).toBe('failure')
    expect(emptyAfterTool.promptFrames()).toHaveLength(2)

    const bodyAfterTool = await openAcpRig()
    const s2 = bodyAfterTool.rig.send('Check file.')
    expect(await s2.result).toMatchObject({ ok: true })
    const p3 = await bodyAfterTool.waitPrompt(0)
    bodyAfterTool.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'tool_call', toolCallId: 't2', kind: 'read', title: 'read_file', status: 'completed' }
    })
    bodyAfterTool.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'File has 12 lines.' } }
    })
    bodyAfterTool.agent.reply(p3, { stopReason: 'end_turn' })
    const r2 = await bodyAfterTool.waitSettledTurn(s2.id)
    expect(r2.turn?.outcome).toBe('success')
    expect(bodyAfterTool.promptFrames()).toHaveLength(1)
  })

  it('succeeds when answered after nudge without adding a user message, and records usage across both calls', async () => {
    const chat = await openAcpRig()
    const send = chat.rig.send('Give me the status.')
    expect(await send.result).toMatchObject({ ok: true })
    const p1 = await chat.waitPrompt(0)
    chat.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Planning...' } }
    })
    chat.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'usage_update', used: 1_100, size: 1_000_000 }
    })
    chat.agent.reply(p1, { stopReason: 'end_turn' })

    const p2 = await chat.waitPrompt(1)
    chat.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'All green.' } }
    })
    chat.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'usage_update', used: 1_850, size: 1_000_000 }
    })
    chat.agent.reply(p2, { stopReason: 'end_turn' })

    const settled = await chat.waitSettledTurn(send.id)
    expect(settled.turn?.outcome).toBe('success')
    expect(chat.promptFrames()).toHaveLength(2)
    expect(settled.items.filter((i) => i.body.kind === 'message' && i.body.role === 'user')).toHaveLength(1)
    expect(ownerChatLines(settled.items, 0).every((l) => !l.text.includes('without redoing'))).toBe(true)
    const used = settled.turn?.contextUsage?.used
    expect(used?.kind === 'estimate' ? used.usage.inputTokens : undefined).toBe(1_850)
  })

  it('nudges once on denied approval via refusal continuation without stacking and fails if still empty, while leaving Stop, open approval, running background work, and question cards alone', async () => {
    // Interrupted / stopped
    const stopChat = await openAcpRig()
    const sStop = stopChat.rig.send('Long task.')
    expect(await sStop.result).toMatchObject({ ok: true })
    const pStop = await stopChat.waitPrompt(0)
    await stopChat.rig.stop()
    stopChat.agent.reply(pStop, { stopReason: 'end_turn' })
    const rStop = await stopChat.waitSettledTurn(sStop.id)
    expect(rStop.turn?.outcome).not.toBe('failure')
    expect(stopChat.promptFrames()).toHaveLength(1)

    // Denied approval on Antigravity: refusal continuation counts as the 1 nudge (never stacked);
    // if the model STILL says nothing after it, the turn MUST fail visibly with Retry pointing to the owner's prompt.
    const denyChat = await openAcpRig()
    const sDeny = denyChat.rig.send('Edit secret.txt.')
    expect(await sDeny.result).toMatchObject({ ok: true })
    const pDeny1 = await denyChat.waitPrompt(0)
    const permReq = denyChat.agent.request(1, 'session/request_permission', {
      sessionId: 'agy-empty-1',
      toolCall: { toolCallId: 'edit-1', kind: 'edit', title: 'secret.txt', status: 'pending' },
      options: [
        { optionId: 'once', kind: 'allow_once', name: 'Allow' },
        { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
      ]
    })
    await denyChat.denyOpenApproval()
    await permReq
    denyChat.agent.reply(pDeny1, { stopReason: 'end_turn' })
    const pDeny2 = await denyChat.waitPrompt(1)
    expect(PromptParams.parse(pDeny2.params).prompt[0]!.text).toContain('permission request below was refused')
    denyChat.agent.reply(pDeny2, { stopReason: 'end_turn' })
    const rDeny = await denyChat.waitSettledTurn(sDeny.id)
    expect(rDeny.turn?.outcome).toBe('failure')
    expect(denyChat.promptFrames()).toHaveLength(2)
    const denyErr = rDeny.items.find((i) => i.body.kind === 'status' && i.body.tone === 'error')
    expect(denyErr?.body.kind === 'status' ? denyErr.body.text : '').toMatch(/^reasoning_only_empty_response:/)
    const denyRetry = latestNativeChatFailedTurnRetry(rDeny.items, rDeny.submissions)
    expect(denyRetry?.promptText).toBe('Edit secret.txt.')

    // Open/pending approval card still waiting for boss: NOT an empty answer.
    const openApprovalChat = await openAcpRig()
    const sOpen = openApprovalChat.rig.send('Run deploy.')
    expect(await sOpen.result).toMatchObject({ ok: true })
    const pOpen = await openApprovalChat.waitPrompt(0)
    void openApprovalChat.agent.request(3, 'session/request_permission', {
      sessionId: 'agy-empty-1',
      toolCall: { toolCallId: 'exec-open', kind: 'execute', title: 'deploy.sh', status: 'pending' },
      options: [
        { optionId: 'once', kind: 'allow_once', name: 'Allow' },
        { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
      ]
    })
    await eventually(async () => {
      const history = await openApprovalChat.rig.host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
      expect(
        history.ok &&
          history.page.items.some((i) => i.body.kind === 'approval' && i.body.resolution.state === 'pending')
      ).toBe(true)
    })
    openApprovalChat.agent.reply(pOpen, { stopReason: 'end_turn' })
    const rOpen = await openApprovalChat.waitSettledTurn(sOpen.id)
    expect(rOpen.turn?.outcome).toBe('success')
    expect(openApprovalChat.promptFrames()).toHaveLength(1)

    // Background command still running (reactiveWakeups tool in_progress)
    const bgChat = await openAcpRig()
    const sBg = bgChat.rig.send('Start dev server.')
    expect(await sBg.result).toMatchObject({ ok: true })
    const pBg = await bgChat.waitPrompt(0)
    bgChat.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'tool_call', toolCallId: 'bg-1', kind: 'execute', title: 'npm run dev', status: 'in_progress' }
    })
    bgChat.agent.reply(pBg, { stopReason: 'end_turn' })
    const rBg = await bgChat.waitSettledTurn(sBg.id)
    expect(rBg.turn?.outcome).toBe('success')
    expect(bgChat.promptFrames()).toHaveLength(1)

    // Question card ending
    const qChat = await openAcpRig()
    const sQ = qChat.rig.send('Help me pick.')
    expect(await sQ.result).toMatchObject({ ok: true })
    const pQ = await qChat.waitPrompt(0)
    void qChat.agent.request(2, 'session/request_permission', {
      sessionId: 'agy-empty-1',
      toolCall: { toolCallId: 'interaction_1', title: 'Which color?', status: 'pending' },
      options: [
        { optionId: 'a', kind: 'allow_once', name: 'Red' },
        { optionId: 'b', kind: 'allow_once', name: 'Blue' }
      ]
    })
    await eventually(async () => {
      const history = await qChat.rig.host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
      expect(history.ok && history.page.items.some((i) => i.body.kind === 'question')).toBe(true)
    })
    qChat.agent.reply(pQ, { stopReason: 'end_turn' })
    const rQ = await qChat.waitSettledTurn(sQ.id)
    expect(rQ.turn?.outcome).toBe('success')
    expect(qChat.promptFrames()).toHaveLength(1)
  })

  it('fails non-Antigravity ACP dialects visibly without auto-nudge, and leaves silent wakes untouched', async () => {
    const generic = await openAcpRig({ dialectOverride: GENERIC_ACP_DIALECT })
    const send = generic.rig.send('Hello generic ACP.')
    expect(await send.result).toMatchObject({ ok: true })
    const p1 = await generic.waitPrompt(0)
    generic.agent.notify('session/update', {
      sessionId: 'agy-empty-1',
      update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking...' } }
    })
    generic.agent.reply(p1, { stopReason: 'end_turn' })
    const settled = await generic.waitSettledTurn(send.id)
    expect(settled.turn?.outcome).toBe('failure')
    expect(generic.promptFrames()).toHaveLength(1)

    // Silent wake (`look-around` / `reply-only`) keeps current behavior without nudging or failing.
    const silent = await acquireAntigravityTestSession(cleanup, {
      sessionId: 'acp-silent-wake',
      readOnly: 'look-around'
    })
    let silentPrompts = 0
    silent.agent.on('session/prompt', (frame) => {
      silentPrompts += 1
      silent.agent.reply(frame, { stopReason: 'end_turn' })
    })
    silent.session.turns!.dispatch(
      { clientMessageId: 'look-1', prompt: [{ type: 'text', text: 'Look around' }], requestedAt: 1 },
      'cancel'
    )
    await silent.session.turns!.whenIdle()
    expect(silentPrompts).toBe(1)
  })
})
