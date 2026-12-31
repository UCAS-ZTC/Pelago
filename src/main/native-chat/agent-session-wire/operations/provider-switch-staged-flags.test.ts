// Regression tests for D021 and D022:
// Staged provider switches preserve `outgoingModelFabricActive` and `forceRestart` so committing
// after the outgoing turn finishes never resurrects stale pre-Model-Routing-Center handles.
import { describe, expect, it, vi } from 'vitest'
import type * as ModelFabricSwitchModule from './structured-agent-session-model-fabric-switch'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionPendingProviderSwitch } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import {
  applySameProviderSwitchOptions,
  commitPendingSameProviderSwitch,
  type ProviderSwitchHostContext
} from './structured-agent-session-provider-switch-readiness'
import {
  commitPendingStructuredAgentSessionProviderSwitch,
  switchStructuredAgentSessionProvider
} from './structured-agent-session-provider-switch'

vi.mock('./structured-agent-session-mutation-context', () => ({
  mutateStructuredAgentSession: async (
    _context: unknown,
    _caller: unknown,
    _envelope: unknown,
    plan: { run: () => Promise<unknown> }
  ) => plan.run()
}))

vi.mock('../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release', () => ({
  isAgentSessionProviderSwitchReleased: () => true
}))

vi.mock('../observations/structured-agent-session-read-work', () => ({
  readHostStructuredAgentSessionWork: vi.fn(async (_host, _id, kind) => {
    if (kind.kind === 'state') {
      return {
        state: {
          activeTurn: stateRef.busy ? { turnId: 't-active' } : null,
          owedEnteredSubmissions: [],
          commandAdmission: { promptPending: false }
        }
      }
    }
    return { activeTurns: [], pendingPrompts: [] }
  })
}))

vi.mock('../../../model-fabric/model-fabric-runtime-service', () => ({
  revokeHostModelFabricSessionFence: vi.fn()
}))

vi.mock('./structured-agent-session-model-fabric-switch', async (importOriginal) => {
  const actual = await importOriginal<typeof ModelFabricSwitchModule>()
  return {
    ...actual,
    isRecordModelFabricActive: () => false,
    isTargetModelFabricActive: () => false,
    buildSameProviderFabricHandoff: vi.fn(async () => ({})),
    syncSessionParamsFence: vi.fn()
  }
})

const stateRef = { busy: true }

function makeRecord(overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  return {
    sessionId: 'sess-sw-1',
    provider: 'codex',
    location: { executionHostId: 'local', wslDistro: null, workspaceId: 'folder:fw-1' },
    accountHome: { variable: 'CODEX_HOME', path: '/home/u/.codex' },
    options: { model: 'gpt-5.4' },
    providerHandleChain: [],
    lease: { runtimeFence: 2, claimStatus: 'released', ownerProcess: null },
    ...overrides
  } as unknown as AgentSessionRecord
}

function makeHostContext(initialRecord: AgentSessionRecord) {
  let record = initialRecord
  const updateCalls: unknown[] = []
  const journal = {
    cursor: () => ({ epoch: 'e1', sequence: 5 }),
    physicalCursor: () => ({ epoch: 'e1', sequence: 5 }),
    reads: {
      continuationContext: vi.fn(async () => ({ items: [] })),
      input: vi.fn(async () => ({ submissions: [] })),
      operationWindow: vi.fn(async () => ({ snapshot: { items: [], submissions: [] } }))
    },
    queuedMessages: {
      waitingCount: () => 0,
      list: async () => []
    },
    appendItem: vi.fn(async () => {}),
    appendTombstone: vi.fn(async () => {}),
    readAllItems: vi.fn(async () => []),
    readRecentItems: vi.fn(async () => []),
    operationWindow: vi.fn(async () => ({ snapshot: { items: [], submissions: [] } }))
  }
  const session = {
    child: null,
    journal,
    params: { fence: record.lease.runtimeFence }
  }
  const context = {
    deps: {
      store: {
        getRecord: () => record,
        getConversation: () => record,
        requireWritableRecord: () => record,
        updateRecord: vi.fn(async (_id: string, mutation: Record<string, unknown>) => {
          updateCalls.push(mutation)
          if (mutation.kind === 'stage-provider-switch') {
            record = {
              ...record,
              pendingProviderSwitch: mutation.pending as AgentSessionPendingProviderSwitch
            }
          } else if (mutation.kind === 'commit-provider-switch' || mutation.kind === 'commit-same-provider-switch') {
            const { pendingProviderSwitch: _drop, ...rest } = record
            record = {
              ...rest,
              lease: { ...record.lease, runtimeFence: record.lease.runtimeFence + 1 }
            }
          }
          return record
        })
      },
      agents: {
        definition: () => ({ options: [{ key: 'model' }] })
      },
      adapter: {
        supportsCreate: () => true
      }
    },
    sessions: new Map([['sess-sw-1', session]]),
    serialize: async <T,>(_id: string, fn: () => Promise<T>) => fn(),
    openConversation: vi.fn(async () => session),
    publish: vi.fn(),
    publishWorkChanged: vi.fn(),
    publishStatus: vi.fn(),
    readChildWork: () => [],
    childWorkOpen: () => false,
    readStopping: async () => false,
    stopAgent: vi.fn(async () => {}),
    now: () => 1_700_000_000_000
  } as unknown as ProviderSwitchHostContext & {
    getRecord: () => AgentSessionRecord
  }
  return { context, session, updateCalls, getRecord: () => record }
}

describe('staged provider switch preserves outgoingModelFabricActive and forceRestart (D021/D022)', () => {
  it('stages and commits same-provider forceRestart + outgoingModelFabricActive so handles are isolated', async () => {
    stateRef.busy = true
    const { context, session, updateCalls, getRecord } = makeHostContext(makeRecord())

    const staged = await applySameProviderSwitchOptions(
      context,
      'sess-sw-1',
      session as never,
      getRecord(),
      { model: 'gpt-5.4' },
      true,
      1_700_000_000_000,
      true,
      undefined,
      true
    )
    expect(staged.applied).toBe('pending')

    const pending = getRecord().pendingProviderSwitch
    expect(pending?.forceRestart).toBe(true)
    expect(pending?.outgoingModelFabricActive).toBe(true)

    // Turn finishes after live Model Routing Center grant was already revoked (`isRecordModelFabricActive === false`).
    stateRef.busy = false
    await commitPendingSameProviderSwitch(
      context,
      'sess-sw-1',
      session as never,
      getRecord(),
      pending!,
      false
    )
    const commitCall = updateCalls.find(
      (c) => (c as { kind?: string }).kind === 'commit-same-provider-switch'
    ) as { commit?: { forceIsolateHandle?: boolean } } | undefined
    expect(commitCall?.commit?.forceIsolateHandle).toBe(true)
  })

  it('stages and commits cross-provider outgoingModelFabricActive so stale pre-routing handles are not resurrected', async () => {
    stateRef.busy = true
    const initial = makeRecord({
      provider: 'codex',
      modelFabric: undefined
    })
    const { context, updateCalls, getRecord } = makeHostContext(initial)

    // Directly test staging via switchStructuredAgentSessionProvider + later commit via commitPendingStructuredAgentSessionProviderSwitch.
    const res = await switchStructuredAgentSessionProvider(
      {
        ...context,
        recordLedger: {
          run: async <T,>(_k: unknown, fn: () => Promise<T>) => fn()
        },
        assertWriteAccess: () => {},
        acquireWriteLease: async () => ({ release: () => {} })
      } as never,
      { kind: 'desktop-renderer' } as never,
      {
        envelope: {
          sessionId: 'sess-sw-1',
          operationId: 'op-switch-1',
          expectedRuntimeFence: 2
        } as never,
        agent: 'claude',
        accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/home/u/.claude' },
        outgoingModelFabricActive: true
      }
    )
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value.applied).toBe('pending')
    }
    expect(getRecord().pendingProviderSwitch?.outgoingModelFabricActive).toBe(true)

    stateRef.busy = false
    const committed = await commitPendingStructuredAgentSessionProviderSwitch(context, 'sess-sw-1')
    expect(committed).toBe(true)
    const commitCall = updateCalls.find(
      (c) => (c as { kind?: string }).kind === 'commit-provider-switch'
    ) as { commit?: { outgoingModelFabricActive?: boolean } } | undefined
    expect(commitCall?.commit?.outgoingModelFabricActive).toBe(true)
  })
})
