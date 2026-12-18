// Regression tests for Round 3 Area F & I-03 backend fixes (F-01, I-03, F-06, F-07, F-08).
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { ModelFabricProvider } from '../../../shared/model-fabric/model-fabric-schemas'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoArtifactsStore } from '../pelago-artifacts/pelago-artifacts-store'
import { extractGroundedWithModelFabric } from '../../pelago-grounding/pelago-grounded-extractor'
import { resolveExtractionModelSelection } from '../../pelago-grounding/pelago-grounded-model-selection'
import * as providerStoreMod from '../../model-fabric/model-fabric-provider-store'
import * as fabricSvcMod from '../../model-fabric/model-fabric-runtime-service'
import * as routerMod from '../pelago-model-routing/pelago-model-router-runtime'
import * as registryStoreMod from '../pelago-model-routing/pelago-model-registry-store'
import * as usageRecMod from '../pelago-model-routing/pelago-model-usage-recorder'
import { tryExecuteDirectHttpPipelineStep } from './pelago-pipeline-direct-step'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { tryExecuteGroundedExtractStep } from './pelago-pipeline-extract-step'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const pipeStores: PelagoPipelinesStore[] = []
const artStores: PelagoArtifactsStore[] = []

afterEach(() => {
  vi.restoreAllMocks()
  while (pipeStores.length > 0) {
    pipeStores.pop()?.dispose()
  }
  while (artStores.length > 0) {
    artStores.pop()?.dispose()
  }
})

function openPipeStore() {
  const raw = PelagoPipelinesStore.open(':memory:')
  pipeStores.push(raw)
  return inProcessPelagoPipelines(() => raw)
}

function makeProvider(overrides: Partial<ModelFabricProvider> = {}): ModelFabricProvider {
  return {
    id: 'fake-local',
    label: 'Fake Local Gateway',
    presetId: 'custom',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:18799/v1',
    authHeaderMode: 'none',
    enabled: true,
    keyStrategy: 'order',
    failover: { cooldownMs: 1_000, maxAttempts: 1 },
    keys: [],
    models: [
      {
        id: 'fake-chat',
        enabled: true,
        tier: 'balanced',
        pricing: { inputPer1MUsd: 100, outputPer1MUsd: 200 }
      }
    ],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeBot(): Bot {
  return {
    id: 'bot-1',
    name: 'Analyst',
    agent: 'pelago-direct',
    folder: 'bot-1',
    paused: false
  } as Bot
}

function makeRun(overrides: Partial<PelagoPipelineRun> = {}): PelagoPipelineRun {
  const now = Date.now()
  return {
    runId: 'prun_area_f_123456789',
    pipelineId: 'pipe-f',
    pipelineVersion: 1,
    pipelineName: 'Area F Test',
    status: 'working',
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    parentRunId: null,
    pipelineDepth: 0,
    correlationId: 'corr-f',
    worktreeId: null,
    dryRunSinks: false,
    modelOverrides: [],
    input: {},
    state: {},
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0,
    startedAt: now,
    updatedAt: now,
    settledAt: null,
    createdAt: now,
    ...overrides
  }
}

function makeDef(
  pipelineId: string,
  steps: PelagoPipelineNode[],
  overrides: Partial<PelagoPipelineDefinition> = {}
): PelagoPipelineDefinition {
  const now = Date.now()
  return {
    pipelineId,
    name: `Pipe ${pipelineId}`,
    description: null,
    ownerBotId: null,
    enabled: true,
    version: 1,
    defaultState: {},
    maxTotalCostUsd: 5,
    maxDurationMs: 60_000,
    maxConcurrentRuns: 4,
    cooldownMs: 0,
    rootNode: { id: 'root', kind: 'sequence', steps },
    schedule: null,
    createdAt: now,
    updatedAt: now,
    ...overrides
  }
}

describe('Round 3 Area F & I-03 Backend Fixes', () => {
  it('[F-01 & I-03] bills priced loopback providers, trips maxTotalCostUsd cap, keeps unpriced Ollama free, and parses catalog modelSpec', async () => {
    const pricedLocal = makeProvider({
      id: 'fake-local',
      baseUrl: 'http://127.0.0.1:18799/v1',
      models: [
        {
          id: 'fake-chat',
          enabled: true,
          tier: 'balanced',
          pricing: { inputPer1MUsd: 1000, outputPer1MUsd: 2000 }
        }
      ]
    })
    const freeOllama = makeProvider({
      id: 'ollama',
      presetId: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      models: [{ id: 'qwen2.5:14b', enabled: true, tier: 'economy' }]
    })
    const providers = [pricedLocal, freeOllama]

    vi.spyOn(registryStoreMod, 'readModelCatalogOverrides').mockResolvedValue([])
    vi.spyOn(providerStoreMod, 'getHostModelFabricProviderStore').mockReturnValue({
      getProvider: async (id: string) => providers.find((p) => p.id === id) ?? null,
      listProviders: async () => ({ providers, routeGroups: [] })
    } as never)
    vi.spyOn(routerMod, 'resolveBotModelRouteRuntime').mockResolvedValue({
      decision: {
        agent: 'pelago-direct',
        providerId: 'fake-local',
        model: 'fake-chat',
        tier: 'balanced'
      }
    } as never)
    const recordUsageSpy = vi
      .spyOn(usageRecMod, 'recordSubrunModelUsageSafe')
      .mockResolvedValue(undefined)
    const completeIrText = vi.fn(async (meta: { selection: { providerId: string; modelId: string } }) => ({
      providerId: meta.selection.providerId,
      modelId: meta.selection.modelId,
      protocol: 'openai-chat' as const,
      text: '{"summary":"ok"}',
      response: { parts: [], stopReason: 'end_turn', usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheCreationTokens: 0 } },
      usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheCreationTokens: 0 }
    }))
    vi.spyOn(fabricSvcMod, 'getHostModelFabricService').mockReturnValue({
      setBotResolver: () => undefined,
      completeIrText
    } as never)

    const bot = makeBot()
    const runtime = { bots: { list: () => [bot] } } as never
    const stepNode = {
      id: 's1',
      kind: 'agent_step' as const,
      title: 'Analyze',
      botTarget: 'bot-1',
      executionMode: 'direct_http' as const,
      promptTemplate: 'Analyze'
    }

    // 1. Priced 127.0.0.1 provider with catalog spec `pelago-direct@fake-local::fake-chat`:
    //    1000 in @ $1000/1M ($1.00) + 500 out @ $2000/1M ($1.00) = $2.00 (NOT $0!).
    const pricedOut = await tryExecuteDirectHttpPipelineStep({
      runtime,
      run: makeRun(),
      node: stepNode,
      bot,
      stepExecId: 'pstep_1',
      prompt: 'Analyze',
      policyCeiling: 'frontier',
      effectiveModelSpec: 'pelago-direct@fake-local::fake-chat',
      timeoutMs: 10_000,
      vaultSecrets: [],
      signal: new AbortController().signal,
      parseOutput: (t) => JSON.parse(t)
    })
    expect(completeIrText).toHaveBeenLastCalledWith(
      expect.objectContaining({ selection: { providerId: 'fake-local', modelId: 'fake-chat' } }),
      expect.anything()
    )
    expect(pricedOut?.costUsd).toBe(2)
    expect(recordUsageSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ billingKindOverride: 'api', reportedCostUsd: 2 })
    )

    // 2. Unpriced local Ollama model via `ollama/qwen2.5:14b` still bills $0 / local!
    const freeOut = await tryExecuteDirectHttpPipelineStep({
      runtime,
      run: makeRun(),
      node: stepNode,
      bot,
      stepExecId: 'pstep_2',
      prompt: 'Analyze',
      policyCeiling: 'frontier',
      effectiveModelSpec: 'ollama/qwen2.5:14b',
      timeoutMs: 10_000,
      vaultSecrets: [],
      signal: new AbortController().signal,
      parseOutput: (t) => JSON.parse(t)
    })
    expect(freeOut?.costUsd).toBe(0)
    expect(recordUsageSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ billingKindOverride: 'local', reportedCostUsd: 0 })
    )

    // 3. Real cost from step 1 trips maxTotalCostUsd ($0.001) BEFORE step 2 runs!
    const store = openPipeStore()
    let step2Called = false
    const engine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (_ctx, node) => {
        if (node.id === 's2') {
          step2Called = true
        }
        return pricedOut!
      },
      evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })
    await store.upsertDefinition(
      makeDef(
        'pipe-cap-trip',
        [
          { id: 's1', kind: 'agent_step', title: 'Step 1', botTarget: 'bot-1', promptTemplate: '1' },
          { id: 's2', kind: 'agent_step', title: 'Step 2', botTarget: 'bot-1', promptTemplate: '2' }
        ],
        { maxTotalCostUsd: 0.001 }
      )
    )
    const started = await engine.startRun({
      pipelineId: 'pipe-cap-trip',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(started.runId)
    expect(settled?.status).toBe('failed')
    expect(settled?.errorMessage).toMatch(/maxTotalCostUsd/i)
    expect(step2Called).toBe(false)
  })

  it('[I-03 & F-08] resolves catalog/slash modelSpecs and propagates measured usage & provider cost through grounded extract', async () => {
    const pricedLocal = makeProvider({
      id: 'fake-local',
      baseUrl: 'http://127.0.0.1:18799/v1',
      models: [
        {
          id: 'fake-chat',
          enabled: true,
          tier: 'economy',
          pricing: { inputPer1MUsd: 20, outputPer1MUsd: 60 }
        }
      ]
    })
    const openrouter = makeProvider({
      id: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      models: [{ id: 'anthropic/claude-3.5-sonnet', enabled: true, tier: 'balanced' }]
    })
    const freeOllama = makeProvider({
      id: 'ollama',
      presetId: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      models: [{ id: 'qwen2.5:14b', enabled: true, tier: 'economy' }]
    })
    const providers = [pricedLocal, openrouter, freeOllama]
    const fakeSvc = {
      setBotResolver: () => undefined,
      store: {
        listProviders: async () => ({ providers, routeGroups: [] }),
        getProvider: async (id: string) => providers.find((p) => p.id === id) ?? null
      },
      completeIrText: vi.fn(async (meta: { selection: { providerId: string; modelId: string } }) => ({
        providerId: meta.selection.providerId,
        modelId: meta.selection.modelId,
        protocol: 'openai-chat' as const,
        text: JSON.stringify({
          extractions: [{ extractionClass: 'metric', extractionText: '华东区销售额 1990000' }]
        }),
        response: { parts: [], stopReason: 'end_turn', usage: { inputTokens: 2000, outputTokens: 500, cacheReadTokens: 250, cacheCreationTokens: 0 } },
        usage: { inputTokens: 2000, outputTokens: 500, cacheReadTokens: 250, cacheCreationTokens: 0 }
      }))
    } as never

    vi.spyOn(registryStoreMod, 'readModelCatalogOverrides').mockResolvedValue([])
    vi.spyOn(fabricSvcMod, 'getHostModelFabricService').mockReturnValue(fakeSvc)

    // I-03: All 4 ModelSpec formats resolve cleanly in grounded extraction selection.
    expect((await resolveExtractionModelSelection(fakeSvc, 'pelago-direct@fake-local::fake-chat')).selection).toEqual({
      providerId: 'fake-local',
      modelId: 'fake-chat'
    })
    expect((await resolveExtractionModelSelection(fakeSvc, 'fake-local::fake-chat')).selection).toEqual({
      providerId: 'fake-local',
      modelId: 'fake-chat'
    })
    expect((await resolveExtractionModelSelection(fakeSvc, 'fake-local/fake-chat')).selection).toEqual({
      providerId: 'fake-local',
      modelId: 'fake-chat'
    })
    expect((await resolveExtractionModelSelection(fakeSvc, 'openrouter@anthropic/claude-3.5-sonnet')).selection).toEqual({
      providerId: 'openrouter',
      modelId: 'anthropic/claude-3.5-sonnet'
    })

    // F-08: Grounded extractor records measured usage + custom provider cost, surviving SQLite round-trip!
    const artStore = PelagoArtifactsStore.open(':memory:')
    artStores.push(artStore)
    const artifact = await extractGroundedWithModelFabric({
      title: 'Sales Extract',
      producerKind: 'pipeline_step',
      source: { kind: 'inline_text', label: 'sales.csv', text: '华东区销售额 1990000 元' },
      instructions: 'Extract sales metric',
      modelSpec: 'pelago-direct@fake-local::fake-chat',
      modelFabricService: fakeSvc
    })
    // 2000/1M * 20 ($0.04) + 500/1M * 60 ($0.03) + 250/1M * (20*0.2=4) ($0.001) = $0.071
    expect(artifact.modelUsed).toEqual({
      providerId: 'fake-local',
      modelId: 'fake-chat',
      tier: 'economy',
      costUsd: 0.071,
      inputTokens: 2000,
      outputTokens: 500,
      cachedInputTokens: 250
    })
    artStore.save(artifact)
    const reloaded = artStore.get(artifact.artifactId)
    expect(reloaded?.modelUsed).toEqual(artifact.modelUsed)

    // Pipeline extract step propagates measured cost & usage directly without chars/4 fallback.
    const stepOutcome = await tryExecuteGroundedExtractStep({
      runtime: {
        bots: { list: () => [makeBot()] },
        pelagoArtifacts: { save: async (a: typeof artifact) => artStore.save(a) }
      } as never,
      run: makeRun(),
      node: {
        id: 'ext-1',
        kind: 'agent_step',
        title: 'Extract Sales',
        botTarget: 'bot-1',
        executionMode: 'direct_http',
        outputMode: 'verified_artifact',
        promptTemplate: 'Extract',
        extractConfig: { textTemplate: '华东区销售额 1990000 元', instructions: 'Extract sales' }
      },
      bot: makeBot(),
      stepExecId: 'pstep_ext',
      evalRoot: {},
      prompt: 'Extract',
      policy: { maxTier: 'frontier', externalMaxTier: 'balanced', budget: undefined } as never,
      effectiveModelSpec: 'pelago-direct@fake-local::fake-chat',
      vaultSecrets: [],
      signal: new AbortController().signal
    })
    expect(stepOutcome?.costUsd).toBe(0.071)
    expect(stepOutcome?.usage).toEqual({
      inputTokens: 2000,
      outputTokens: 500,
      cachedTokens: 250
    })

    // Unpriced local Ollama produces costUsd === 0 (never falls back to fake API pricing).
    const freeArt = await extractGroundedWithModelFabric({
      title: 'Local Extract',
      producerKind: 'pipeline_step',
      source: { kind: 'inline_text', label: 'sales.csv', text: '华东区销售额 1990000 元' },
      instructions: 'Extract sales metric',
      modelSpec: 'ollama@qwen2.5:14b',
      modelFabricService: fakeSvc
    })
    expect(freeArt.modelUsed?.costUsd).toBe(0)
    expect(freeArt.modelUsed?.inputTokens).toBe(2000)
  })

  it('[F-06 & F-07] timestamps parallel join step after child branches and emits structured gate reasonCode', async () => {
    const store = openPipeStore()
    let clock = 1_700_000_000_000
    const engine = new PelagoPipelineEngine({
      store: () => store,
      now: () => {
        clock += 50
        return clock
      },
      executeAgentStep: async (_ctx, node) => {
        clock += node.id === 'b1' ? 120 : 250
        return {
          executionMode: 'direct_http',
          botId: 'bot-1',
          modelUsed: 'fake-local@fake-chat',
          sessionId: null,
          delegationId: null,
          output: { summary: `done:${node.id}` },
          artifactIds: [],
          verification: null,
          costUsd: 0.01
        }
      },
      evaluateGate: async (ctx, node, evalRoot) =>
        evaluatePipelineGate(
          {
            getArtifact: async () => null,
            getManyArtifactSummaries: async () => [],
            checkSourceFreshness: async () => [],
            now: () => clock
          },
          {
            gate: node.gate,
            evalRoot,
            prevStepArtifactIds: ctx.lastArtifactIds,
            runArtifactIds: ctx.run.artifactIds,
            runId: ctx.run.runId
          }
        ),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    await store.upsertDefinition(
      makeDef('pipe-par-order', [
        {
          id: 'par',
          kind: 'parallel',
          title: 'Parallel Analysis',
          joinPolicy: 'all',
          branches: [
            { id: 'b1', kind: 'agent_step', title: 'Branch 1', botTarget: 'bot-1', promptTemplate: '1' },
            { id: 'b2', kind: 'agent_step', title: 'Branch 2', botTarget: 'bot-1', promptTemplate: '2' }
          ]
        },
        {
          id: 'g1',
          kind: 'gate_step',
          title: 'Check OK',
          gate: { kind: 'json_path', requiredKeys: ['prev.ok'], condition: { path: 'prev.ok', op: '=', value: true } },
          onFail: 'fail'
        }
      ])
    )
    const started = await engine.startRun({
      pipelineId: 'pipe-par-order',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(started.runId)
    expect(settled?.status).toBe('completed')

    const steps = await store.listStepExecutions(started.runId)
    const ids = steps.map((s) => s.nodeId)
    const parIdx = ids.indexOf('par')
    const b1Idx = ids.indexOf('b1')
    const b2Idx = ids.indexOf('b2')
    const g1Idx = ids.indexOf('g1')
    // Child branches MUST precede the merged parallel join step, which precedes the downstream gate!
    expect(b1Idx).toBeLessThan(parIdx)
    expect(b2Idx).toBeLessThan(parIdx)
    expect(parIdx).toBeLessThan(g1Idx)

    const parStep = steps[parIdx]!
    const maxChildFinish = Math.max(steps[b1Idx]!.finishedAt ?? 0, steps[b2Idx]!.finishedAt ?? 0)
    expect(parStep.startedAt).toBeGreaterThanOrEqual(maxChildFinish)
    expect(Number(parStep.input?.durationMs)).toBeGreaterThan(0)

    // F-07: gate emits structured reasonCode while preserving legacy English reason.
    expect(steps[g1Idx]!.gateResult?.reasonCode).toBe('json_passed')
    expect(steps[g1Idx]!.gateResult?.reason).toBe('JSON condition gate passed (0 tokens).')
  })
})
