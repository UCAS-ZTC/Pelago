import { afterEach, expect, it, vi } from 'vitest'
import type { AgentJournalSubmission } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_CURRENT_REQUESTS_CLIENT_CAPABILITY } from '../../../../../../shared/agent-session/requests/agent-session-current-requests-capability'
import {
  agentSessionFingerprintConflict,
  computeAgentSessionPayloadFingerprint
} from '../../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { structuredAgentSessionMessageSendMutation } from '../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { sendPlan } from '../../../../../native-chat/agent-session-wire/operations/structured-agent-session-mutation-plans'
import * as autoRouting from '../../../../../bots/pelago-model-routing/pelago-auto-routing'
import * as ztcEvents from '../../../../../bots/ztc-events/ztc-event-producers'
import {
  call,
  clearStructuredHostStub,
  hostStub
} from '../protocol/structured-agent-session-rpc.test-fixture'
import {
  FINGERPRINT,
  OPERATION,
  SESSION,
  STRUCTURED_CLIENT,
  STRUCTURED_MOBILE_CLIENT,
  sendParams
} from '../protocol/structured-agent-session-rpc-client.test-fixture'

// Phones from 0.0.57 also advertise current requests and draw a later rejection in place.
const CURRENT_PHONE = {
  ...STRUCTURED_MOBILE_CLIENT,
  clientCapabilities: [
    ...STRUCTURED_MOBILE_CLIENT.clientCapabilities,
    AGENT_SESSION_CURRENT_REQUESTS_CLIENT_CAPABILITY
  ]
}

const pendingSubmission: AgentJournalSubmission = {
  clientMessageId: OPERATION,
  fence: 1,
  payloadFingerprint: FINGERPRINT,
  dispatchState: 'pending',
  handoverRecorded: true,
  providerItemId: null,
  reason: null,
  submittedAt: 1,
  resolvedAt: null
}

// The handover never lands: the agent is still starting.
function installStartingAgentHost() {
  const waitForSendSettlement = vi.fn(() => new Promise<undefined>(() => {}))
  setStructuredAgentSessionHost(
    Object.assign(hostStub(), {
      sessionAgent: () => 'codex',
      send: async () => ({
        ok: true,
        replayed: false,
        fence: 1,
        cursor: { epoch: 'epoch-a', sequence: 2 },
        value: { clientMessageId: OPERATION, submission: pendingSubmission }
      }),
      waitForSendSettlement
    })
  )
  return waitForSendSettlement
}

afterEach(() => {
  vi.restoreAllMocks()
  clearStructuredHostStub()
})

it('answers a current phone with the pending receipt while the agent is still starting', async () => {
  const waitForSendSettlement = installStartingAgentHost()

  await expect(call('agentSession.send', sendParams(), CURRENT_PHONE)).resolves.toMatchObject({
    ok: true,
    result: { value: { clientMessageId: OPERATION, submission: pendingSubmission } }
  })
  expect(waitForSendSettlement).not.toHaveBeenCalled()
})

it.each([
  // These callers cannot show a later rejection, so the reply must carry it.
  { caller: 'an older phone', client: STRUCTURED_MOBILE_CLIENT },
  { caller: 'a runtime client', client: STRUCTURED_CLIENT }
])('holds the reply to $caller until the send settles', async ({ client }) => {
  const waitForSendSettlement = installStartingAgentHost()
  const reply = vi.fn()

  void call('agentSession.send', sendParams(), client).then(reply)

  await vi.waitFor(() => expect(waitForSendSettlement).toHaveBeenCalled())
  expect(reply).not.toHaveBeenCalled()
})

it('[#274 P0-1] routes policy-mode screenshot sends to vision model without breaking client payloadFingerprint', async () => {
  const forwardedCalls: Parameters<ReturnType<typeof hostStub>['send']>[1][] = []
  const stub = hostStub()
  const sendSpy = vi.fn(async (_caller, params: Parameters<ReturnType<typeof hostStub>['send']>[1]) => {
    forwardedCalls.push(params)
    const plan = sendPlan(params)
    const hostFp = computeAgentSessionPayloadFingerprint({
      method: plan.method,
      sessionId: params.envelope.sessionId,
      fields: plan.fields
    })
    const conflict = agentSessionFingerprintConflict(params.envelope, hostFp)
    if (conflict) {
      return { ok: false as const, refusal: conflict }
    }
    return {
      ok: true as const,
      replayed: false,
      fence: 1,
      cursor: { epoch: 'epoch-a', sequence: 2 },
      value: {
        clientMessageId: params.envelope.clientOperationId,
        submission: { ...pendingSubmission, payloadFingerprint: hostFp }
      }
    }
  })
  setStructuredAgentSessionHost(
    Object.assign(stub, {
      sessionAgent: () => 'pelago-direct',
      agentRunning: () => false,
      send: sendSpy
    })
  )

  const fakeBot = {
    id: 'bot-policy-1',
    agent: 'pelago-direct',
    modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
    modelPolicy: { routingMode: 'policy' }
  }
  vi.spyOn(ztcEvents, 'resolveBotForZtcEventSession').mockReturnValue(fakeBot as never)
  const routeSpy = vi.spyOn(autoRouting, 'resolveTaskRouteForBot').mockResolvedValue({
    applied: true,
    turnModelId: 'vision-prov/gpt-4o',
    budgetHardLocked: false,
    routingHint: {
      tier: 'standard',
      reason: 'vision_attachment',
      routingSource: 'policy',
      modelId: 'vision-prov/gpt-4o'
    }
  } as never)

  const clientMutation = structuredAgentSessionMessageSendMutation({
    sessionId: SESSION,
    clientOperationId: OPERATION,
    expectedRuntimeFence: 1,
    selection: { model: 'deepseek/deepseek-chat' },
    body: {
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'text', text: 'What is in this screenshot?' },
        { type: 'image-ref', path: '/tmp/clipboard-screenshot.png' }
      ]
    }
  })

  const res = await call('agentSession.send', clientMutation, STRUCTURED_CLIENT, {
    bots: { enabled: () => true, list: () => [fakeBot] }
  })
  expect(res.ok).toBe(true)
  expect(routeSpy).toHaveBeenCalledWith(
    expect.anything(),
    fakeBot,
    expect.objectContaining({ hasImages: true })
  )
  expect(forwardedCalls).toHaveLength(1)
  // Client's signed selection remains intact for fingerprint verification while policy override travels out-of-band.
  expect(forwardedCalls[0]?.selection).toEqual({ model: 'deepseek/deepseek-chat' })
  expect(forwardedCalls[0]?.serverRoutedSelection).toEqual({ model: 'vision-prov/gpt-4o' })

  // A genuinely tampered payload fingerprint MUST still be rejected with fingerprintMismatch!
  const tampered = {
    ...clientMutation,
    envelope: { ...clientMutation.envelope, payloadFingerprint: '0'.repeat(64) }
  }
  const tamperedRes = await call('agentSession.send', tampered, STRUCTURED_CLIENT, {
    bots: { enabled: () => true, list: () => [fakeBot] }
  })
  expect(tamperedRes).toMatchObject({
    ok: true,
    result: {
      ok: false,
      refusal: {
        code: 'agent_session_operation_conflict',
        details: { reason: 'fingerprintMismatch' }
      }
    }
  })
})
