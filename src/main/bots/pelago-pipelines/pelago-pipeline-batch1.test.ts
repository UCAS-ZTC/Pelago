// Unit tests for Pelago v0.1.8 Batch 1: Cron scheduler, Branch, Subpipeline, Model-Swap Apply, and Ledger Cost Backfill.
import { describe, expect, it, vi } from 'vitest'
import {
  PELAGO_MAX_PIPELINE_DEPTH,
  type PelagoPipelineDefinition
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  computeNextPipelineCronRun,
  parsePipelineCron,
  validatePipelineCron
} from '../../../shared/ztc-bots/pelago-pipeline-cron'
import { applyModelOverridesToPipelineAst } from '../../../shared/ztc-bots/pelago-pipeline-model-apply'
import { validatePipelineAstStructure } from '../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import {
  PelagoPipelineScheduleSchema,
  PelagoPipelineSequenceNodeSchema
} from '../../../shared/ztc-bots/pelago-pipeline-node-schema'
import { PelagoPipelineEvalApplyParams } from '../../../shared/ztc-bots/pelago-pipeline-rpc-params'
import { evaluatePelagoGovernanceAccess } from '../pelago-org/pelago-governance-gate'
import { PelagoModelLedgerStore } from '../pelago-model-routing/pelago-model-ledger-store'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { PelagoPipelineScheduler } from './pelago-pipeline-scheduler'
import {
  analyzePipelineSecurityScope,
  isReferencedByScheduledPipeline
} from './pelago-pipeline-security-scope'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

function makeBaseDef(
  overrides: Partial<PelagoPipelineDefinition> & { pipelineId: string }
): PelagoPipelineDefinition {
  return {
    name: overrides.pipelineId,
    description: null,
    version: 1,
    enabled: true,
    rootNode: {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'step-1',
          kind: 'agent_step',
          title: 'Step 1',
          botTarget: '$chief',
          promptTemplate: 'Run step'
        }
      ]
    },
    defaultState: {},
    schedule: null,
    maxTotalCostUsd: 5,
    maxDurationMs: 60_000,
    maxConcurrentRuns: 4,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides
  }
}

describe('Pelago Pipeline Cron Parser & Zero-Idle Scheduler', () => {
  it('parses 5-field cron, aliases, Vixie DOM/DOW semantics, and IANA timezones', () => {
    const baseUtc = Date.UTC(2026, 0, 5, 8, 30, 0) // Mon 2026-01-05 08:30 UTC
    const nextDailyUtc = computeNextPipelineCronRun('@daily', baseUtc, 'UTC')
    expect(nextDailyUtc).toBe(Date.UTC(2026, 0, 5, 9, 0, 0))

    // Asia/Shanghai is UTC+8 -> 09:00 CST = 01:00 UTC next day (Jan 6)
    const nextDailyCst = computeNextPipelineCronRun('0 9 * * *', baseUtc, 'Asia/Shanghai')
    expect(nextDailyCst).toBe(Date.UTC(2026, 0, 6, 1, 0, 0))

    // Leap day Feb 29, 2028 found without spinning
    const leap = computeNextPipelineCronRun('0 0 29 2 *', baseUtc, 'UTC')
    expect(leap).toBe(Date.UTC(2028, 1, 29, 0, 0, 0))

    // Reject impossible calendar date (Feb 31) and invalid timezone
    expect(validatePipelineCron('0 0 31 2 *', 'UTC').ok).toBe(false)
    expect(validatePipelineCron('0 9 * * *', 'Mars/Olympus').ok).toBe(false)
    expect(
      PelagoPipelineScheduleSchema.safeParse({ enabled: true, cron: '*/15 * * * *' }).success
    ).toBe(true)
    expect(
      PelagoPipelineScheduleSchema.safeParse({ enabled: true, cron: 'bad cron' }).success
    ).toBe(false)
  })

  it('keeps 0 active timers when no scheduled pipelines exist, fires once when due, and honors skipIfRunning', async () => {
    let nowMs = Date.UTC(2026, 5, 1, 8, 59, 30) // 08:59:30 UTC
    let defs: PelagoPipelineDefinition[] = [makeBaseDef({ pipelineId: 'unscheduled' })]
    let activeCount = 0
    const fired: string[] = []

    const scheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => defs,
      countActiveRuns: async () => activeCount,
      startScheduledRun: async (def) => {
        fired.push(def.pipelineId)
      },
      now: () => nowMs
    })

    // 0 scheduled pipelines -> 0 timers
    await scheduler.sync()
    expect(scheduler.hasActiveTimer).toBe(false)

    // Enable schedule for 09:00 UTC -> arms timer without retroactively firing
    defs = [
      makeBaseDef({
        pipelineId: 'daily-brief',
        schedule: { enabled: true, cron: '0 9 * * *', timezone: 'UTC', skipIfRunning: true }
      })
    ]
    await scheduler.sync()
    expect(scheduler.hasActiveTimer).toBe(true)
    expect(scheduler.getNextRunAt('daily-brief')).toBe(Date.UTC(2026, 5, 1, 9, 0, 0))
    expect(fired).toEqual([])

    // Advance to 09:00:05 UTC with active run -> skipIfRunning suppresses firing and advances nextRunAt
    nowMs = Date.UTC(2026, 5, 1, 9, 0, 5)
    activeCount = 1
    await scheduler.sync()
    expect(fired).toEqual([])
    expect(scheduler.getNextRunAt('daily-brief')).toBe(Date.UTC(2026, 5, 2, 9, 0, 0))

    // Next day 09:00:10 UTC with 0 active runs -> fires exactly once
    nowMs = Date.UTC(2026, 5, 2, 9, 0, 10)
    activeCount = 0
    await scheduler.sync()
    expect(fired).toEqual(['daily-brief'])

    // Re-sync in same minute -> never double fires
    nowMs = Date.UTC(2026, 5, 2, 9, 0, 40)
    await scheduler.sync()
    expect(fired).toEqual(['daily-brief'])

    // Disable schedule -> timer cleared cleanly
    defs = []
    await scheduler.sync()
    expect(scheduler.hasActiveTimer).toBe(false)
    scheduler.dispose()
  })
})

describe('Pelago Pipeline Branch & Subpipeline Execution', () => {
  function setupEngine() {
    const store = PelagoPipelinesStore.open(':memory:')
    const remote = inProcessPelagoPipelines(() => store)
    const executedSteps: string[] = []
    const engine = new PelagoPipelineEngine({
      store: () => remote,
      executeAgentStep: async (_ctx, node, _execId, evalRoot) => {
        executedSteps.push(node.id)
        const inputObj = (evalRoot.input as Record<string, unknown>) ?? {}
        if (node.id === 'classify') {
          return {
            executionMode: 'direct_http',
            botId: 'bot-a',
            modelUsed: 'mock@fast',
            sessionId: null,
            delegationId: null,
            output: { risk: inputObj.risk ?? 'low', score: inputObj.score ?? 95 },
            artifactIds: [],
            verification: null,
            costUsd: 0.01
          }
        }
        return {
          executionMode: 'direct_http',
          botId: 'bot-b',
          modelUsed: 'mock@std',
          sessionId: null,
          delegationId: null,
          output: { handledBy: node.id, echoed: inputObj.topic ?? null },
          artifactIds: node.id === 'child-step' ? ['art_child_1'] : [],
          verification:
            node.id === 'child-step'
              ? {
                  totalClaims: 2,
                  groundedCount: 2,
                  exactCount: 2,
                  fuzzyCount: 0,
                  ungroundedCount: 0,
                  groundingRate: 1,
                  schemaValid: true,
                  verdict: 'verified',
                  ungroundedTexts: []
                }
              : null,
          costUsd: 0.02
        }
      },
      evaluateGate: async (_ctx, node) => ({
        gateKind: node.gate.kind,
        passed: node.gate.kind !== 'human_approval',
        reason: node.gate.kind === 'human_approval' ? 'Waiting owner sign-off' : 'ok',
        evaluatedAt: Date.now()
      }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })
    return { store, engine, executedSteps }
  }

  it('routes 0-token branch deterministically across human_approval pause/resume', async () => {
    const { store, engine, executedSteps } = setupEngine()
    store.upsertDefinition(
      makeBaseDef({
        pipelineId: 'branch-pipe',
        rootNode: {
          id: 'root',
          kind: 'sequence',
          steps: [
            {
              id: 'classify',
              kind: 'agent_step',
              title: 'Classify Risk',
              botTarget: '$chief',
              promptTemplate: 'Classify'
            },
            {
              id: 'risk-branch',
              kind: 'branch',
              title: 'High Risk Check',
              when: { path: 'steps.classify.risk', op: '=', value: 'high' },
              thenSteps: [
                {
                  id: 'approve-high',
                  kind: 'gate_step',
                  title: 'Owner Sign-Off',
                  gate: { kind: 'human_approval', title: 'Approve High Risk' },
                  onFail: 'pause'
                },
                {
                  id: 'high-handler',
                  kind: 'agent_step',
                  title: 'High Risk Handler',
                  botTarget: '$chief',
                  promptTemplate: 'Handle high'
                }
              ],
              elseSteps: [
                {
                  id: 'low-handler',
                  kind: 'agent_step',
                  title: 'Low Risk Handler',
                  botTarget: '$chief',
                  promptTemplate: 'Handle low'
                }
              ]
            }
          ]
        }
      })
    )

    // Low risk takes else arm immediately
    const lowStart = await engine.startRun({
      pipelineId: 'branch-pipe',
      input: { risk: 'low' },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const lowSettled = await engine.waitForRun(lowStart.runId)
    expect(lowSettled?.status).toBe('completed')
    expect(lowSettled?.output?.handledBy).toBe('low-handler')

    // High risk pauses inside thenSteps, then resumes cleanly into high-handler
    executedSteps.length = 0
    const highStart = await engine.startRun({
      pipelineId: 'branch-pipe',
      input: { risk: 'high' },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const paused = await engine.waitForRun(highStart.runId)
    expect(paused?.status).toBe('input-required')
    expect(paused?.cursor.branchChoices?.['risk-branch']).toBe('then')

    await engine.decideGate(highStart.runId, 'approved', 'Ship it')
    const resumed = await engine.waitForRun(highStart.runId)
    expect(resumed?.status).toBe('completed')
    expect(resumed?.output?.handledBy).toBe('high-handler')
    expect(executedSteps).toEqual(['classify', 'high-handler'])
    store.dispose()
  })

  it('executes subpipeline with cost/artifact propagation, blocks cycles, and prevents external privilege escalation', async () => {
    const { store, engine } = setupEngine()
    store.upsertDefinition(
      makeBaseDef({
        pipelineId: 'child-pipe',
        rootNode: {
          id: 'c-root',
          kind: 'sequence',
          steps: [
            {
              id: 'child-step',
              kind: 'agent_step',
              title: 'Child Work',
              botTarget: '$chief',
              promptTemplate: 'Do child work'
            }
          ]
        }
      })
    )
    store.upsertDefinition(
      makeBaseDef({
        pipelineId: 'parent-pipe',
        rootNode: {
          id: 'p-root',
          kind: 'sequence',
          steps: [
            {
              id: 'invoke-child',
              kind: 'subpipeline',
              title: 'Call Child',
              pipelineId: 'child-pipe',
              inputTemplate: { topic: '{{input.subject}}' },
              outputKey: 'childOut'
            }
          ]
        }
      })
    )

    const start = await engine.startRun({
      pipelineId: 'parent-pipe',
      input: { subject: 'Q4 Audit' },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(start.runId)
    expect(settled?.status).toBe('completed')
    expect(settled?.totalCostUsd).toBeCloseTo(0.02, 5)
    expect(settled?.artifactIds).toContain('art_child_1')
    expect(settled?.state.childOut).toEqual({ handledBy: 'child-step', echoed: 'Q4 Audit' })
    expect(settled?.cursor.lastAgentVerification?.verdict).toBe('verified')

    // Self-recursion caught at AST validation
    const selfErr = validatePipelineAstStructure(
      {
        id: 'r',
        kind: 'sequence',
        steps: [{ id: 's', kind: 'subpipeline', title: 'Self', pipelineId: 'self-pipe' }]
      },
      {},
      'self-pipe'
    )
    expect(selfErr).toContain('recursively invoke itself')

    // Indirect cycle A -> B -> A caught at runtime
    store.upsertDefinition(
      makeBaseDef({
        pipelineId: 'cycle-a',
        rootNode: {
          id: 'ca',
          kind: 'sequence',
          steps: [{ id: 'go-b', kind: 'subpipeline', title: 'Go B', pipelineId: 'cycle-b' }]
        }
      })
    )
    store.upsertDefinition(
      makeBaseDef({
        pipelineId: 'cycle-b',
        rootNode: {
          id: 'cb',
          kind: 'sequence',
          steps: [{ id: 'go-a', kind: 'subpipeline', title: 'Go A', pipelineId: 'cycle-a' }]
        }
      })
    )
    const cycStart = await engine.startRun({
      pipelineId: 'cycle-a',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const cycSettled = await engine.waitForRun(cycStart.runId)
    expect(cycSettled?.status).toBe('failed')
    expect(cycSettled?.errorMessage).toContain('Circular pipeline invocation')

    // External caller cannot invoke privileged child pipeline containing shell gate
    store.upsertDefinition(
      makeBaseDef({
        pipelineId: 'shell-child',
        rootNode: {
          id: 'sc',
          kind: 'sequence',
          steps: [
            {
              id: 'sh-gate',
              kind: 'gate_step',
              title: 'Run tests',
              gate: { kind: 'shell', command: 'echo hi' },
              onFail: 'fail'
            }
          ]
        }
      })
    )
    store.upsertDefinition(
      makeBaseDef({
        pipelineId: 'ext-parent',
        rootNode: {
          id: 'ep',
          kind: 'sequence',
          steps: [
            { id: 'call-sh', kind: 'subpipeline', title: 'Call Shell', pipelineId: 'shell-child' }
          ]
        }
      })
    )
    const extStart = await engine.startRun({
      pipelineId: 'ext-parent',
      triggerKind: 'bot',
      provenance: 'external',
      actsForOwner: false
    })
    const extSettled = await engine.waitForRun(extStart.runId)
    expect(extSettled?.status).toBe('failed')
    expect(extSettled?.errorMessage).toContain('privileged subpipeline')
    expect(PELAGO_MAX_PIPELINE_DEPTH).toBe(3)
    store.dispose()
  })
})

describe('Model-Swap Apply, Ledger Session Cost & Governance Guards', () => {
  it('applies model overrides immutably across nested branch/loop AST nodes', () => {
    const root = makeBaseDef({
      pipelineId: 'nested',
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 's1',
            kind: 'agent_step',
            title: 'Draft',
            botTarget: 'bot-writer',
            tier: 'frontier',
            promptTemplate: 'Write'
          },
          {
            id: 'b1',
            kind: 'branch',
            title: 'Check',
            when: { path: 'input.flag', op: '=', value: true },
            thenSteps: [
              {
                id: 's2',
                kind: 'agent_step',
                title: 'Polish',
                botTarget: 'bot-editor',
                modelSpec: 'anthropic@claude-sonnet',
                promptTemplate: 'Edit'
              }
            ]
          }
        ]
      }
    }).rootNode

    const applied = applyModelOverridesToPipelineAst(root, [
      { targetKind: 'all', modelSpec: 'ollama@qwen2.5:14b' }
    ])
    expect(applied.updatedStepIds).toEqual(['s1', 's2'])
    expect(root.steps[0]?.kind === 'agent_step' && root.steps[0].tier).toBe('frontier')
    const first = applied.rootNode.steps[0]
    expect(first?.kind === 'agent_step' && first.modelSpec).toBe('ollama@qwen2.5:14b')
    expect(first?.kind === 'agent_step' && first.tier).toBeUndefined()

    const filtered = applyModelOverridesToPipelineAst(
      root,
      [{ targetKind: 'all', tier: 'economy' }],
      { stepIds: ['s2'] }
    )
    expect(filtered.updatedStepIds).toEqual(['s2'])
  })

  it('aggregates real session spend from PelagoModelLedgerStore with sinceMs filter', () => {
    const ledger = PelagoModelLedgerStore.open(':memory:')
    ledger.recordUsageEvent({
      id: 'ev-1',
      botId: 'bot-1',
      deptId: null,
      sessionId: 'sess-pipe-1',
      agent: 'pelago-direct',
      model: 'gpt-4.1',
      tier: 'balanced',
      billingKind: 'api',
      quotaWeight: 0,
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      costUsd: 0.015,
      costBasis: 'estimated',
      routingSource: 'policy',
      createdAt: 10_000
    })
    ledger.recordUsageEvent({
      id: 'ev-2',
      botId: 'bot-1',
      deptId: null,
      sessionId: 'sess-pipe-1',
      agent: 'pelago-direct',
      model: 'gpt-4.1',
      tier: 'balanced',
      billingKind: 'api',
      quotaWeight: 0,
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      costUsd: 0.025,
      costBasis: 'estimated',
      routingSource: 'policy',
      createdAt: 20_000
    })
    expect(ledger.readSessionSpendUsd('sess-pipe-1', 0)).toBeCloseTo(0.04, 6)
    expect(ledger.readSessionSpendUsd('sess-pipe-1', 15_000)).toBeCloseTo(0.025, 6)
    expect(ledger.readSessionSpendUsd('sess-other', 0)).toBe(0)
    ledger.close()
  })

  it('forces owner approval for scheduled pipelines and blocks Leads from subpipeline/remote mutations', () => {
    const chief = {
      id: 'chief-1',
      name: 'Chief',
      agent: 'pelago-direct',
      org: { role: 'chief' as const, managerBotId: null }
    } as never
    const lead = {
      id: 'lead-1',
      name: 'Lead',
      agent: 'pelago-direct',
      org: { role: 'lead' as const, managerBotId: 'chief-1' }
    } as never

    const chiefSched = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: chief,
      turnActsForOwner: true,
      bots: [chief, lead],
      policy: 'autonomous',
      activeDelegation: null,
      request: { action: 'pipeline.upsert', pipelineContainsSchedule: true }
    })
    expect(chiefSched.verdict).toBe('propose')

    const leadSub = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: lead,
      turnActsForOwner: true,
      bots: [chief, lead],
      policy: 'balanced',
      activeDelegation: null,
      request: {
        action: 'pipeline.upsert',
        pipelineContainsSubpipeline: true,
        pipelineBotTargets: ['lead-1']
      }
    })
    expect(leadSub.verdict).toBe('deny')

    const chiefRemote = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: chief,
      turnActsForOwner: true,
      bots: [chief, lead],
      policy: 'approval',
      activeDelegation: null,
      request: { action: 'pipeline.upsert', pipelineContainsRemoteAgent: true }
    })
    expect(chiefRemote.verdict).toBe('propose')

    // Sec C2: Team Lead cannot target $manager or take over global owner pipeline
    const leadEscalate = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: lead,
      turnActsForOwner: true,
      bots: [chief, lead],
      policy: 'balanced',
      activeDelegation: null,
      request: {
        action: 'pipeline.upsert',
        pipelineBotTargets: ['$manager'],
        pipelineOwnerBotId: 'lead-1'
      }
    })
    expect(leadEscalate.verdict).toBe('deny')

    const leadTakeover = evaluatePelagoGovernanceAccess({
      isOwnerCaller: false,
      callerBot: lead,
      turnActsForOwner: true,
      bots: [chief, lead],
      policy: 'balanced',
      activeDelegation: null,
      request: {
        action: 'pipeline.upsert',
        pipelineBotTargets: ['lead-1'],
        pipelineOwnerBotId: 'lead-1',
        pipelineExistingOwnerBotId: null
      }
    })
    expect(leadTakeover.verdict).toBe('deny')
    expect(vi.fn).toBeDefined()
  })

  it('hardens cron DST/DOW, prototype node IDs, parallel cost roll-up, loop->branch approvals, and transitive security scope', async () => {
    // DOW step semantics & alias prototype safety
    expect([...parsePipelineCron('0 9 * * 1/2').daysOfWeek].sort()).toEqual([1, 3, 5])
    expect([...parsePipelineCron('0 9 * * 7/2').daysOfWeek].sort()).toEqual([0, 2, 4, 6])
    expect(validatePipelineCron('constructor').ok).toBe(false)

    // DST fall-back (America/New_York 2026-11-01): 01:30 EDT -> next run is next day, not 01:30 EST
    const edtFire = Date.UTC(2026, 10, 1, 5, 30, 0) // 01:30 EDT
    const nextNy = computeNextPipelineCronRun('30 1 * * *', edtFire, 'America/New_York')
    expect(nextNy).toBe(Date.UTC(2026, 10, 2, 6, 30, 0)) // 01:30 EST Nov 2

    // DST spring-forward mid-hour (Pacific/Chatham 2026-09-27 02:45 -> 03:45)
    const chathamBefore = Date.UTC(2026, 8, 26, 13, 16, 0) // 02:01 CHAST (UTC+12:45)
    const chathamNext = computeNextPipelineCronRun('50 3 * * *', chathamBefore, 'Pacific/Chatham')
    expect(chathamNext).toBe(Date.UTC(2026, 8, 26, 14, 5, 0)) // 03:50 CHADT (UTC+13:45)

    // Sec H1: prototype node IDs rejected in Zod and AST validator
    const protoAst = {
      id: 'root',
      kind: 'sequence' as const,
      steps: [
        {
          id: 'constructor',
          kind: 'agent_step' as const,
          title: 'Evil',
          botTarget: '$chief',
          promptTemplate: 'Hi'
        }
      ]
    }
    expect(PelagoPipelineSequenceNodeSchema.safeParse(protoAst).success).toBe(false)
    expect(validatePipelineAstStructure(protoAst)).toContain('Forbidden pipeline node id')
    expect(
      PelagoPipelineEvalApplyParams.safeParse({ evalId: 'peval_1', stepIds: [] }).success
    ).toBe(false)

    // Sec C1: Transitive security scope & reverse schedule reference check
    const defs = [
      makeBaseDef({
        pipelineId: 'top-sched',
        schedule: { enabled: true, cron: '@daily' },
        rootNode: {
          id: 'r1',
          kind: 'sequence',
          steps: [{ id: 's1', kind: 'subpipeline', title: 'Call mid', pipelineId: 'mid' }]
        }
      }),
      makeBaseDef({
        pipelineId: 'mid',
        rootNode: {
          id: 'r2',
          kind: 'sequence',
          steps: [{ id: 's2', kind: 'subpipeline', title: 'Call leaf', pipelineId: 'leaf-sh' }]
        }
      }),
      makeBaseDef({
        pipelineId: 'leaf-sh',
        rootNode: {
          id: 'r3',
          kind: 'sequence',
          steps: [
            {
              id: 'g1',
              kind: 'gate_step',
              title: 'Shell',
              gate: { kind: 'shell', command: 'echo ok' },
              onFail: 'fail'
            }
          ]
        }
      })
    ]
    const scope = analyzePipelineSecurityScope(defs, defs[0]!.rootNode, 'top-sched')
    expect(scope.hasShell).toBe(true)
    expect(scope.hasSubpipeline).toBe(true)
    expect(isReferencedByScheduledPipeline(defs, 'leaf-sh')).toBe(true)
    expect(isReferencedByScheduledPipeline(defs, 'mid')).toBe(true)

    // Bug #2 & #3: Parallel cost preservation + loop -> branch -> human_approval single-pass approval
    const store = PelagoPipelinesStore.open(':memory:')
    const remote = inProcessPelagoPipelines(() => store)
    const engine = new PelagoPipelineEngine({
      store: () => remote,
      executeAgentStep: async (_ctx, node) => ({
        executionMode: 'direct_http',
        botId: 'b1',
        modelUsed: 'mock@m',
        sessionId: null,
        delegationId: null,
        output: { step: node.id },
        artifactIds: [],
        verification: null,
        costUsd: 0.03
      }),
      evaluateGate: async (_ctx, node) => ({
        gateKind: node.gate.kind,
        passed: node.gate.kind !== 'human_approval',
        reason: 'approval needed',
        evaluatedAt: Date.now()
      }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    store.upsertDefinition(
      makeBaseDef({
        pipelineId: 'par-loop-branch',
        rootNode: {
          id: 'root',
          kind: 'sequence',
          steps: [
            {
              id: 'par',
              kind: 'parallel',
              title: 'Fan Out',
              branches: [
                {
                  id: 'p1',
                  kind: 'agent_step',
                  title: 'P1',
                  botTarget: '$chief',
                  promptTemplate: '1',
                  outputKey: 'k1'
                },
                {
                  id: 'p2',
                  kind: 'agent_step',
                  title: 'P2',
                  botTarget: '$chief',
                  promptTemplate: '2',
                  outputKey: 'k2'
                }
              ]
            },
            {
              id: 'lp',
              kind: 'loop',
              title: 'Loop',
              maxIterations: 2,
              onExhausted: 'fail',
              body: [
                {
                  id: 'br',
                  kind: 'branch',
                  title: 'Branch',
                  when: { path: 'state.k1.step', op: '=', value: 'p1' },
                  thenSteps: [
                    {
                      id: 'g-approve',
                      kind: 'gate_step',
                      title: 'Approve',
                      gate: { kind: 'human_approval', title: 'Approve' },
                      onFail: 'pause'
                    },
                    {
                      id: 'after-approve',
                      kind: 'agent_step',
                      title: 'Finish',
                      botTarget: '$chief',
                      promptTemplate: 'Done'
                    }
                  ]
                }
              ]
            }
          ]
        }
      })
    )

    const run = await engine.startRun({
      pipelineId: 'par-loop-branch',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const paused = await engine.waitForRun(run.runId)
    expect(paused?.status).toBe('input-required')
    // Parallel branch costs ($0.03 + $0.03 = $0.06) MUST be preserved!
    expect(paused?.totalCostUsd).toBeCloseTo(0.06, 5)
    expect(paused?.state.k1).toEqual({ step: 'p1' })
    expect(paused?.state.k2).toEqual({ step: 'p2' })

    // Approving gate inside loop->branch must complete cleanly without re-pausing infinitely
    await engine.decideGate(run.runId, 'approved')
    const settled = await engine.waitForRun(run.runId)
    expect(settled?.status).toBe('completed')
    expect(settled?.totalCostUsd).toBeCloseTo(0.09, 5)
    store.dispose()
  })
})
