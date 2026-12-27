// Regression fence: checkpoint summaries obey tier and exclusion policy, and run on a default install.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lockModelPolicyFailClosed } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelClassificationOverride,
  PelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { HandoffCheckpointRunner } from './pelago-handoff-checkpoint'

const state = vi.hoisted(() => ({
  policy: null as unknown,
  overrides: [] as unknown,
  runner: null as unknown,
  cliRequests: 0
}))

vi.mock('./pelago-model-registry-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./pelago-model-registry-store')>()),
  readCompanyModelPolicy: async () => state.policy,
  readModelCatalogOverrides: async () => {
    if (state.overrides instanceof Error) {
      throw state.overrides
    }
    return state.overrides
  }
}))
vi.mock('./pelago-handoff-checkpoint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./pelago-handoff-checkpoint')>()),
  registerHandoffCheckpointRunner: (runner: unknown) => {
    state.runner = runner
  }
}))
vi.mock('../../text-generation/commit-message-text-generation', () => ({
  resolveCommitMessageSettings: () => {
    state.cliRequests += 1
    return { ok: false }
  }
}))

import { registerDefaultHandoffCheckpointHooks } from './pelago-handoff-checkpoint-runner'
import { tryRunHandoffCheckpointViaModelFabric } from './pelago-model-subrun-http'

type Tier = 'economy' | 'balanced' | 'frontier'

function armProvider(models: readonly { id: string; tier: Tier }[]) {
  const svc = getHostModelFabricService()
  vi.spyOn(svc.store, 'listProviders').mockResolvedValue({
    providers: [
      {
        id: 'p1',
        label: 'P1',
        presetId: 'openai',
        protocol: 'openai-chat',
        baseUrl: 'https://api.example.com/v1',
        authHeaderMode: 'bearer',
        enabled: true,
        keys: [{ keyId: 'k1', label: 'k', maskedTail: 'x', enabled: true, order: 0, addedAt: 1 }],
        models: models.map((model) => ({ ...model, enabled: true })),
        failover: { cooldownMs: 1, maxAttempts: 1 },
        createdAt: 1,
        updatedAt: 1
      }
    ],
    routeGroups: [],
    recoveredFromBackup: false
  })
  return vi
    .spyOn(svc, 'completeIrText')
    .mockResolvedValue({ providerId: 'p1', modelId: 'm', text: 'summary' } as Awaited<
      ReturnType<typeof svc.completeIrText>
    >)
}

const signal = (): AbortSignal => new AbortController().signal
const FRONTIER_ONLY = [{ id: 'big', tier: 'frontier' }] as const
const runtime = (bots: readonly object[] = []): OrcaRuntimeService =>
  ({
    bots: { list: () => bots },
    pelagoOrg: { listDepartments: async () => [] },
    requireStore: () => ({ getSettings: () => ({}) })
  }) as unknown as OrcaRuntimeService

function registeredRunner(bots?: readonly object[]): HandoffCheckpointRunner {
  registerDefaultHandoffCheckpointHooks(runtime(bots))
  return state.runner as HandoffCheckpointRunner
}

beforeEach(() => {
  state.policy = null
  state.overrides = []
  state.runner = null
  state.cliRequests = 0
})
afterEach(() => vi.restoreAllMocks())

describe('checkpoint model selection', () => {
  it('uses no model above company maxTier', async () => {
    const complete = armProvider(FRONTIER_ONLY)
    state.policy = { maxTier: 'balanced' } satisfies PelagoModelPolicy
    expect(await tryRunHandoffCheckpointViaModelFabric('p', signal())).toBeNull()
    expect(complete).not.toHaveBeenCalled()
  })

  it('still picks a permitted model when a disallowed one is also ready', async () => {
    const complete = armProvider([...FRONTIER_ONLY, { id: 'mid', tier: 'balanced' }])
    state.policy = { maxTier: 'balanced' } satisfies PelagoModelPolicy
    await tryRunHandoffCheckpointViaModelFabric('p', signal())
    expect(complete.mock.calls[0]?.[0].selection).toEqual({ providerId: 'p1', modelId: 'mid' })
  })

  it('applies the stricter of company and caller tiers', async () => {
    const complete = armProvider([...FRONTIER_ONLY, { id: 'mid', tier: 'balanced' }])
    await tryRunHandoffCheckpointViaModelFabric('p', signal(), { allowedTiers: ['economy'] })
    expect(complete).not.toHaveBeenCalled()
  })

  it('stays on economy when the policy file is corrupt', async () => {
    const complete = armProvider(FRONTIER_ONLY)
    state.policy = lockModelPolicyFailClosed({})
    expect(await tryRunHandoffCheckpointViaModelFabric('p', signal())).toBeNull()
    expect(complete).not.toHaveBeenCalled()
  })

  it('skips excluded models, and calls none when exclusions cannot be read', async () => {
    const complete = armProvider(FRONTIER_ONLY)
    state.overrides = [
      { pattern: 'pelago-direct::big', matchKind: 'exact', tier: 'excluded', updatedAt: 1 }
    ] satisfies PelagoModelClassificationOverride[]
    expect(await tryRunHandoffCheckpointViaModelFabric('p', signal())).toBeNull()
    state.overrides = new Error('corrupt overrides')
    expect(await tryRunHandoffCheckpointViaModelFabric('p', signal())).toBeNull()
    expect(complete).not.toHaveBeenCalled()
  })
})

describe('smart handoff runner', () => {
  it('runs on a default install that has no policy file', async () => {
    const complete = armProvider(FRONTIER_ONLY)
    expect((await registeredRunner()('p', signal()))?.text).toBe('summary')
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('never falls back to an external CLI on a default install', async () => {
    armProvider([])
    expect(await registeredRunner()('p', signal())).toBeNull()
    expect(state.cliRequests).toBe(0)
    state.policy = {} satisfies PelagoModelPolicy
    expect(await registeredRunner()('p', signal())).toBeNull()
    expect(state.cliRequests).toBe(1)
  })

  it('calls nothing when the policy file is corrupt', async () => {
    const complete = armProvider([{ id: 'small', tier: 'economy' }])
    state.policy = lockModelPolicyFailClosed({})
    expect(await registeredRunner()('p', signal())).toBeNull()
    expect(complete).not.toHaveBeenCalled()
  })

  it("obeys the employee's own maxTier", async () => {
    const complete = armProvider(FRONTIER_ONLY)
    const runner = registeredRunner([{ id: 'b1', name: 'B', modelPolicy: { maxTier: 'economy' } }])
    expect(await runner('p', signal(), { botId: 'b1' })).toBeNull()
    expect(complete).not.toHaveBeenCalled()
  })
})
