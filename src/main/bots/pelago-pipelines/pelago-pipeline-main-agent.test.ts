// Regression fence: a workflow step is done by the employee's main agent, the program and model chosen for them.
// Measured on 2026-12-29: a step of an employee on Antigravity ran on Pelago Direct with an economy model
// ("auto-route"). Only the owner, on the step itself, may say otherwise.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoPipelineAgentStepNode, PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'

const seen = vi.hoisted((): { started: Record<string, unknown>[]; routed: unknown[]; plain: Record<string, unknown>[]; tier: string; company: unknown } => ({
  started: [],
  routed: [],
  plain: [],
  tier: 'frontier',
  company: null
}))
vi.mock('../bot-chat-session', () => ({
  startBotSession: async (_runtime: unknown, bot: unknown, input: { sessionId: string; modelFabric?: unknown }) => {
    seen.started.push({ bot, modelFabric: input.modelFabric })
    return input.sessionId
  }
}))
vi.mock('../bot-structured-host', () => ({ requireStructuredHost: async () => ({ deps: { store: { getRecord: () => null } } }) }))
vi.mock('./pelago-pipeline-journal-tool-uses', () => ({ recordToolCallsFromChat: async () => undefined }))
vi.mock('../pelago-model-routing/pelago-layered-budget', () => ({
  evaluateLayeredBotBudgetStatus: async () => ({ hardLocked: false, reasons: [] })
}))
vi.mock('../pelago-model-routing/pelago-model-ledger-store', () => ({
  getHostModelLedgerRemote: () => ({
    readSessionSpendUsd: async () => 0,
    readSessionUsage: async () => ({ model: 'gemini-3-pro' })
  })
}))
// What the measured fault came from: automatic choice always has a cheaper model somewhere else to offer.
vi.mock('../pelago-model-routing/pelago-model-router-runtime', () => ({
  loadEffectiveModelPolicyForBot: async () => ({
    effective: { maxTier: seen.tier, externalMaxTier: 'economy', routingMode: 'autonomous', escalateOnFailure: true, taskRules: {}, budget: null },
    company: seen.company,
    departments: [],
    departmentsUnavailable: false
  }),
  resolveBotModelRouteRuntime: async (...args: unknown[]) => {
    seen.routed.push(args[2])
    return { decision: { agent: 'pelago-direct', providerId: 'cheap', model: 'cheap-1', tier: 'economy', permissionStepDownRequired: false } }
  }
}))
vi.mock('../pelago-model-routing/pelago-model-registry-store', () => ({ readModelCatalogOverrides: async () => [] }))
vi.mock('../../model-fabric/model-fabric-provider-store', async (original) => ({
  ...(await original<object>()),
  getHostModelFabricProviderStore: () => ({
    getProvider: async (id: string) => ({ id, models: [{ id: 'own-1', enabled: true, tier: 'balanced' }, { id: 'cheap-1', enabled: true, tier: 'economy' }] }),
    listProviders: async () => ({ providers: [], routeGroups: [] })
  })
}))
vi.mock('../../pelago-direct/pelago-direct-model-catalog', async (original) => ({
  ...(await original<object>()),
  collectActiveModelFabricVaultSecrets: async () => [],
  resolvePelagoDirectSelection: async ({ botModelFabric }: { botModelFabric: unknown }) => ({ selection: botModelFabric, explicit: false })
}))
vi.mock('../../model-fabric/model-fabric-runtime-service', () => ({
  getHostModelFabricService: () => ({
    setBotResolver: () => undefined,
    store: { getProvider: async () => null, listProviders: async () => ({ providers: [], routeGroups: [] }) },
    completeIrText: async (meta: Record<string, unknown>) => {
      seen.plain.push(meta)
      return { providerId: '', modelId: '', text: 'Done', usage: null }
    }
  })
}))
vi.mock('./pelago-pipeline-direct-persona', () => ({ buildPelagoPipelineDirectSystemPrompt: async () => [] }))
vi.mock('./pelago-pipeline-direct-cost', async (original) => ({
  ...(await original<object>()),
  recordDirectPipelineStepCost: async () => ({ costUsd: 0, usage: { inputTokens: 1, outputTokens: 1 } })
}))

import { executePipelineAgentStep } from './pelago-pipeline-step-driver'

const ANTIGRAVITY = { id: 'b', name: 'Lin', agent: 'antigravity', folder: 'lin', permissionMode: 'accept-edits' } as unknown as Bot
const DIRECT = { id: 'b', name: 'Wang', agent: 'pelago-direct', folder: 'w', modelFabric: { providerId: 'mine', modelId: 'own-1' } } as unknown as Bot

async function runStep(bot: Bot, node: Partial<PelagoPipelineAgentStepNode> = {}, evalRoot: Record<string, unknown> = {}, run: Partial<PelagoPipelineRun> = {}) {
  return executePipelineAgentStep({
    runtime: {
      bots: { list: () => [bot] },
      pelagoArtifacts: { list: async () => [] }
    } as never,
    run: {
      runId: 'r', pipelineName: 'P', triggerKind: 'owner', provenance: 'owner', actsForOwner: true, dryRunSinks: false,
      initiatedByBotId: null, modelOverrides: [], cursor: {}, ...run
    } as unknown as PelagoPipelineRun,
    // Words that made the automatic choice think of code or of something simple.
    node: { id: 's', kind: 'agent_step', title: 'S', botTarget: 'b', promptTemplate: 'Fix the bug in the TypeScript code. Quick summary only.', ...node },
    stepExecId: 'p',
    evalRoot,
    departments: [],
    signal: new AbortController().signal,
    onSessionBound: async () => undefined,
    waitForSessionTurn: async () => ({ ok: true, text: 'Done', structuredResult: null })
  })
}

beforeEach(() => {
  seen.started = []
  seen.routed = []
  seen.plain = []
  seen.tier = 'frontier'
  seen.company = null
})

describe('a step is done by the employee\u2019s main agent', () => {
  it.each([
    ['nothing named', {}, {}],
    ['text only', { executionMode: 'direct_http' as const }, {}],
    ['a coding step', { specialty: 'coding' as const }, {}],
    ['a second try after a failure', {}, { _stepRetry: { attempt: 2, previousError: 'upstream 503' } }],
    ['a second round after a refused draft', {}, { loop: { iteration: 2, maxIterations: 3, feedback: 'too long' } }]
  ])('stays on Antigravity: %s', async (_name, node, evalRoot) => {
    const outcome = await runStep(ANTIGRAVITY, node, evalRoot)
    // The very record of the employee: program, model and permissions as they were chosen.
    expect(seen.started).toEqual([{ bot: ANTIGRAVITY, modelFabric: undefined }])
    expect(seen.routed).toEqual([])
    expect(seen.plain).toEqual([])
    expect(outcome).toMatchObject({ executionMode: 'delegation', modelUsed: 'antigravity (gemini-3-pro)', modelSource: 'employee' })
    expect(outcome.routing).toBeUndefined()
  })

  it('stays on the employee\u2019s own model for a plain call too, on every try', async () => {
    for (const evalRoot of [{}, { loop: { iteration: 2 } }, { _stepRetry: { attempt: 2, previousError: 'x' } }]) {
      const outcome = await runStep(DIRECT, { executionMode: 'direct_http' }, evalRoot)
      expect(outcome).toMatchObject({ executionMode: 'direct_http', modelUsed: 'mine@own-1', modelSource: 'employee' })
    }
    expect(seen.plain).toHaveLength(3)
    for (const { selection } of seen.plain) {
      expect(selection).toEqual({ providerId: 'mine', modelId: 'own-1' })
    }
    expect(seen.routed).toEqual([])
  })

  it('follows a model or tier the owner set on the step, and says so', async () => {
    expect(await runStep(DIRECT, { modelSpec: 'other@own-1' })).toMatchObject({ modelUsed: 'other@own-1', modelSource: 'step' })
    expect(await runStep(DIRECT, { tier: 'economy' })).toMatchObject({ modelUsed: 'cheap@cheap-1', modelSource: 'step' })
    expect(seen.routed).toEqual([expect.objectContaining({ tier: 'economy' })])
  })

  it('holds a model named on the step to the highest tier, and the employee\u2019s own to none for its owner', async () => {
    seen.tier = 'economy'
    await expect(runStep(DIRECT, { modelSpec: 'other@own-1' })).rejects.toThrow(/ceiling \(economy\)/)
    expect(await runStep(DIRECT)).toMatchObject({ modelUsed: 'mine@own-1', modelSource: 'employee' })
  })

  it('holds the employee\u2019s own model to a cap for outside people only when somebody set one', async () => {
    const fromOutside = () => runStep(DIRECT, { executionMode: 'direct_http' }, {}, { actsForOwner: false, triggerKind: 'a2a' })
    expect(await fromOutside()).toMatchObject({ modelUsed: 'mine@own-1' })
    seen.company = { externalMaxTier: 'economy' }
    await expect(fromOutside()).rejects.toThrow(/exceeds policy ceiling \(economy\)/)
  })

  it('does not let a run from outside start the program, nor another model in its place', async () => {
    await expect(runStep(ANTIGRAVITY, {}, {}, { actsForOwner: false, triggerKind: 'a2a' })).rejects.toThrow(/is done by "Lin" on antigravity/)
    expect(seen.started).toEqual([])
    expect(seen.plain).toEqual([])
  })
})
