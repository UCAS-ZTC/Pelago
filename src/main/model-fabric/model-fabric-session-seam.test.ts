// High-value invariants for the unified AgentSessionRecord.modelFabric seam (workspace + bot).
import { isPooledHandleInvalidatedByClear } from '../../shared/agent-session/lifecycle/provider-switch/pelago-provider-handle-pool'
import { describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import {
  isPersistedAgentSessionObservationRecord,
  type AgentSessionRecord
} from '../../shared/agent-session/lifecycle/agent-session-record'
import { structuredAgentSessionCreateFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  claudeProviderHandle,
  codexProviderHandle
} from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { encodeAgentSessionRecord } from '../../shared/agent-session/lifecycle/records/agent-session-record-stored-form'
import { isValidModelFabricSelection } from '../../shared/model-fabric/model-fabric-identifiers'
import { foundAgentSessionRecord } from '../runtime/agent-session/records/agent-session-record-founding'
import {
  commitAgentSessionProviderSwitch,
  commitAgentSessionSameProviderSwitch
} from '../runtime/agent-session/records/agent-session-record-provider-switch'
import { resolveEffectiveRecordModelFabric } from './model-fabric-usage-costing'

const CLAUDE_HOME = { variable: 'CLAUDE_CONFIG_DIR', path: '/home/dev/.claude' } as const
const CODEX_HOME = { variable: 'CODEX_HOME', path: '/home/dev/.codex' } as const

function makeBot(modelFabric?: { providerId: string; modelId: string }): Bot {
  return {
    id: 'bot_alpha',
    name: 'Alpha',
    hostId: 'local',
    folder: 'alpha',
    folderWorkspaceId: 'ws_alpha',
    agent: 'claude',
    avatar: null,
    paused: false,
    permissionMode: 'ask',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: 'session_alpha_1234',
    linear: null,
    github: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...(modelFabric ? { modelFabric } : {})
  }
}

function makeBaseRecord(overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  const founded = foundAgentSessionRecord(
    {
      sessionId: 'session_alpha_1234',
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: 'ws_1',
        workspaceKind: 'git-worktree'
      },
      provider: 'claude',
      accountHome: CLAUDE_HOME,
      ...(overrides.modelFabric !== undefined ? { modelFabric: overrides.modelFabric } : {})
    },
    { claimKeyId: 'claim-key-1', now: 1_800_000_000_000 }
  )
  return {
    ...founded,
    providerHandleChain: [
      {
        linkId: 'link-1',
        handle: claudeProviderHandle('cli-1', null),
        origin: 'created',
        mintedAtFence: 1,
        observedAt: 1_800_000_000_000
      }
    ],
    ...overrides
  }
}

describe('AgentSessionRecord.modelFabric seam invariants', () => {
  it('resolves workspace sessions without botId, honors bot override & explicit null opt-out', () => {
    const bot = makeBot({ providerId: 'deepseek', modelId: 'deepseek-chat' })

    const workspace = resolveEffectiveRecordModelFabric(null, {
      sessionId: 'ws_session_1234',
      provider: 'codex',
      modelFabric: { providerId: 'pelago-group', modelId: 'coding' }
    })
    expect(workspace).toEqual({
      agent: 'codex',
      explicit: true,
      selection: { providerId: 'pelago-group', modelId: 'coding' }
    })
    expect(workspace?.botId).toBeUndefined()

    const botOverride = resolveEffectiveRecordModelFabric(bot, {
      sessionId: 'session_alpha_1234',
      provider: 'antigravity',
      modelFabric: { providerId: 'gemini', modelId: 'gemini-2.5-pro' }
    })
    expect(botOverride).toEqual({
      agent: 'antigravity',
      botId: 'bot_alpha',
      explicit: true,
      selection: { providerId: 'gemini', modelId: 'gemini-2.5-pro' }
    })

    const optOut = resolveEffectiveRecordModelFabric(bot, {
      sessionId: 'session_alpha_1234',
      provider: 'claude',
      modelFabric: null
    })
    expect(optOut).toBeNull()

    const nativeOnly = resolveEffectiveRecordModelFabric(null, {
      sessionId: 'ws_session_1234',
      provider: 'cursor',
      modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' }
    })
    expect(nativeOnly).toBeNull()

    const inherited = resolveEffectiveRecordModelFabric(bot, {
      sessionId: 'session_alpha_1234',
      provider: 'claude'
    })
    expect(inherited).toEqual({
      agent: 'claude',
      botId: 'bot_alpha',
      selection: { providerId: 'deepseek', modelId: 'deepseek-chat' }
    })
  })

  it('validates persisted modelFabric strictly and rejects malformed/extra-key objects', () => {
    expect(isValidModelFabricSelection({ providerId: 'deepseek', modelId: 'deepseek-chat' })).toBe(
      true
    )
    expect(isValidModelFabricSelection({ providerId: 'pelago-group', modelId: 'fast' })).toBe(true)
    expect(isValidModelFabricSelection({ providerId: '__proto__', modelId: 'deepseek-chat' })).toBe(
      false
    )
    expect(
      isValidModelFabricSelection({ providerId: 'deepseek', modelId: ' deepseek-chat ' })
    ).toBe(false)
    expect(isValidModelFabricSelection({ providerId: 'deepseek', modelId: 'bad\nmodel' })).toBe(
      false
    )
    expect(isValidModelFabricSelection({ providerId: 'deepseek', modelId: 'x', extra: true })).toBe(
      false
    )

    const validNull = encodeAgentSessionRecord(
      makeBaseRecord({ modelFabric: null, providerHandleChain: [] })
    )
    expect(isPersistedAgentSessionObservationRecord(validNull)).toBe(true)
    const validObj = encodeAgentSessionRecord(
      makeBaseRecord({
        modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
        providerHandleChain: []
      })
    )
    expect(isPersistedAgentSessionObservationRecord(validObj)).toBe(true)
    expect(
      isPersistedAgentSessionObservationRecord({
        ...encodeAgentSessionRecord(makeBaseRecord({ providerHandleChain: [] })),
        modelFabric: { providerId: 'BAD ID!', modelId: 'x' }
      })
    ).toBe(false)
  })

  it('prevents native handle pooling/restore when switching into or out of Model Fabric', () => {
    const nativeRecord = makeBaseRecord()
    const switchedToFabric = commitAgentSessionProviderSwitch(nativeRecord, {
      provider: 'codex',
      accountHome: CODEX_HOME,
      modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
      switchedAtPosition: { epoch: 'e1', sequence: 4 },
      now: 2000
    })
    expect(switchedToFabric.modelFabric).toEqual({
      providerId: 'deepseek',
      modelId: 'deepseek-chat'
    })
    // Outgoing native handle was pooled since outgoing had no modelFabric.
    expect(switchedToFabric.providerHandlePool?.length).toBe(1)

    const byokWithHandle = makeBaseRecord({
      provider: 'codex',
      accountHome: CODEX_HOME,
      modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
      providerHandleChain: [
        {
          linkId: 'byok-link',
          handle: codexProviderHandle('thr-1'),
          origin: 'created',
          mintedAtFence: 2,
          observedAt: 1_800_000_002_000
        }
      ],
      providerHandlePool: switchedToFabric.providerHandlePool,
      lease: { ...nativeRecord.lease, runtimeFence: 2 }
    })
    const switchedBackNative = commitAgentSessionProviderSwitch(byokWithHandle, {
      provider: 'claude',
      accountHome: CLAUDE_HOME,
      modelFabric: null,
      restorePooledHandle: true,
      switchedAtPosition: { epoch: 'e1', sequence: 6 },
      now: 3000
    })
    expect(switchedBackNative.modelFabric).toBeNull()
    // Must not restore native handle chain directly out of a Model Fabric session.
    expect(switchedBackNative.providerHandleChain).toEqual([])
    // Must not pool the outgoing BYOK codex handle.
    expect(switchedBackNative.providerHandlePool?.some((h) => h.provider === 'codex')).toBe(false)

    // Same-provider Model Fabric switch must atomically bump fence & isolate prior handle chain.
    const sameProvider = commitAgentSessionSameProviderSwitch(nativeRecord, {
      replaceOptions: true,
      modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
      updateModelFabric: true,
      now: 4000
    })
    expect(sameProvider.lease.runtimeFence).toBe(nativeRecord.lease.runtimeFence + 1)
    expect(sameProvider.providerHandleChain).toEqual([])
    expect(sameProvider.providerContextBoundary?.afterFence).toBe(sameProvider.lease.runtimeFence)
    expect(sameProvider.modelFabric).toEqual({
      providerId: 'deepseek',
      modelId: 'deepseek-chat'
    })
    expect(isValidModelFabricSelection({ providerId: 'deepseek', modelId: 'constructor' })).toBe(
      false
    )

    // Inherited incoming/outgoing flags block native handle reuse & forceIsolateHandle bumps fence.
    const intoInherited = commitAgentSessionProviderSwitch(nativeRecord, {
      provider: 'claude',
      accountHome: CLAUDE_HOME,
      incomingModelFabricActive: true,
      restorePooledHandle: true,
      switchedAtPosition: { epoch: 'e1', sequence: 8 },
      now: 5000
    })
    expect(intoInherited.providerHandleChain).toEqual([])
    const forcedSameProvider = commitAgentSessionSameProviderSwitch(nativeRecord, {
      replaceOptions: true,
      updateModelFabric: true,
      forceIsolateHandle: true,
      switchedAtPosition: { epoch: 'e1', sequence: 9 },
      handoff: {
        fromProvider: 'claude',
        toProvider: 'claude',
        contextRequired: true,
        mode: 'excerpt',
        switchedAt: 6000
      },
      now: 6000
    })
    expect(forcedSameProvider.lease.runtimeFence).toBe(nativeRecord.lease.runtimeFence + 1)
    expect(forcedSameProvider.providerHandleChain).toEqual([])
    expect(forcedSameProvider.providerContextBoundary?.afterFence).toBe(
      forcedSameProvider.lease.runtimeFence
    )
    expect(forcedSameProvider.providerHandoff?.contextRequired).toBe(true)
    expect(forcedSameProvider.providerSwitchedAt).toEqual({ epoch: 'e1', sequence: 9 })
    // `fabric:` boundary must NOT invalidate warm pooled handles for other CLI harnesses.
    expect(
      isPooledHandleInvalidatedByClear(
        { savedAt: 1000 },
        forcedSameProvider.providerContextBoundary
      )
    ).toBe(false)
    // Subsequent isolated same-provider switch without `handoff` must strip stale `providerHandoff`.
    const strippedHandoff = commitAgentSessionSameProviderSwitch(forcedSameProvider, {
      replaceOptions: true,
      updateModelFabric: true,
      forceIsolateHandle: true,
      now: 7000
    })
    expect(strippedHandoff.providerHandoff).toBeUndefined()
  })

  it('preserves blank-create fingerprint when modelFabric is omitted and changes it when set', () => {
    const base = {
      sessionId: 'session_alpha_1234',
      worktree: 'id:ws_1',
      agent: 'claude' as const
    }
    const omitted = structuredAgentSessionCreateFingerprint(base)
    const explicitUndef = structuredAgentSessionCreateFingerprint({
      ...base,
      modelFabric: undefined
    })
    const withFabric = structuredAgentSessionCreateFingerprint({
      ...base,
      modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' }
    })
    expect(explicitUndef).toBe(omitted)
    expect(withFabric).not.toBe(omitted)
  })
})
