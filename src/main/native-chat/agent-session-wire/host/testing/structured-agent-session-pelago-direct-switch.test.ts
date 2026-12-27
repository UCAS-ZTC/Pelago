import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { CLAUDE_STRUCTURED_AGENT } from '../../../../claude/structured/claude-structured-agent-definition'
import { CODEX_STRUCTURED_AGENT } from '../../../../codex/structured/launch/codex-structured-agent-definition'
import { PELAGO_DIRECT_RUNTIME_METADATA } from '../../../../pelago-direct/pelago-direct-runtime-metadata'
import { replayJournalToIrMessagesWithMeta } from '../../../../pelago-direct/pelago-direct-journal-replay'
import type { StructuredAgentSessionAdapter } from '../../providers/structured-agent-session-adapter'
import { StructuredAgentRegistry } from '../../providers/structured-agent-registry'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_THREAD as THREAD,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

vi.mock(
  '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release',
  () => ({ isAgentSessionProviderSwitchReleased: () => true })
)

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: registry tests inspect declarations only.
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

function agentsWithPelagoDirect(): StructuredAgentRegistry {
  return new StructuredAgentRegistry([
    { definition: CLAUDE_STRUCTURED_AGENT, adapter: DECLARED_ADAPTER },
    { definition: CODEX_STRUCTURED_AGENT, adapter: DECLARED_ADAPTER },
    { definition: PELAGO_DIRECT_RUNTIME_METADATA.definition, adapter: DECLARED_ADAPTER }
  ])
}

let rig: QueuedMessageTestRig | undefined
afterEach(async () => {
  await rig?.dispose()
  rig = undefined
})

const directHome = { variable: 'PELAGO_DIRECT_HOME', path: '/private-fixture/direct' } as const

function currentFence(current: QueuedMessageTestRig): number {
  return current.store.getConversation(SESSION)!.currentFence
}

function dispatchedText(call: Parameters<QueuedMessageTestRig['dispatch']>): string {
  return call[0].body.blocks
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}

async function waitForIdleLoop(current: QueuedMessageTestRig): Promise<void> {
  await eventually(() =>
    expect(current.host.collaboratorsForTests().conversationDelivery.loop.isRunning(SESSION)).toBe(
      false
    )
  )
}

function enablePelagoDirectAcquireHandle(current: QueuedMessageTestRig): void {
  const origAcquire = current.adapter.acquire.bind(current.adapter)
  current.adapter.acquire = async (input) => {
    const res = await origAcquire(input)
    if (input.identity.agent === 'pelago-direct' && res.link) {
      return {
        ...res,
        link: {
          ...res.link,
          handle: {
            agent: 'pelago-direct',
            transport: 'pelago-direct',
            nativeId: input.identity.sessionId
          }
        }
      }
    }
    return res
  }
}

describe('cross-provider switch into pelago-direct (no duplicate history)', () => {
  it('appends harness-switch divider, omits contextRequired handoff, replays history once, and never prepends carryover text', async () => {
    const current = await createQueuedMessageTestRig({
      agent: 'claude',
      restartable: true,
      hostDeps: { agents: agentsWithPelagoDirect() }
    })
    rig = current
    enablePelagoDirectAcquireHandle(current)

    const firstId = await current.workingSend()
    current
      .providerEvents()
      .appendItem(
        { provider: 'claude', sessionId: THREAD, uuid: 'turn-1-reply' },
        {
          kind: 'message',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'Claude completed the auth audit.' }]
        },
        { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
      )
    await current.host.flushStreamedEvents(SESSION)
    await current.settleAccepted(firstId, 'one')
    await waitForIdleLoop(current)

    const fields = { agent: 'pelago-direct', options: { model: 'openai/gpt-4o' } }
    const switched = await current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
      envelope: {
        ...current.envelope(fields, 'agentSession.switchProvider', hostTestOperationId()),
        expectedRuntimeFence: currentFence(current)
      },
      agent: 'pelago-direct',
      accountHome: directHome,
      options: { model: 'openai/gpt-4o' }
    })
    expect(switched).toMatchObject({
      ok: true,
      value: { agent: 'pelago-direct', applied: 'immediate' }
    })

    // Record switched to pelago-direct WITHOUT creating a contextRequired text-dump handoff.
    const recordAfter = current.store.getRecord(SESSION)!
    expect(recordAfter.provider).toBe('pelago-direct')
    expect(recordAfter.providerHandoff).toBeUndefined()

    // Clean harness-switch divider row was appended to the journal.
    const page = await current.host.history({ sessionId: SESSION, direction: 'tail' })
    expect(page.ok).toBe(true)
    if (page.ok) {
      const dividers = page.page.items.filter(
        (item) =>
          item.body.kind === 'status' &&
          item.body.presentation === AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION
      )
      expect(dividers).toHaveLength(1)
      expect(dividers[0]?.body).toMatchObject({
        kind: 'status',
        presentation: AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION,
        harnessSwitch: { fromAgent: 'claude', toAgent: 'pelago-direct' }
      })
    }

    // Turn 1 on pelago-direct dispatches ONLY the user prompt (never prepends carryover preamble).
    const dispatchBefore = current.dispatch.mock.calls.length
    const second = current.send('Follow up on the auth audit', undefined, {
      fence: currentFence(current)
    })
    expect(await second.result).toMatchObject({ ok: true })
    await eventually(() => expect(current.dispatch.mock.calls.length).toBe(dispatchBefore + 1))

    const sentText = dispatchedText(current.dispatch.mock.calls[dispatchBefore]!)
    expect(sentText).toBe('Follow up on the auth audit')
    expect(sentText).not.toContain('[Conversation context carried over')
    expect(sentText).not.toContain('Claude completed the auth audit.')

    // Pelago Direct stateless journal replay sees prior history exactly ONCE (no duplication).
    const journal = current.host.collaboratorsForTests().sessions.get(SESSION)!.journal
    const replayed = await replayJournalToIrMessagesWithMeta(journal.reads)
    const serialized = JSON.stringify(replayed.messages)
    expect(serialized.match(/Claude completed the auth audit\./g)).toHaveLength(1)
    expect(serialized.match(/Follow up on the auth audit/g)).toHaveLength(1)
    expect(serialized).not.toContain('[Conversation context carried over')
  })

  it('defense-in-depth: strips and clears a stale contextRequired providerHandoff on pelago-direct turns', async () => {
    const current = await createQueuedMessageTestRig({
      agent: 'claude',
      restartable: true,
      hostDeps: { agents: agentsWithPelagoDirect() }
    })
    rig = current
    enablePelagoDirectAcquireHandle(current)

    const firstId = await current.workingSend()
    current
      .providerEvents()
      .appendItem(
        { provider: 'claude', sessionId: THREAD, uuid: 'turn-1-reply' },
        {
          kind: 'message',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'Prior Claude reply.' }]
        },
        { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
      )
    await current.host.flushStreamedEvents(SESSION)
    await current.settleAccepted(firstId, 'one')
    await waitForIdleLoop(current)

    // Switch to pelago-direct first, then inject a stale legacy providerHandoff as if migrated from an older build.
    const switched = await current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
      envelope: {
        ...current.envelope(
          { agent: 'pelago-direct' },
          'agentSession.switchProvider',
          hostTestOperationId()
        ),
        expectedRuntimeFence: currentFence(current)
      },
      agent: 'pelago-direct',
      accountHome: directHome
    })
    expect(switched).toMatchObject({ ok: true })

    await current.store.updateRecord(SESSION, {
      kind: 'commit-same-provider-switch',
      commit: {
        replaceOptions: false,
        updateModelFabric: false,
        forceIsolateHandle: true,
        handoff: {
          fromProvider: 'claude',
          toProvider: 'pelago-direct',
          switchedAt: Date.now(),
          contextRequired: true,
          mode: 'excerpt'
        },
        now: Date.now()
      }
    })
    expect(current.store.getRecord(SESSION)?.providerHandoff?.contextRequired).toBe(true)

    const dispatchBefore = current.dispatch.mock.calls.length
    const followUp = current.send('Direct turn with stale handoff', undefined, {
      fence: currentFence(current)
    })
    expect(await followUp.result).toMatchObject({ ok: true })
    await eventually(() => expect(current.dispatch.mock.calls.length).toBe(dispatchBefore + 1))

    const sentText = dispatchedText(current.dispatch.mock.calls[dispatchBefore]!)
    expect(sentText).toBe('Direct turn with stale handoff')
    expect(sentText).not.toContain('[Conversation context carried over')
    expect(current.store.getRecord(SESSION)?.providerHandoff).toBeUndefined()
  })
})
