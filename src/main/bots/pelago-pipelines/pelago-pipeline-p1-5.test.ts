// Unit & integration tests for P1-5: direct_http soul injection, workspace binding, isolated worktrees,
// renderedPrompt persistence, nested loop reset hygiene, and desktop `/pipeline` slash commands.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { exportPelagoPipelineBlueprint } from '../../../shared/ztc-bots/pelago-pipeline-blueprint-export'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  parsePipelineRunArgs,
  parsePipelineSlashCommand
} from '../../../shared/ztc-bots/pelago-pipeline-slash-parser'
import {
  executeOwnerPipelineSlashCommand,
  isPelagoDirectPipelineCommand
} from '../../pelago-direct/pelago-direct-pipeline-command'
import {
  buildPelagoPipelineDirectSystemPrompt,
  shouldInjectDirectPipelinePersona
} from './pelago-pipeline-direct-persona'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import { PipelineSessionWaiterRegistry } from './pelago-pipeline-session-waiters'
import { renderPipelineStepPrompt } from './pelago-pipeline-step-prompt'
import {
  buildPipelineWorkspaceEvalObject,
  resolvePipelineRunWorkspaceContext
} from './pelago-pipeline-workspace-binding'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const tempDirs: string[] = []
const stores: PelagoPipelinesStore[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const s of stores.splice(0)) {
    s.dispose()
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeBot(folder: string, overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-eng',
    name: 'Lead Engineer',
    agent: 'pelago-direct',
    folder,
    folderWorkspaceId: 'fw-bot-eng',
    createdAt: 1,
    org: {
      role: 'lead',
      title: 'Principal Engineer',
      departmentId: 'dept-eng',
      authority: 'member'
    },
    ...overrides
  } as Bot
}

function makeRun(overrides: Partial<PelagoPipelineRun> = {}): PelagoPipelineRun {
  return {
    runId: 'run-p15-test-001',
    pipelineId: 'pipe-p15',
    pipelineVersion: 1,
    pipelineName: 'P1-5 Test Pipe',
    status: 'working',
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    correlationId: 'corr-1',
    parentRunId: null,
    pipelineDepth: 0,
    dryRunSinks: false,
    modelOverrides: [],
    worktreeId: null,
    input: {},
    state: {},
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0,
    startedAt: 1,
    updatedAt: 1,
    settledAt: null,
    createdAt: 1,
    ...overrides
  }
}

describe('P1-5: Direct HTTP persona injection & security boundaries', () => {
  it('injects real SOUL.md, Department Charter, Dept MEMORY & Bot MEMORY for owner inherit runs and scrubs secrets', async () => {
    const root = makeTempDir('p15-soul-')
    const deptDir = join(root, '_departments', 'dept-eng')
    const botHome = join(root, 'bot-eng')
    mkdirSync(deptDir, { recursive: true })
    mkdirSync(botHome, { recursive: true })

    writeFileSync(join(botHome, 'SOUL.md'), 'Always include [ENG-SOUL-MARK]. Secret: sk-secret-99999999')
    writeFileSync(join(botHome, 'MEMORY.md'), 'Prefer strict TypeScript and zero regressions.')
    writeFileSync(join(deptDir, 'MEMORY.md'), 'Department rule: run tests before shipping.')

    const bot = makeBot('bot-eng')
    const node: PelagoPipelineAgentStepNode = {
      id: 'draft',
      kind: 'agent_step',
      title: 'Draft',
      botTarget: bot.id,
      executionMode: 'direct_http',
      promptTemplate: 'Summarize'
    }
    const prompts = await buildPelagoPipelineDirectSystemPrompt({
      run: makeRun(),
      node,
      bot,
      botsRoot: root,
      departments: [
        {
          deptId: 'dept-eng',
          name: 'Engineering',
          kind: 'department',
          kindLabel: null,
          charter: 'Ship verified code with [CHARTER-ENG-2026].',
          parentDeptId: null,
          headBotId: bot.id,
          linkedGroupId: null,
          autoSyncChannel: false,
          accentToken: 'chart-1',
          sortOrder: 0,
          createdAt: 1,
          updatedAt: 1
        }
      ],
      vaultSecrets: ['sk-secret-99999999']
    })
    const combined = prompts.join('\n')

    expect(combined).toContain('Lead Engineer')
    expect(combined).toContain('[ENG-SOUL-MARK]')
    expect(combined).toContain('[CHARTER-ENG-2026]')
    expect(combined).toContain('Department rule: run tests before shipping.')
    expect(combined).toContain('Prefer strict TypeScript')
    expect(combined).not.toContain('sk-secret-99999999')
  })

  it('strictly forces stateless mode for explicit stateless, A2A, external, or non-owner runs', async () => {
    const root = makeTempDir('p15-stateless-')
    const botHome = join(root, 'bot-eng')
    mkdirSync(botHome, { recursive: true })
    writeFileSync(join(botHome, 'SOUL.md'), 'CONFIDENTIAL-SOUL-NEVER-LEAK')
    const bot = makeBot('bot-eng')

    const inheritNode: PelagoPipelineAgentStepNode = {
      id: 's1',
      kind: 'agent_step',
      title: 'S1',
      botTarget: bot.id,
      executionMode: 'direct_http',
      personaMode: 'inherit',
      promptTemplate: 'Hi'
    }
    const statelessNode: PelagoPipelineAgentStepNode = { ...inheritNode, personaMode: 'stateless' }

    expect(shouldInjectDirectPipelinePersona(makeRun(), inheritNode)).toBe(true)
    expect(shouldInjectDirectPipelinePersona(makeRun(), statelessNode)).toBe(false)
    expect(shouldInjectDirectPipelinePersona(makeRun({ provenance: 'external' }), inheritNode)).toBe(false)
    expect(shouldInjectDirectPipelinePersona(makeRun({ triggerKind: 'a2a' }), inheritNode)).toBe(false)
    expect(shouldInjectDirectPipelinePersona(makeRun({ actsForOwner: false }), inheritNode)).toBe(false)

    const a2aPrompts = await buildPelagoPipelineDirectSystemPrompt({
      run: makeRun({ provenance: 'external', triggerKind: 'a2a', actsForOwner: false }),
      node: inheritNode,
      bot,
      botsRoot: root,
      departments: [],
      vaultSecrets: []
    })
    const combined = a2aPrompts.join('\n')
    expect(combined).not.toContain('CONFIDENTIAL-SOUL-NEVER-LEAK')
    expect(combined).toContain('Lead Engineer')
  })
})

describe('P1-5: SQLite persistence, blueprint portability & nested loop reset', () => {
  it('persists defaultWorktreeId and renderedPrompt in SQLite and strips defaultWorktreeId on blueprint export', () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const now = Date.now()
    const saved = db.upsertDefinition({
      pipelineId: 'pipe-ws',
      name: 'Workspace Pipe',
      description: null,
      version: 1,
      enabled: true,
      defaultWorktreeId: 'wt-repo-main',
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'step-1',
            kind: 'agent_step',
            title: 'Step 1',
            botTarget: '$chief',
            executionMode: 'direct_http',
            personaMode: 'stateless',
            promptTemplate: 'Check {{workspace.path}}'
          }
        ]
      },
      defaultState: {},
      schedule: null,
      maxTotalCostUsd: null,
      maxDurationMs: null,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: now,
      updatedAt: now
    })
    expect(saved.defaultWorktreeId).toBe('wt-repo-main')
    expect(db.getDefinition('pipe-ws')?.defaultWorktreeId).toBe('wt-repo-main')

    const exported = exportPelagoPipelineBlueprint(saved)
    expect(exported.file.pipeline.defaultWorktreeId).toBeNull()

    db.createRun(makeRun({ runId: 'run-rp', pipelineId: 'pipe-ws' }), {
      eventId: 'ev-1',
      runId: 'run-rp',
      stepExecId: null,
      nodeId: null,
      iteration: null,
      kind: 'run_started',
      summary: 'Started',
      data: {},
      createdAt: now
    })
    db.saveStepExecution({
      stepExecId: 'se-1',
      runId: 'run-rp',
      nodeId: 'step-1',
      nodeKind: 'agent_step',
      nodeTitle: 'Step 1',
      attempt: 1,
      iteration: 1,
      status: 'working',
      executionMode: 'direct_http',
      botId: 'bot-1',
      modelUsed: 'ztc-fuse/group/gm',
      sessionId: null,
      delegationId: null,
      renderedPrompt: 'Hello world rendered prompt',
      input: null,
      output: null,
      gateResult: null,
      feedback: null,
      artifactIds: [],
      verification: null,
      errorMessage: null,
      costUsd: 0,
      startedAt: now,
      updatedAt: now,
      finishedAt: null
    })
    expect(db.listStepExecutions('run-rp')[0]?.renderedPrompt).toBe('Hello world rendered prompt')
  })

  it('resets nested inner loop iterations when an outer loop bounces via loop_continue', async () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const remote = inProcessPelagoPipelines(() => db)
    const now = Date.now()
    const def: PelagoPipelineDefinition = {
      pipelineId: 'pipe-nested-loop',
      name: 'Nested Loop Pipe',
      description: null,
      version: 1,
      enabled: true,
      defaultWorktreeId: null,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'outer-loop',
            kind: 'loop',
            title: 'Outer',
            maxIterations: 2,
            onExhausted: 'fail',
            body: [
              {
                id: 'inner-loop',
                kind: 'loop',
                title: 'Inner',
                maxIterations: 2,
                onExhausted: 'fail',
                body: [
                  {
                    id: 'inner-step',
                    kind: 'agent_step',
                    title: 'Inner Step',
                    botTarget: 'bot-1',
                    executionMode: 'direct_http',
                    promptTemplate: 'Inner run'
                  },
                  {
                    id: 'inner-gate',
                    kind: 'gate_step',
                    title: 'Inner Gate',
                    gate: { kind: 'json_path', condition: { path: 'prev.innerDone', op: '=', value: true } },
                    onFail: 'loop_continue'
                  }
                ]
              },
              {
                id: 'outer-gate',
                kind: 'gate_step',
                title: 'Outer Gate',
                gate: { kind: 'json_path', condition: { path: 'prev.outerDone', op: '=', value: true } },
                onFail: 'loop_continue'
              }
            ]
          }
        ]
      },
      defaultState: {},
      schedule: null,
      maxTotalCostUsd: null,
      maxDurationMs: null,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: now,
      updatedAt: now
    }
    db.upsertDefinition(def)

    let innerCalls = 0
    const engine = new PelagoPipelineEngine({
      store: () => remote,
      executeAgentStep: async () => {
        innerCalls += 1
        // Outer iter 1: inner iter 1 fails inner-gate, inner iter 2 passes inner-gate but fails outer-gate.
        // Outer iter 2: inner loop MUST start fresh from iter 1 (call 3 fails inner, call 4 passes both)!
        return {
          executionMode: 'direct_http',
          botId: 'bot-1',
          modelUsed: 'mock/m',
          sessionId: null,
          delegationId: null,
          renderedPrompt: `call-${innerCalls}`,
          output: {
            innerDone: innerCalls % 2 === 0,
            outerDone: innerCalls >= 4
          },
          artifactIds: [],
          verification: null,
          costUsd: 0
        }
      },
      evaluateGate: (ctx, node, evalRoot) =>
        evaluatePipelineGate(
          {
            getArtifact: async () => null,
            getManyArtifactSummaries: async () => [],
            checkSourceFreshness: async () => []
          },
          {
            gate: node.gate,
            evalRoot,
            prevStepArtifactIds: ctx.lastArtifactIds,
            runArtifactIds: ctx.run.artifactIds,
            runId: ctx.run.runId,
            dryRunSkipShell: false
          }
        ),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    const started = await engine.startRun({
      pipelineId: def.pipelineId,
      input: {},
      worktreeId: null,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true,
      dryRunSinks: false,
      modelOverrides: []
    })
    const settled = await engine.waitForRun(started.runId)
    expect(settled?.status).toBe('completed')
    expect(innerCalls).toBe(4)
  })
})

describe('P1-5: Workspace binding & isolated Git worktree provisioning', () => {
  it('returns null for external/A2A runs and auto-creates an isolated branch when targeting main worktree', async () => {
    const repoPath = makeTempDir('p15-repo-')
    const isoPath = makeTempDir('p15-iso-')
    const createManagedWorktree = vi.fn().mockResolvedValue({
      worktree: {
        id: 'wt-iso-1',
        repoId: 'repo-1',
        path: isoPath,
        branch: 'pipe-runp15',
        isMainWorktree: false,
        displayName: 'pipe-runp15'
      }
    })
    const runtime = {
      bots: { list: () => [] },
      listFolderWorkspaces: () => [],
      pelagoPipelines: { listDefinitions: async () => [] },
      listManagedWorktrees: async () => ({
        worktrees: [
          {
            id: 'wt-main',
            repoId: 'repo-1',
            path: repoPath,
            branch: 'main',
            isMainWorktree: true,
            isArchived: false,
            displayName: 'main'
          }
        ]
      }),
      requireStore: () => ({
        getRepos: () => [{ id: 'repo-1', displayName: 'DemoRepo', path: repoPath }]
      }),
      createManagedWorktree
    } as never

    const toolDef = {
      pipelineId: 'p-code',
      name: 'Code Pipe',
      rootNode: {
        id: 'root',
        kind: 'sequence' as const,
        steps: [
          {
            id: 'b',
            kind: 'agent_step' as const,
            title: 'Build',
            botTarget: 'bot-eng',
            executionMode: 'delegation' as const,
            promptTemplate: 'Edit {{workspace.path}}'
          }
        ]
      }
    } as PelagoPipelineDefinition

    // External A2A runs NEVER resolve local host workspaces.
    const extWs = await resolvePipelineRunWorkspaceContext(
      runtime,
      makeRun({ worktreeId: 'wt-main', provenance: 'external', actsForOwner: false }),
      toolDef
    )
    expect(extWs).toBeNull()
    expect(createManagedWorktree).not.toHaveBeenCalled()

    // Trusted owner run targeting main worktree auto-provisions an isolated branch!
    const run = makeRun({ worktreeId: 'wt-main' })
    const ws = await resolvePipelineRunWorkspaceContext(runtime, run, toolDef)
    expect(createManagedWorktree).toHaveBeenCalledTimes(1)
    expect(ws?.effectiveWorktreeId).toBe('wt-iso-1')
    expect(ws?.isIsolatedBranch).toBe(true)
    expect(ws?.branch).toBe('pipe-runp15')
    expect(buildPipelineWorkspaceEvalObject(ws)).toMatchObject({
      path: isoPath,
      branch: 'pipe-runp15',
      isIsolatedBranch: true
    })
  })
})

describe('P1-5: Desktop /pipeline slash command parser & owner RBAC', () => {
  it('parses quoted pipeline names, key=value args, status/approve/reject, and rejects prototype pollution', () => {
    expect(parsePipelineSlashCommand('/pipeline')).toEqual({ action: 'list' })
    expect(parsePipelineSlashCommand('/pipeline list')).toEqual({ action: 'list' })

    const runCmd = parsePipelineSlashCommand(
      '/pipeline run "Code Review Loop" task="Fix add(a,b)" testCommand=\'npm test\''
    )
    expect(runCmd?.action).toBe('run')
    if (runCmd?.action === 'run') {
      expect(runCmd.parsed).toEqual({
        ok: true,
        pipelineId: 'Code Review Loop',
        input: { task: 'Fix add(a,b)', testCommand: 'npm test' }
      })
    }

    const polluted = parsePipelineRunArgs('run pipe-1 __proto__=bad')
    expect(polluted.ok).toBe(false)

    expect(parsePipelineSlashCommand('/pipeline status')).toEqual({ action: 'status' })
    expect(parsePipelineSlashCommand('/pipeline status run_abc')).toEqual({
      action: 'status',
      runId: 'run_abc'
    })
    expect(parsePipelineSlashCommand('/pipeline approve run_abc ship it now')).toEqual({
      action: 'approve',
      runId: 'run_abc',
      note: 'ship it now'
    })
  })

  it('refuses /pipeline execution inside an active pipeline step session (anti-recursion)', async () => {
    const runtime = {
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getExternalConversationSeam: () => null,
      pelagoPipelines: {
        hasActivePipelinesForSession: () => true,
        isIsolatedWorktreeSession: () => true,
        findActiveStepBySession: async () => null
      }
    } as never
    const res = await executeOwnerPipelineSlashCommand({
      runtime,
      sessionId: 'sess-pipe-step',
      workspaceId: 'wt-1',
      rawText: '/pipeline list'
    })
    expect(res.replyText).toContain('direct desktop owner sessions')
  })

  it('rejects non-host/bot/paired-device messages as /pipeline commands and preserves Windows paths in quotes', () => {
    expect(isPelagoDirectPipelineCommand('/pipeline list', { blocks: [], typedBy: { by: 'host' } })).toBe(true)
    expect(isPelagoDirectPipelineCommand('/pipeline list', { blocks: [], typedBy: { by: 'device' } })).toBe(false)
    expect(isPelagoDirectPipelineCommand('/pipeline list', { blocks: [], typedBy: { by: 'agent' } })).toBe(false)
    expect(isPelagoDirectPipelineCommand('/pipeline list', { blocks: [], typedBy: { by: 'host' }, from: 'bot-1' })).toBe(false)
    expect(isPelagoDirectPipelineCommand('/pipeline list', { blocks: [], typedBy: { by: 'host' }, automationRun: {} })).toBe(false)

    const winPath = parsePipelineSlashCommand('/pipeline run p1 file="C:\\Users\\alice\\notes\\test.pdf"')
    expect(winPath?.action).toBe('run')
    if (winPath?.action === 'run' && winPath.parsed.ok) {
      expect(winPath.parsed.input.file).toBe('C:\\Users\\alice\\notes\\test.pdf')
    }
  })

  it('preserves multiline >200-char git diffs in renderPipelineStepPrompt and buffers early session settlements', async () => {
    const longDiff = `diff --git a/math.js b/math.js\nindex 111..222 100644\n--- a/math.js\n+++ b/math.js\n@@ -1,3 +1,3 @@\n-export function add(a, b) { return a - b }\n+export function add(a, b) { return a + b }\n${'// padding '.repeat(35)}`
    const rendered = renderPipelineStepPrompt('Review:\n{{steps.builder-step.codeDelivery.diffPreview}}', {
      steps: { 'builder-step': { codeDelivery: { diffPreview: longDiff } } }
    })
    expect(rendered).toContain('+export function add(a, b) { return a + b }')
    expect(rendered.length).toBeGreaterThan(400)

    const registry = new PipelineSessionWaiterRegistry()
    registry.registerSession('run-1', 'sess-fast', 'bot-1', true)
    registry.settle({ sessionId: 'sess-fast', ok: true, text: 'fast done' })
    const settled = await registry.waitForTurn('run-1', 'bot-1', 'sess-fast', 5_000, new AbortController().signal)
    expect(settled.ok).toBe(true)
    expect(settled.text).toBe('fast done')
    expect(registry.hasActiveSession('sess-fast')).toBe(false)
    expect(registry.isIsolatedWorktreeSession('sess-fast')).toBe(false)
  })
})
