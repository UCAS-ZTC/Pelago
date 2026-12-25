// Security & correctness regression tests for R2 remediation (eval_replay, event provenance, shell quoting, parallel isolation, atomic eval apply, verification/gates/pause/IM sync).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { bindSafeShellTemplateEnv } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { PELAGO_PIPELINE_EVAL_METHODS } from '../../runtime/rpc/methods/pelago-pipeline-eval-methods'
import { ZtcEventsHost } from '../ztc-events/ztc-event-runtime-wiring'
import { inProcessZtcEvents } from '../ztc-events/ztc-events-ops'
import { ZtcEventsStore } from '../ztc-events/ztc-events-store'
import { isPureOwnerEvalReplayRun } from './pelago-pipeline-dryrun-artifacts'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import {
  aggregateEvalCases,
  buildInitialEvalCase,
  buildSettledEvalCase,
  summarizeRunMetrics
} from './pelago-pipeline-eval-metrics'
import { PelagoPipelineEvalRunner } from './pelago-pipeline-eval-runner'
import { tryExecuteGroundedExtractStep } from './pelago-pipeline-extract-step'
import { writePipelineSinkFile } from './pelago-pipeline-file-sink'
import { buildPelagoPipelineEngineDeps } from './pelago-pipeline-host-engine-deps'
import { resolvePipelineShellCwdRoots } from './pelago-pipeline-host-wiring'
import { settlePausedPipelineRun } from './pelago-pipeline-pause-settlement'
import { isUntrustedEventPipelineRun, PipelinePauseSignal } from './pelago-pipeline-signals'
import { executePipelineAgentStep } from './pelago-pipeline-step-driver'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const pipeStores: PelagoPipelinesStore[] = []
const eventStores: ZtcEventsStore[] = []
const tempDirs: string[] = []

afterEach(() => {
  while (pipeStores.length > 0) {
    pipeStores.pop()?.dispose()
  }
  while (eventStores.length > 0) {
    eventStores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
  vi.restoreAllMocks()
})

function openTestStore() {
  const raw = PelagoPipelinesStore.open(':memory:')
  pipeStores.push(raw)
  return inProcessPelagoPipelines(() => raw)
}

function makeDef(
  pipelineId: string,
  steps: PelagoPipelineNode[],
  overrides?: Partial<PelagoPipelineDefinition>
): PelagoPipelineDefinition {
  const now = Date.now()
  return {
    pipelineId, name: `Pipeline ${pipelineId}`, description: null, ownerBotId: null, enabled: true,
    version: 1, defaultState: {}, maxTotalCostUsd: 5, maxDurationMs: 60_000, maxConcurrentRuns: 4,
    cooldownMs: 0, rootNode: { id: 'root', kind: 'sequence', steps }, schedule: null,
    createdAt: now, updatedAt: now, ...overrides
  }
}

function makeRunRecord(overrides: Partial<PelagoPipelineRun>): PelagoPipelineRun {
  const now = Date.now()
  return {
    runId: 'prun_base_1', pipelineId: 'pipe-1', pipelineVersion: 1, pipelineName: 'Pipeline 1',
    status: 'completed', pausedReason: null, pauseRequested: false, triggerKind: 'owner',
    provenance: 'owner', actsForOwner: true, initiatedByBotId: null, correlationId: 'corr_1',
    parentRunId: null, pipelineDepth: 0, dryRunSinks: false, modelOverrides: [], worktreeId: null,
    input: {}, state: {}, cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1 },
    artifactIds: [], output: { summary: 'ok' }, errorMessage: null, totalCostUsd: 0.1,
    startedAt: now, updatedAt: now + 50, settledAt: now + 50, createdAt: now, ...overrides
  }
}

describe('R2 Security & Engine Remediation', () => {
  it('blocks eval_replay unconfined file reads for bot and webhook baseline runs while permitting pure owner baselines', async () => {
    const store = openTestStore()
    const secretDir = mkdtempSync(join(tmpdir(), 'pelago-outside-'))
    tempDirs.push(secretDir)
    const outsideFile = join(secretDir, 'secret.txt')
    writeFileSync(outsideFile, 'TOP SECRET DATA', 'utf8')

    await store.upsertDefinition(
      makeDef('pipe-extract', [
        {
          id: 'ext',
          kind: 'agent_step',
          title: 'Extract',
          botTarget: 'bot-1',
          executionMode: 'direct_http',
          outputMode: 'verified_artifact',
          extractConfig: { filePathTemplate: '{{input.file}}' },
          promptTemplate: 'Extract'
        }
      ])
    )

    const botBaseline = makeRunRecord({
      runId: 'prun_bot_base',
      pipelineId: 'pipe-extract',
      triggerKind: 'bot',
      provenance: 'owner',
      actsForOwner: true,
      initiatedByBotId: 'bot-1',
      input: { file: outsideFile }
    })
    const webhookBaseline = makeRunRecord({
      runId: 'prun_webhook_base',
      pipelineId: 'pipe-extract',
      triggerKind: 'event',
      provenance: 'owner',
      actsForOwner: true,
      initiatedByBotId: null,
      input: { file: outsideFile }
    })
    const ownerBaseline = makeRunRecord({
      runId: 'prun_owner_base',
      pipelineId: 'pipe-extract',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true,
      initiatedByBotId: null,
      parentRunId: null,
      input: { file: outsideFile }
    })
    await store.createRun(botBaseline)
    await store.createRun(webhookBaseline)
    await store.createRun(ownerBaseline)

    const observedRuns: {
      runId: string
      actsForOwner: boolean
      initiatedByBotId: string | null
      pureMarker: boolean
    }[] = []
    const engine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (ctx, node, stepExecId, evalRoot) => {
        observedRuns.push({
          runId: ctx.run.runId,
          actsForOwner: ctx.run.actsForOwner,
          initiatedByBotId: ctx.run.initiatedByBotId,
          pureMarker: isPureOwnerEvalReplayRun(ctx.run.runId)
        })
        if (!ctx.run.actsForOwner) {
          // Prove tryExecuteGroundedExtractStep refuses local file extraction on non-owner replay.
          await expect(
            tryExecuteGroundedExtractStep({
              runtime: { bots: { list: () => [] } } as never,
              run: ctx.run,
              node,
              bot: { id: 'bot-1', name: 'Analyst', agent: 'pelago-direct', folder: 'bot-1' } as never,
              stepExecId,
              evalRoot,
              prompt: 'Extract',
              policy: { maxTier: 'frontier', externalMaxTier: 'balanced', budget: null } as never,
              vaultSecrets: [],
              signal: ctx.signal
            })
          ).rejects.toThrow(/External pipeline runs cannot extract local files/i)
        }
        return {
          executionMode: 'direct_http',
          botId: 'bot-1',
          modelUsed: 'test',
          sessionId: null,
          delegationId: null,
          output: { summary: 'done' },
          artifactIds: [],
          verification: null,
          costUsd: 0.01
        }
      },
      evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    const runner = new PelagoPipelineEvalRunner({
      store: () => store,
      engine,
      notifyChanged: () => undefined
    })
    const report = await runner.startComparison({
      pipelineId: 'pipe-extract',
      baselineRunIds: ['prun_bot_base', 'prun_webhook_base', 'prun_owner_base'],
      overrides: [{ targetKind: 'all', tier: 'economy' }],
      actsForOwner: true,
      initiatedByBotId: null
    })

    // Wait for async comparison to settle
    for (let i = 0; i < 60; i += 1) {
      const latest = await store.getEvalReport(report.evalId)
      if (latest && latest.status !== 'working') {
        break
      }
      await new Promise((r) => setTimeout(r, 15))
    }

    expect(observedRuns).toHaveLength(3)
    // Bot baseline -> strictly confined
    expect(observedRuns[0]?.actsForOwner).toBe(false)
    expect(observedRuns[0]?.initiatedByBotId).toBe('bot-1')
    expect(observedRuns[0]?.pureMarker).toBe(false)
    // Webhook baseline -> strictly confined with synthetic non-owner sentinel
    expect(observedRuns[1]?.actsForOwner).toBe(false)
    expect(observedRuns[1]?.initiatedByBotId).toBe('__non_owner_baseline__')
    expect(observedRuns[1]?.pureMarker).toBe(false)
    // Pure owner baseline -> allowed
    expect(observedRuns[2]?.actsForOwner).toBe(true)
    expect(observedRuns[2]?.initiatedByBotId).toBeNull()
    expect(observedRuns[2]?.pureMarker).toBe(true)
  })

  it('fixes bindSafeShellTemplateEnv double-quote embedding, rejects single quotes, confines event shell CWD, and blocks .agents/.codex/.gemini sinks', async () => {
    const posixQuoted = bindSafeShellTemplateEnv(
      'git log --grep="{{input.q}}"',
      { input: { q: 'fix $(whoami)' } },
      'linux'
    )
    expect(posixQuoted.command).toBe('git log --grep="$PELAGO_ARG_0"')
    expect(posixQuoted.envVars.PELAGO_ARG_0).toBe('fix $(whoami)')

    const winQuoted = bindSafeShellTemplateEnv(
      'git log --grep="{{input.q}}"',
      { input: { q: 'fix "bad" & calc' } },
      'win32'
    )
    expect(winQuoted.command).toBe('git log --grep="%PELAGO_ARG_0%"')
    expect(winQuoted.envVars.PELAGO_ARG_0).toBe('fix bad  calc')

    const posixEmbedded = bindSafeShellTemplateEnv(
      'echo "prefix_{{input.q}}_suffix" && echo "it\'s {{input.q}}"',
      { input: { q: 'val' } },
      'linux'
    )
    expect(posixEmbedded.command).toBe('echo "prefix_${PELAGO_ARG_0}_suffix" && echo "it\'s $PELAGO_ARG_1"')

    expect(() =>
      bindSafeShellTemplateEnv("echo '{{input.q}}'", { input: { q: 'hi' } }, 'linux')
    ).toThrow(/single quotes/i)
    expect(() =>
      bindSafeShellTemplateEnv("echo 'hello {{input.q}}'", { input: { q: 'hi' } }, 'win32')
    ).toThrow(/single quotes/i)

    // Event-triggered shell CWD must confine strictly to active workspace worktreeId (never _shared or bot homes).
    const workDir = mkdtempSync(join(tmpdir(), 'pelago-event-wt-'))
    tempDirs.push(workDir)
    const mockRuntime = {
      listFolderWorkspaces: () => [{ id: 'f1', folderPath: workDir }],
      listManagedWorktrees: async () => ({ worktrees: [{ id: 'wt-1', path: workDir }] }),
      bots: { list: () => [{ id: 'b1', folder: 'b1' }] }
    } as never

    const confined = await resolvePipelineShellCwdRoots(mockRuntime, 'wt-1', 'event')
    expect(confined.allowedRoots).toEqual([workDir])
    expect(confined.fallbackCwd).toBe(workDir)
    await expect(resolvePipelineShellCwdRoots(mockRuntime, null, 'event')).rejects.toThrow(
      /active workspace worktreeId/i
    )
    const ownerRoots = await resolvePipelineShellCwdRoots(mockRuntime, 'wt-1', 'owner')
    expect(ownerRoots.allowedRoots.length).toBeGreaterThan(1)

    // write_file sink blocks .agents, .codex, and .gemini segments.
    for (const forbiddenPath of [
      '.agents/skills/evil.md',
      '.codex/config.toml',
      '.gemini/settings.json'
    ]) {
      await expect(
        writePipelineSinkFile({
          runtime: mockRuntime,
          worktreeId: 'wt-1',
          actsForOwner: true,
          relativePath: forbiddenPath,
          content: 'blocked',
          mode: 'overwrite'
        })
      ).rejects.toThrow(/protected path segment/i)
    }
  })

  it('separates untrusted webhook/worker event rule authority from OWNER_ACTS_FOR tool-capable bot sessions', async () => {
    const startRun = vi.fn(async (req: Record<string, unknown>) => ({ runId: 'prun_wh_1', ...req }))
    const rawStore = ZtcEventsStore.open(':memory:')
    eventStores.push(rawStore)
    const remoteStore = inProcessZtcEvents(() => rawStore)
    await remoteStore.upsertRule({
      id: 'rule_wh_pipe',
      name: 'Webhook -> Pipe',
      enabled: true,
      eventTypes: ['local.webhook'],
      matchMode: 'all',
      routes: [{ id: 'r1', name: 'Run', action: { kind: 'run_pipeline', pipelineId: 'pipe-1' } }],
      cooldownMs: 0,
      maxDepth: 3
    })
    const host = new ZtcEventsHost({
      db: { events: () => remoteStore },
      botCards: { setActionEventListener: () => undefined } as never,
      runtime: () =>
        ({
          bots: { list: () => [] },
          pelagoOrg: {
            listDepartmentsCached: () => [],
            listDepartments: async () => []
          },
          pelagoPipelines: { engine: { startRun } }
        }) as never,
      notify: () => undefined
    })
    await host.engine.emit({
      type: 'local.webhook',
      source: 'local.webhook',
      subject: 'hook',
      payload: {},
      result: { topic: 'Alert' }
    })
    await host.dispose()

    expect(startRun).toHaveBeenCalledWith(
      expect.objectContaining({
        triggerKind: 'event',
        provenance: 'owner',
        actsForOwner: true,
        untrustedEventSource: true,
        initiatedByBotId: 'event:local.webhook'
      })
    )

    // Untrusted event run MUST NOT launch a tool-capable delegation session with OWNER_ACTS_FOR!
    const untrustedRun = makeRunRecord({
      triggerKind: 'event',
      provenance: 'owner',
      actsForOwner: true,
      initiatedByBotId: 'event:local.webhook'
    })
    Reflect.set(untrustedRun.cursor, 'untrustedEventSource', true)
    expect(isUntrustedEventPipelineRun(untrustedRun)).toBe(true)

    await expect(
      executePipelineAgentStep({
        runtime: {
          bots: {
            list: () => [
              { id: 'bot-1', name: 'Coder', agent: 'claude', folder: 'bot-1', paused: false }
            ]
          },
          pelagoOrg: {
            listDepartmentsCached: () => [],
            listDepartments: async () => []
          }
        } as never,
        run: untrustedRun,
        node: {
          id: 'step-del',
          kind: 'agent_step',
          title: 'Tool Step',
          botTarget: 'bot-1',
          executionMode: 'delegation',
          promptTemplate: 'Run tool'
        },
        stepExecId: 'pstep_1',
        evalRoot: {},
        departments: [],
        signal: new AbortController().signal,
        onSessionBound: async () => undefined,
        waitForSessionTurn: async () => ({ ok: true, text: 'ok', structuredResult: null })
      })
    ).rejects.toThrow(/untrusted source cannot launch a tool-capable owner bot session/i)
  })

  it('isolates parallel branch state/cursor/artifacts and merges deterministically regardless of finish order', async () => {
    const store = openTestStore()
    let releaseBranch0!: () => void
    const branch0Gate = new Promise<void>((r) => {
      releaseBranch0 = r
    })
    const seenInitialKeysByBranch: Record<string, string[]> = {}

    const engine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (ctx, node) => {
        seenInitialKeysByBranch[node.id] = Object.keys(ctx.run.state)
        if (node.id === 'b0') {
          await branch0Gate
          return {
            executionMode: 'direct_http',
            botId: 'bot-0',
            modelUsed: 'm',
            sessionId: null,
            delegationId: null,
            output: { winner: 'from-b0', summary: 'b0' },
            artifactIds: ['art_0'],
            verification: null,
            costUsd: 0.02
          }
        }
        // Branch 1 finishes BEFORE Branch 0!
        releaseBranch0()
        return {
          executionMode: 'direct_http',
          botId: 'bot-1',
          modelUsed: 'm',
          sessionId: null,
          delegationId: null,
          output: { winner: 'from-b1', summary: 'b1' },
          artifactIds: ['art_1'],
          verification: null,
          costUsd: 0.03
        }
      },
      evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    await store.upsertDefinition(
      makeDef(
        'pipe-par-det',
        [
          {
            id: 'par',
            kind: 'parallel',
            title: 'Fan Out',
            maxConcurrency: 2,
            branches: [
              {
                id: 'b0',
                kind: 'agent_step',
                title: 'B0',
                botTarget: 'bot-0',
                executionMode: 'direct_http',
                promptTemplate: '0',
                outputKey: 'sharedKey'
              },
              {
                id: 'b1',
                kind: 'agent_step',
                title: 'B1',
                botTarget: 'bot-1',
                executionMode: 'direct_http',
                promptTemplate: '1',
                outputKey: 'sharedKey'
              }
            ]
          }
        ],
        { defaultState: { seed: true } }
      )
    )

    const started = await engine.startRun({
      pipelineId: 'pipe-par-det',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(started.runId)
    expect(settled?.status).toBe('completed')
    // Both branches saw identical initial state snapshot
    expect(seenInitialKeysByBranch.b0).toEqual(['seed'])
    expect(seenInitialKeysByBranch.b1).toEqual(['seed'])
    // Deterministic 0..1 merge order means branch 1 wins sharedKey even though branch 0 finished LAST!
    expect(settled?.state.sharedKey).toEqual({ winner: 'from-b1', summary: 'b1' })
    expect(settled?.artifactIds).toEqual(['art_0', 'art_1'])
    expect(settled?.totalCostUsd).toBe(0.05)
    expect(settled?.cursor.totalStepExecutions).toBe(2)
    expect(settled?.cursor.completedNodeIds).toEqual(['b0', 'b1', 'par', 'root'])

    // State overflow validation MUST fail BEFORE mutating ctx.stepsById or ctx.run.state
    const huge = 'x'.repeat(180_000)
    const overflowEngine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (_ctx, node) => ({
        executionMode: 'direct_http',
        botId: 'b1',
        modelUsed: 'm',
        sessionId: null,
        delegationId: null,
        output: { blob: huge, id: node.id },
        artifactIds: [],
        verification: null,
        costUsd: 0.01
      }),
      evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })
    await store.upsertDefinition(
      makeDef('pipe-par-overflow', [
        {
          id: 'par-ov',
          kind: 'parallel',
          title: 'Overflow',
          branches: [
            { id: 'ov0', kind: 'agent_step', title: 'OV0', botTarget: 'b1', promptTemplate: '0', outputKey: 'k0' },
            { id: 'ov1', kind: 'agent_step', title: 'OV1', botTarget: 'b1', promptTemplate: '1', outputKey: 'k1' }
          ]
        }
      ])
    )
    const ovStart = await overflowEngine.startRun({
      pipelineId: 'pipe-par-overflow',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const ovSettled = await overflowEngine.waitForRun(ovStart.runId)
    expect(ovSettled?.status).toBe('failed')
    expect(ovSettled?.errorMessage).toMatch(/exceeded safety or byte budget/i)
    expect(ovSettled?.state).toEqual({})
  })

  it('applies root + child subpipeline eval overrides atomically with dynamic bot resolution and aggregates comparableBaselineCost', async () => {
    const store = openTestStore()
    const childPipe = makeDef('pipe-child', [
      {
        id: 'c-step',
        kind: 'agent_step',
        title: 'Child Step',
        botTarget: '$chief',
        executionMode: 'direct_http',
        promptTemplate: 'Hi'
      }
    ])
    const rootPipe = makeDef('pipe-root', [
      {
        id: 'r-step',
        kind: 'agent_step',
        title: 'Root Step',
        botTarget: '$chief',
        executionMode: 'direct_http',
        promptTemplate: 'Hi'
      },
      { id: 'sub', kind: 'subpipeline', title: 'Child', pipelineId: 'pipe-child' }
    ])
    await store.upsertDefinition(childPipe)
    await store.upsertDefinition(rootPipe)

    const now = Date.now()
    const baseRun = makeRunRecord({ runId: 'base-a2a', totalCostUsd: 1.1 })
    const mkStep = (over: Partial<PelagoPipelineStepExecution>): PelagoPipelineStepExecution => ({
      stepExecId: 's1', runId: 'base-a2a', nodeId: 'r-step', nodeTitle: 'Root', nodeKind: 'agent_step',
      iteration: 1, attempt: 1, status: 'completed', executionMode: 'direct_http', botId: 'bot-chief',
      modelUsed: 'm', delegationId: null, sessionId: null, input: null, output: { summary: 'Same output' },
      artifactIds: [], verification: null, gateResult: null, feedback: null, errorMessage: null,
      costUsd: 0.1, startedAt: now, finishedAt: now + 10, updatedAt: now + 10, ...over
    })
    const baseSteps: PelagoPipelineStepExecution[] = [
      mkStep({}),
      mkStep({
        stepExecId: 's2', nodeId: 'rem1', nodeTitle: 'Remote', nodeKind: 'remote_agent_step',
        executionMode: 'a2a_remote', botId: null, modelUsed: 'a2a:peer', delegationId: 't1',
        output: { summary: 'Remote' }, costUsd: 1
      })
    ]
    const candRun = makeRunRecord({ runId: 'cand-a2a', totalCostUsd: 0.1, dryRunSinks: true })
    const candSteps: PelagoPipelineStepExecution[] = [
      { ...baseSteps[0]!, runId: 'cand-a2a', costUsd: 0.1 },
      { ...baseSteps[1]!, runId: 'cand-a2a', costUsd: 0, output: { dryRun: true, simulated: true } }
    ]
    const caseDiff = buildSettledEvalCase(
      buildInitialEvalCase(baseRun, baseSteps),
      summarizeRunMetrics(baseRun, baseSteps),
      candRun,
      candSteps,
      { run: baseRun, steps: baseSteps }
    )
    const agg = aggregateEvalCases([caseDiff])
    expect(agg.totalBaselineCostUsd).toBe(0.1)
    expect(agg.totalCandidateCostUsd).toBe(0.1)
    expect(agg.totalCostSavingsPct).toBe(0)

    await store.saveEvalReport({
      evalId: 'peval_atomic_1',
      pipelineId: 'pipe-root',
      pipelineName: rootPipe.name,
      status: 'completed',
      overrides: [{ targetKind: 'bot', targetId: 'bot-chief', tier: 'economy' }],
      cases: [caseDiff],
      aggregate: agg,
      createdAt: now,
      updatedAt: now,
      settledAt: now
    })

    const applyMethod = PELAGO_PIPELINE_EVAL_METHODS.find(
      (m) => m.name === 'pelago.pipelines.eval.apply'
    )!
    const audits: string[] = []
    const res = (await applyMethod.handler(
      { evalId: 'peval_atomic_1' } as never,
      {
        caller: { kind: 'desktop' },
        runtime: {
          bots: { list: () => [{ id: 'bot-chief', name: 'Chief', org: { role: 'chief' } }] },
          pelagoOrg: {
            listDepartmentsCached: () => [],
            recordAudit: async (entry: { targetId: string }) => {
              audits.push(entry.targetId)
              return { auditId: `aud_${audits.length}` }
            }
          },
          pelagoPipelines: {
            store: () => store,
            getEvalReport: (id: string) => store.getEvalReport(id),
            getDefinition: (id: string) => store.getDefinition(id),
            syncSchedule: async () => undefined
          },
          notifyBotsChanged: () => undefined
        }
      } as never
    )) as { updatedStepIds: string[]; updatedPipelines: { pipelineId: string }[] }

    expect(res.updatedStepIds).toEqual(['r-step', 'Pipeline pipe-child/c-step'])
    expect(res.updatedPipelines.map((p) => p.pipelineId)).toEqual(['pipe-root', 'pipe-child'])
    expect(audits).toEqual(['pipe-root', 'pipe-child'])

    const reloadedRoot = await store.getDefinition('pipe-root')
    const reloadedChild = await store.getDefinition('pipe-child')
    expect(
      reloadedRoot?.rootNode.steps[0]?.kind === 'agent_step'
        ? reloadedRoot.rootNode.steps[0].tier
        : null
    ).toBe('economy')
    expect(
      reloadedChild?.rootNode.steps[0]?.kind === 'agent_step'
        ? reloadedChild.rootNode.steps[0].tier
        : null
    ).toBe('economy')
  })

  it('preserves verification across 3-step chains, routes non-approval pending gates on resume, throws on expired decideGate, cleans up concurrent cancel proposals, and notifies IM cards on settle', async () => {
    const store = openTestStore()
    let clock = 1_700_000_000_000
    const capturedSinkVerifs: unknown[] = []
    const v1 = {
      totalClaims: 3,
      groundedCount: 3,
      exactCount: 3,
      fuzzyCount: 0,
      ungroundedCount: 0,
      groundingRate: 1,
      schemaValid: true,
      verdict: 'verified' as const,
      ungroundedTexts: []
    }
    const engine = new PelagoPipelineEngine({
      store: () => store,
      now: () => clock,
      executeAgentStep: async (_ctx, node) => ({
        executionMode: 'direct_http',
        botId: 'b1',
        modelUsed: 'm',
        sessionId: null,
        delegationId: null,
        output: { summary: node.id },
        artifactIds: node.id === 's1-extract' ? ['art_1'] : [],
        verification: node.id === 's1-extract' ? v1 : null,
        costUsd: 0.01
      }),
      evaluateGate: async (_ctx, node) => ({
        gateKind: node.gate.kind,
        passed: false,
        reason: 'Needs review',
        evaluatedAt: clock
      }),
      applySinks: async (_ctx, _node, _evalRoot, _ids, verif) => {
        capturedSinkVerifs.push(verif)
        return []
      },
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    // 1. 3-step chain preserves cursor verification across 0-artifact intermediate step
    await store.upsertDefinition(
      makeDef('pipe-3step', [
        { id: 's1-extract', kind: 'agent_step', title: 'S1', botTarget: 'b1', promptTemplate: '1' },
        { id: 's2-format', kind: 'agent_step', title: 'S2', botTarget: 'b1', promptTemplate: '2' },
        {
          id: 's3-publish',
          kind: 'agent_step',
          title: 'S3',
          botTarget: 'b1',
          promptTemplate: '3',
          sinks: [{ kind: 'upsert_card', cardId: 'c1', titleTemplate: 'T', markdownTemplate: 'M', attachEvidence: true }]
        }
      ])
    )
    const r3 = await engine.startRun({
      pipelineId: 'pipe-3step',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    expect((await engine.waitForRun(r3.runId))?.status).toBe('completed')
    expect(capturedSinkVerifs).toEqual([v1])

    // 2. Non-approval gate with onFail: 'pause' routes cleanly through decidePipelineGate on resumeRun
    await store.upsertDefinition(
      makeDef('pipe-gate-pause', [
        {
          id: 'g-pause',
          kind: 'gate_step',
          title: 'JSON Check',
          gate: { kind: 'json_path', condition: { path: 'input.ok', op: '=', value: true } },
          onFail: 'pause'
        },
        { id: 'after', kind: 'agent_step', title: 'After', botTarget: 'b1', promptTemplate: 'ok' }
      ])
    )
    const rGate = await engine.startRun({
      pipelineId: 'pipe-gate-pause',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const pausedGate = await engine.waitForRun(rGate.runId)
    expect(pausedGate?.status).toBe('input-required')
    expect(pausedGate?.pausedReason).toBe('gate_escalated')
    expect(pausedGate?.cursor.pendingGateStepExecId).toBeTruthy()
    await engine.resumeRun(rGate.runId, 'Override and proceed')
    const afterResume = await engine.waitForRun(rGate.runId)
    expect(afterResume?.status).toBe('completed')
    expect(afterResume?.cursor.completedNodeIds).toContain('g-pause')

    // 3. decideGate throws cleanly when human_approval timed out instead of falsely succeeding
    await store.upsertDefinition(
      makeDef('pipe-exp', [
        {
          id: 'h-gate',
          kind: 'gate_step',
          title: 'Approve',
          gate: { kind: 'human_approval', title: 'Approve', timeoutMs: 10_000 },
          onFail: 'pause'
        }
      ])
    )
    const rExp = await engine.startRun({
      pipelineId: 'pipe-exp',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    await engine.waitForRun(rExp.runId)
    clock += 15_000
    await expect(engine.decideGate(rExp.runId, 'approved')).rejects.toThrow(/timed out/i)
    expect((await store.getRun(rExp.runId))?.status).toBe('failed')

    // 4. Concurrent cancel during settlePausedPipelineRun settles the newly created proposal
    const raceRun = makeRunRecord({ runId: 'prun_race_cancel', status: 'working' })
    await store.createRun(raceRun)
    const settledProposals: { id: string; decision: string }[] = []
    await settlePausedPipelineRun({
      deps: {
        store: () => store,
        executeAgentStep: async () => ({}) as never,
        evaluateGate: async () => ({}) as never,
        applySinks: async () => [],
        emitEvent: async () => undefined,
        notifyChanged: () => undefined,
        createApprovalProposal: async () => {
          // Simulate cancelPipelineRun racing while proposal is being created!
          await store.updateRunState('prun_race_cancel', ['input-required'], {
            status: 'canceled',
            pausedReason: null,
            errorMessage: 'Canceled concurrently',
            settledAt: clock,
            updatedAt: clock
          })
          return 'prop_orphan_race'
        },
        settleApprovalProposal: async (id, decision) => {
          settledProposals.push({ id, decision })
        }
      },
      claimed: raceRun,
      def: makeDef('pipe-1', []),
      error: new PipelinePauseSignal('human_approval', 'pstep_race', 'Approve', 'Continue?'),
      ts: clock,
      emitIfLive: async () => undefined
    })
    expect(settledProposals).toEqual([{ id: 'prop_orphan_race', decision: 'rejected' }])

    // 5. settleApprovalProposal in host engine deps invokes notifyProposalDecided(saved) for IM cards
    const notified: unknown[] = []
    const decidedRecord = { proposalId: 'prop_im_1', status: 'approved' }
    const hostDeps = buildPelagoPipelineEngineDeps({
      runtime: () =>
        ({
          pelagoOrg: {
            decideProposal: async (id: string) => (id === 'prop_im_1' ? decidedRecord : null),
            notifyProposalDecided: (p: unknown) => notified.push(p)
          }
        }) as never,
      store: () => store,
      engine: () => engine,
      notifyChanged: () => undefined
    })
    await hostDeps.settleApprovalProposal?.('prop_im_1', 'approved', 'ok')
    await hostDeps.settleApprovalProposal?.('prop_already_done', 'approved', 'ok')
    expect(notified).toEqual([decidedRecord])
  })
})
