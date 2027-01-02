// The record of a chat when its own program begins a fresh conversation, and when it goes back: for both programs that
// keep their own thread.
import { describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { agentSessionProviderHandleChainHead } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { codexProviderHandle } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { heldProviderThreads } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-left-threads'
import { commitAgentSessionSameProviderSwitch } from './agent-session-record-same-provider-switch'

const FRESH = { replaceOptions: false, updateModelFabric: false, forceIsolateHandle: true, now: 50 } as const

const chatOn = (provider: 'codex' | 'antigravity'): AgentSessionRecord =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a commit reads and keeps only these fields.
  ({
    sessionId: 'chat',
    provider,
    options: { model: 'group/gm' },
    instructionsKey: 'rules',
    providerHandleChain: [
      {
        linkId: 'link-1',
        handle: provider === 'codex' ? codexProviderHandle('old') : { transport: 'acp', agent: provider, nativeId: 'old' },
        origin: 'created',
        mintedAtFence: 1,
        observedAt: 1
      }
    ],
    lease: { runtimeFence: 1, ownerProcess: null, claimStatus: 'released', provenHandleLinkId: 'link-1' }
  }) as unknown as AgentSessionRecord

describe.each(['codex', 'antigravity'] as const)('on %s', (provider) => {
  const before = chatOn(provider)
  const fresh = commitAgentSessionSameProviderSwitch(before, {
    ...FRESH,
    beginsAfresh: true,
    handoff: {
      fromProvider: provider,
      toProvider: provider,
      switchedAt: FRESH.now,
      mode: 'folded',
      contextRequired: true,
      previousHandleChain: withLeft(before)
    }
  })

  it('a fresh conversation has no thread to resume, and the chat still names the one it left', () => {
    expect(agentSessionProviderHandleChainHead(fresh.providerHandleChain)).toBeNull()
    expect(heldProviderThreads(fresh).map(({ handle }) => handle.nativeId)).toEqual(['old'])
    expect(fresh.options).toEqual(before.options)
    expect(fresh.lease.runtimeFence).toBeGreaterThan(before.lease.runtimeFence)
  })

  it('going back resumes the thread as it was', () => {
    const back = commitAgentSessionSameProviderSwitch(fresh, { ...FRESH, returnsToPrevious: true })
    expect(back.providerHandleChain).toEqual(before.providerHandleChain)
    expect(back.leftProviderThreads).toBeUndefined()
    expect(back.providerHandoff).toBeUndefined()
    expect(() => commitAgentSessionSameProviderSwitch(back, { ...FRESH, returnsToPrevious: true })).toThrow()
  })
})

function withLeft(record: AgentSessionRecord) {
  return commitAgentSessionSameProviderSwitch(record, { ...FRESH, beginsAfresh: true }).leftProviderThreads![0]!.handleChain
}
