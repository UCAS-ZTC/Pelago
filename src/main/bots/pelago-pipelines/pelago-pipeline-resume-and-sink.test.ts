// Unit & security tests for SOP failed-step resume, confined `write_file` sinks, and step token usage persistence.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pipelineContainsWriteFileSink } from '../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { botsRootFolder } from '../bot-home'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { writePipelineSinkFile } from './pelago-pipeline-file-sink'
import { applyPipelineStepSinks } from './pelago-pipeline-sinks'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const cleanupDirs: string[] = []
const cleanupStores: PelagoPipelinesStore[] = []

afterEach(() => {
  while (cleanupStores.length > 0) {
    cleanupStores.pop()!.dispose()
  }
  while (cleanupDirs.length > 0) {
    rmSync(cleanupDirs.pop()!, { recursive: true, force: true })
  }
})

function openTempStore(): PelagoPipelinesStore {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-pipe-resume-'))
  cleanupDirs.push(dir)
  const store = PelagoPipelinesStore.open(join(dir, 'pipelines.sqlite'))
  cleanupStores.push(store)
  return store
}

describe('Pelago SOP Resume from Failed Step, write_file Sink & Step Usage', () => {
  it('resumes a failed run from its last completed step without re-executing earlier steps and persists step token usage', async () => {
    const store = openTempStore()
    const now = 1_770_000_000_000
    const def: PelagoPipelineDefinition = {
      pipelineId: 'pipe-resume-test',
      name: 'Resume Checkpoint SOP',
      description: null,
      version: 1,
      enabled: true,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'step_1',
            kind: 'agent_step',
            title: 'Research',
            botTarget: 'bot-1',
            promptTemplate: 'Research {{input.topic}}',
            outputKey: 'research'
          },
          {
            id: 'step_2',
            kind: 'agent_step',
            title: 'Synthesize',
            botTarget: 'bot-2',
            promptTemplate: 'Write from {{state.research.summary}}',
            outputKey: 'report'
          }
        ]
      },
      defaultState: {},
      schedule: null,
      maxTotalCostUsd: 5,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 2,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: now,
      updatedAt: now
    }
    store.upsertDefinition(def)

    const executedNodes: string[] = []
    let failStep2 = true

    const engine = new PelagoPipelineEngine({
      store: () => store as never,
      executeAgentStep: async (_ctx, node) => {
        executedNodes.push(node.id)
        if (node.id === 'step_2' && failStep2) {
          throw new Error('Upstream transient 503')
        }
        return {
          executionMode: 'direct_http',
          botId: node.botTarget,
          modelUsed: 'openai@gpt-5',
          sessionId: null,
          delegationId: null,
          output: { summary: `Result from ${node.id}` },
          artifactIds: [],
          verification: null,
          costUsd: 0.012,
          usage: { inputTokens: 120, outputTokens: 45, cachedTokens: 30 }
        }
      },
      evaluateGate: vi.fn(),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined,
      now: () => now
    })

    const initial = await engine.startRun({
      pipelineId: def.pipelineId,
      input: { topic: 'Q4' },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const failedRun = await engine.waitForRun(initial.runId)
    expect(failedRun?.status).toBe('failed')
    expect(failedRun?.cursor.completedNodeIds).toEqual(['step_1'])
    expect(executedNodes).toEqual(['step_1', 'step_2'])

    // Resume in-place from failed checkpoint -> step_1 MUST NOT re-execute!
    failStep2 = false
    const resumed = await engine.resumeRun(initial.runId, 'Retry step 2 after recovery')
    expect(resumed?.status).toBe('working')
    const settled = await engine.waitForRun(initial.runId)
    expect(settled?.status).toBe('completed')
    expect(settled?.errorMessage).toBeNull()
    expect(settled?.state.research).toEqual({ summary: 'Result from step_1' })
    expect(settled?.state.report).toEqual({ summary: 'Result from step_2' })
    expect(executedNodes).toEqual(['step_1', 'step_2', 'step_2'])

    const steps = store.listStepExecutions(initial.runId)
    const completedStep1 = steps.find((s) => s.nodeId === 'step_1' && s.status === 'completed')
    expect(completedStep1?.usage).toEqual({ inputTokens: 120, outputTokens: 45, cachedTokens: 30 })
  })

  it('confines write_file sink to workspace root, supports overwrite/append, and blocks traversal/protected/non-owner writes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-file-sink-'))
    cleanupDirs.push(dir)
    const fakeRuntime = {
      bots: { list: () => [] },
      listFolderWorkspaces: () => [{ id: 'ws1', folderPath: dir }],
      listManagedWorktrees: async () => ({ worktrees: [] })
    } as never

    const msg1 = await writePipelineSinkFile({
      runtime: fakeRuntime,
      worktreeId: 'folder:ws1',
      actsForOwner: true,
      relativePath: 'reports/daily.md',
      content: '# Daily Summary',
      mode: 'overwrite'
    })
    expect(msg1).toContain('reports/daily.md')
    expect(readFileSync(join(dir, 'reports/daily.md'), 'utf8')).toBe('# Daily Summary')

    await writePipelineSinkFile({
      runtime: fakeRuntime,
      worktreeId: 'folder:ws1',
      actsForOwner: true,
      relativePath: 'reports/daily.md',
      content: 'Second line',
      mode: 'append'
    })
    expect(readFileSync(join(dir, 'reports/daily.md'), 'utf8')).toBe('# Daily Summary\nSecond line')

    // Security rejections
    await expect(
      writePipelineSinkFile({
        runtime: fakeRuntime,
        worktreeId: 'folder:ws1',
        actsForOwner: false,
        relativePath: 'reports/unauth.md',
        content: 'blocked',
        mode: 'overwrite'
      })
    ).rejects.toThrow(/owner-authorized/i)

    await expect(
      writePipelineSinkFile({
        runtime: fakeRuntime,
        worktreeId: 'folder:ws1',
        actsForOwner: true,
        relativePath: '../escape.md',
        content: 'blocked',
        mode: 'overwrite'
      })
    ).rejects.toThrow(/\.\.|traversal/i)

    await expect(
      writePipelineSinkFile({
        runtime: fakeRuntime,
        worktreeId: 'folder:ws1',
        actsForOwner: true,
        relativePath: '.orca/bot-tools.json',
        content: '{}',
        mode: 'overwrite'
      })
    ).rejects.toThrow(/protected path/i)

    await expect(
      writePipelineSinkFile({
        runtime: fakeRuntime,
        worktreeId: 'folder:ws1',
        actsForOwner: true,
        relativePath: '.env.local',
        content: 'SECRET=1',
        mode: 'overwrite'
      })
    ).rejects.toThrow(/protected path/i)

    // C1 / M2 regression: fail closed on unknown worktreeId, bot-home paths, and IDE/repo config paths
    await expect(
      writePipelineSinkFile({
        runtime: fakeRuntime,
        worktreeId: 'folder:does-not-exist',
        actsForOwner: true,
        relativePath: 'reports/leak.md',
        content: 'blocked',
        mode: 'overwrite'
      })
    ).rejects.toThrow(/could not be resolved/i)

    mkdirSync(botsRootFolder(), { recursive: true })
    const botHomeRuntime = {
      bots: { list: () => [] },
      listFolderWorkspaces: () => [{ id: 'bot-home', folderPath: botsRootFolder() }],
      listManagedWorktrees: async () => ({ worktrees: [] })
    } as never
    await expect(
      writePipelineSinkFile({
        runtime: botHomeRuntime,
        worktreeId: 'folder:bot-home',
        actsForOwner: true,
        relativePath: 'SOUL.md',
        content: 'blocked',
        mode: 'overwrite'
      })
    ).rejects.toThrow(/internal Pelago bots directory/i)

    for (const protectedPath of [
      '.github/workflows/ci.yml',
      '.vscode/settings.json',
      'package.json'
    ]) {
      await expect(
        writePipelineSinkFile({
          runtime: fakeRuntime,
          worktreeId: 'folder:ws1',
          actsForOwner: true,
          relativePath: protectedPath,
          content: 'blocked',
          mode: 'overwrite'
        })
      ).rejects.toThrow(/protected path/i)
    }

    // M2 regression: interpolated slashes/traversal inside write_file pathTemplate must be rejected
    const writeFileSpy = vi.fn(async () => 'ok')
    await expect(
      applyPipelineStepSinks(
        { botCards: { upsert: vi.fn(), patchPoint: vi.fn() } as never, writeFile: writeFileSpy },
        {
          sinks: [
            {
              kind: 'write_file',
              pathTemplate: 'reports/{{state.slug}}.md',
              contentTemplate: 'hi',
              mode: 'overwrite'
            }
          ],
          evalRoot: { state: { slug: '../.github/pwn' } },
          pipelineName: 'test',
          stepArtifactIds: [],
          stepVerification: null,
          dryRunSinks: false,
          actsForOwner: true
        }
      )
    ).rejects.toThrow(/unsafe path|traversal|path separators/i)
    expect(writeFileSpy).not.toHaveBeenCalled()
  })

  it('names a result after its workflow and step, in a path that any name fits', async () => {
    const upsert = vi.fn(async (_card: { title: string }) => ({ cardId: 'c', version: 1 }))
    const writeFile = vi.fn(async (_file: { relativePath: string }) => 'ok')
    const run = (pipelineName: string, stepTitle: string, pathTemplate: string) =>
      applyPipelineStepSinks({ botCards: { upsert, patchPoint: vi.fn() } as never, writeFile }, {
        sinks: [
          { kind: 'upsert_card', cardId: 'c', shared: true, titleTemplate: '{{pipeline.name}}', markdownTemplate: 'x' },
          { kind: 'write_file', pathTemplate, contentTemplate: 'x', mode: 'overwrite' }
        ],
        evalRoot: { input: { topic: '../up' } },
        pipelineName,
        stepTitle,
        stepArtifactIds: [],
        stepVerification: null,
        dryRunSinks: false,
        actsForOwner: true
      })
    const path = 'reports/{{pipeline.name}}/{{step.title}}.md'
    await run('Q3: \u9500\u552e/ads', '..\\..\\x', path)
    expect(upsert.mock.calls[0]![0].title).toBe('Q3: \u9500\u552e/ads')
    expect(writeFile.mock.calls[0]![0].relativePath).toBe('reports/Q3- \u9500\u552e-ads/-.-x.md')
    await run('...', '', path)
    expect(writeFile.mock.calls[1]![0].relativePath).toBe('reports/workflow/workflow.md')
    await expect(run('a', 'b', 'reports/{{input.topic}}.md')).rejects.toThrow(/unsafe path/)
  })

  it('prevents decideGate from resurrecting terminal runs, enforces persisted cost cap, detects write_file AST & guards cancel->resume race', async () => {
    const store = openTempStore()
    const now = 1_770_000_000_000
    const def: PelagoPipelineDefinition = {
      pipelineId: 'pipe-security-regressions',
      name: 'Security Regression SOP',
      description: null,
      version: 1,
      enabled: true,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'step_a',
            kind: 'agent_step',
            title: 'Step A',
            botTarget: 'bot-1',
            promptTemplate: 'Go',
            outputKey: 'a',
            sinks: [
              {
                kind: 'write_file',
                pathTemplate: 'out/report.md',
                contentTemplate: '{{output.text}}',
                mode: 'overwrite'
              }
            ]
          },
          {
            id: 'step_b',
            kind: 'agent_step',
            title: 'Step B',
            botTarget: 'bot-1',
            promptTemplate: 'Next',
            outputKey: 'b'
          }
        ]
      },
      defaultState: {},
      schedule: null,
      maxTotalCostUsd: 5,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 2,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: now,
      updatedAt: now
    }
    store.upsertDefinition(def)
    expect(pipelineContainsWriteFileSink(def.rootNode)).toBe(true)

    let releaseFirstStepB!: () => void
    let stepBAttempts = 0
    const engine = new PelagoPipelineEngine({
      store: () => store as never,
      executeAgentStep: async (_ctx, node) => {
        if (node.id === 'step_b') {
          stepBAttempts += 1
          if (stepBAttempts === 1) {
            await new Promise<void>((resolve) => {
              releaseFirstStepB = resolve
            })
            throw new Error('Aborted stale step B')
          }
        }
        return {
          executionMode: 'direct_http',
          botId: node.botTarget,
          modelUsed: 'openai@gpt-5',
          sessionId: null,
          delegationId: null,
          output: { text: `done-${node.id}` },
          artifactIds: [],
          verification: null,
          costUsd: 0.25
        }
      },
      evaluateGate: vi.fn(),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined,
      now: () => now
    })

    // Start run with tight cost cap override (0.50); cancel mid-step_b and immediately resume (Bug #2 race)
    const run = await engine.startRun({
      pipelineId: def.pipelineId,
      input: {},
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true,
      maxTotalCostUsdOverride: 0.5
    })
    const deadline = Date.now() + 1_000
    while (!releaseFirstStepB) {
      if (Date.now() > deadline) {
        throw new Error(`step_b never started; run=${JSON.stringify(store.getRun(run.runId))}`)
      }
      await new Promise((r) => setTimeout(r, 5))
    }
    await engine.cancelRun(run.runId, 'Owner canceled')
    // H1 regression: decideGate on a canceled run MUST NOT resurrect it
    const gateAfterCancel = await engine.decideGate(run.runId, 'rejected', 'late click')
    expect(gateAfterCancel?.status).toBe('canceled')
    const approveAfterCancel = await engine.decideGate(run.runId, 'approved', 'late click')
    expect(approveAfterCancel?.status).toBe('canceled')

    // Resume while old step B unwinds slightly asynchronously
    const resumePromise = engine.resumeRun(run.runId, 'Continue after cancel')
    setTimeout(() => releaseFirstStepB(), 15)
    const resumed = await resumePromise
    expect(resumed?.status).toBe('working')
    const settled = await engine.waitForRun(run.runId)
    expect(settled?.status).toBe('completed')
    expect(settled?.state.b).toEqual({ text: 'done-step_b' })

    // M3 regression: persisted cost cap override prevents resuming an already-at-cap failed run
    const capped = await engine.startRun({
      pipelineId: def.pipelineId,
      input: {},
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true,
      maxTotalCostUsdOverride: 0.2
    })
    const cappedFailed = await engine.waitForRun(capped.runId)
    expect(cappedFailed?.status).toBe('failed')
    await expect(engine.resumeRun(capped.runId)).rejects.toThrow(/cost cap/i)
  })
})
