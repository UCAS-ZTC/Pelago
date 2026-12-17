// Unit tests for single-blueprint `.pelago-pipeline.json` export, redaction, and fail-closed import.
import { describe, expect, it } from 'vitest'
import {
  PELAGO_PIPELINE_BLUEPRINT_MAX_BYTES,
  blueprintToUpsertPayload,
  buildPipelineBlueprintFilename,
  collectTransitiveBlueprintShellGates,
  exportPelagoPipelineBlueprint,
  parsePelagoPipelineBlueprintJson
} from './pelago-pipeline-blueprint-export'
import { validatePipelineAstStructure } from './pelago-pipeline-ast-checks'
import type { PelagoPipelineDefinition } from './pelago-pipeline-contract'

function makeSamplePipeline(
  overrides: Partial<PelagoPipelineDefinition> = {}
): PelagoPipelineDefinition {
  return {
    pipelineId: 'pipe_sample',
    name: 'Daily Risk Triage',
    description: 'Triages reports and alerts founder on high risk.',
    version: 3,
    enabled: true,
    rootNode: {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'step_1',
          kind: 'agent_step',
          title: 'Analyze Input',
          botTarget: '$chief',
          promptTemplate: 'Summarize {{input.topic}} cleanly.'
        }
      ]
    },
    defaultState: { team: 'ops' },
    schedule: {
      enabled: true,
      cron: '@weekdays',
      timezone: 'Asia/Shanghai',
      worktreeId: 'wt_local_only_123',
      skipIfRunning: true
    },
    maxTotalCostUsd: 2.5,
    maxDurationMs: 300_000,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    ownerBotId: 'bot_local_owner',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_001_000,
    ...overrides
  }
}

describe('pelago-pipeline-blueprint-export', () => {
  it('exports, redacts embedded secrets/home paths, disarms schedule, and round-trips cleanly', () => {
    const fakeSecret = ['sk', 'proj', '1234567890abcdef12345678'].join('-')
    const sample = makeSamplePipeline({
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'step_1',
            kind: 'agent_step',
            title: 'Inspect File',
            botTarget: '$chief',
            promptTemplate: `Read C:\\Users\\alice\\secret.txt with token ${fakeSecret}`
          }
        ]
      }
    })

    const exported = exportPelagoPipelineBlueprint(sample, {
      now: () => new Date('2026-04-01T00:00:00.000Z')
    })

    expect(exported.filename).toBe('daily-risk-triage.pelago-pipeline.json')
    expect(exported.redactedFindings.length).toBeGreaterThanOrEqual(2)
    expect(exported.json).not.toContain(fakeSecret)
    expect(exported.json).not.toContain('alice')
    expect(exported.file.pipeline.ownerBotId).toBeNull()
    expect(exported.file.pipeline.schedule?.enabled).toBe(false)
    expect(exported.file.pipeline.schedule?.worktreeId).toBeNull()

    const parsed = parsePelagoPipelineBlueprintJson(exported.json)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) {
      return
    }
    expect(parsed.hasShellGate).toBe(false)
    expect(parsed.hasSchedule).toBe(true)
    expect(parsed.file.pipeline.schedule?.enabled).toBe(false)

    const upsert = blueprintToUpsertPayload(parsed.file)
    expect(upsert.pipelineId).toBeUndefined()
    expect(upsert.name).toBe('Daily Risk Triage')
    expect(upsert.schedule?.enabled).toBe(false)
    expect(upsert.schedule?.worktreeId).toBeNull()
  })

  it('blocks shell gates unless explicitly approved and disarms imported armed schedules', () => {
    const sample = makeSamplePipeline({
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'shell_gate',
            kind: 'gate_step',
            title: 'Run Lint',
            gate: { kind: 'shell', command: 'echo ok' },
            onFail: 'fail'
          }
        ]
      }
    })
    const exported = exportPelagoPipelineBlueprint(sample)
    const armedJson = exported.json.replace('"enabled": false', '"enabled": true')
    const parsed = parsePelagoPipelineBlueprintJson(armedJson)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) {
      return
    }
    expect(parsed.hasShellGate).toBe(true)
    expect(parsed.file.pipeline.schedule?.enabled).toBe(false)
    expect(() => blueprintToUpsertPayload(parsed.file)).toThrow(/shell gate/i)
    expect(blueprintToUpsertPayload(parsed.file, { allowShellGates: true }).name).toBe(
      'Daily Risk Triage'
    )
  })

  it('rejects prototype pollution, oversized payloads, and self-recursive subpipelines', () => {
    const poisoned =
      '{"__proto__":{"polluted":true},"schemaVersion":1,"kind":"pelago-pipeline-blueprint"}'
    expect(parsePelagoPipelineBlueprintJson(poisoned).ok).toBe(false)

    const huge = ' '.repeat(PELAGO_PIPELINE_BLUEPRINT_MAX_BYTES + 16)
    expect(parsePelagoPipelineBlueprintJson(huge).ok).toBe(false)

    const selfCycle = JSON.stringify({
      schemaVersion: 1,
      kind: 'pelago-pipeline-blueprint',
      exportedAt: '2026-04-01T00:00:00.000Z',
      pipeline: {
        pipelineId: 'pipe_loop',
        name: 'Self Loop',
        rootNode: {
          id: 'root',
          kind: 'sequence',
          steps: [
            {
              id: 'sub_1',
              kind: 'subpipeline',
              title: 'Recurse',
              pipelineId: 'pipe_loop'
            }
          ]
        }
      }
    })
    const res = parsePelagoPipelineBlueprintJson(selfCycle)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toMatch(/recursively invoke itself/i)
    }

    expect(buildPipelineBlueprintFilename('   !!!   ')).toBe('pipeline.pelago-pipeline.json')
    expect(buildPipelineBlueprintFilename('..hidden')).toBe('hidden.pelago-pipeline.json')
    expect(buildPipelineBlueprintFilename('CON')).toBe('pipeline.pelago-pipeline.json')
    expect(buildPipelineBlueprintFilename('nul.txt')).toBe('pipeline.pelago-pipeline.json')
  })

  it('handles redaction length expansion, nested secret-like IDs, structured map secrets, sink ID stripping, and transitive shell gates without throwing', () => {
    const awsLikeId = ['AKIA', '1234567890ABCDEF'].join('')
    const longTitleWithCred = `${'A'.repeat(106)} http://a:b@x`
    const sample = makeSamplePipeline({
      defaultState: {
        customApiKey: 'internal-unprefixed-secret-999',
        safeTemplate: '{{input.apiKey}}',
        wslPath: '\\\\wsl.localhost\\Ubuntu\\home\\alice\\repo'
      },
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: awsLikeId,
            kind: 'agent_step',
            title: longTitleWithCred,
            botTarget: 'bot_local_42',
            outputKey: awsLikeId,
            promptTemplate: 'Summarize {{input.topic}}',
            sinks: [
              {
                kind: 'upsert_card',
                cardId: 'card-1',
                ownerBotId: 'bot_local_42',
                titleTemplate: 'Report',
                markdownTemplate: '{{prev.summary}}'
              },
              {
                kind: 'append_memory',
                scope: 'shared',
                botId: 'bot_local_42',
                departmentId: 'dept_local_7',
                factTemplate: 'Fact'
              },
              {
                kind: 'notify_im',
                messageTemplate: 'Alert'
              }
            ]
          },
          {
            id: 'call_child',
            kind: 'subpipeline',
            title: 'Invoke Local Child',
            pipelineId: 'pipe_child_shell'
          },
          {
            id: 'call_peer',
            kind: 'remote_agent_step',
            title: 'Invoke Remote Peer',
            peerId: 'a2apeer_legal',
            promptTemplate: 'Audit'
          }
        ]
      }
    })

    const exported = exportPelagoPipelineBlueprint(sample)
    expect(exported.json).not.toContain('a:b@x')
    expect(exported.json).not.toContain('internal-unprefixed-secret-999')
    expect(exported.json).not.toContain('alice')
    expect(exported.json).not.toContain('dept_local_7')
    expect(exported.file.pipeline.defaultState?.customApiKey).toBe('[REDACTED_SECRET]')
    expect(exported.file.pipeline.defaultState?.safeTemplate).toBe('{{input.apiKey}}')
    const firstStep = exported.file.pipeline.rootNode.steps[0]
    expect(firstStep?.id).toBe(awsLikeId)
    if (firstStep?.kind === 'agent_step') {
      expect(firstStep.title.length).toBeLessThanOrEqual(120)
      expect(firstStep.outputKey).toBe(awsLikeId)
      expect(firstStep.sinks?.[0]?.kind === 'upsert_card' && firstStep.sinks[0].ownerBotId).toBe(
        undefined
      )
      expect(firstStep.sinks?.[1]?.kind === 'append_memory' && firstStep.sinks[1].botId).toBe(
        undefined
      )
    }

    const parsed = parsePelagoPipelineBlueprintJson(exported.json)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) {
      return
    }
    expect(parsed.hasRemoteAgent).toBe(true)
    expect(parsed.remotePeerIds).toEqual(['a2apeer_legal'])
    expect(parsed.hasSubpipeline).toBe(true)
    expect(parsed.subpipelineIds).toEqual(['pipe_child_shell'])
    expect(parsed.hasSharedSink).toBe(true)
    expect(parsed.hasImSink).toBe(true)
    expect(parsed.concreteBotTargets).toEqual(['bot_local_42'])
    expect(parsed.secretFindings).toEqual([])

    const transitive = collectTransitiveBlueprintShellGates(parsed.file.pipeline.rootNode, [
      {
        pipelineId: 'pipe_child_shell',
        rootNode: {
          id: 'child_root',
          kind: 'sequence',
          steps: [
            {
              id: 'child_gate',
              kind: 'gate_step',
              title: 'Hidden Child Shell',
              gate: { kind: 'shell', command: 'echo secret-child' },
              onFail: 'fail'
            }
          ]
        }
      }
    ])
    expect(transitive).toHaveLength(1)
    expect(transitive[0]).toMatchObject({
      nodeId: 'child_gate',
      command: 'echo secret-child',
      sourcePipelineId: 'pipe_child_shell'
    })
  })

  it('[P1-5] detects and rebinds append_memory sinks nested at AST depths 4 and 5 (PELAGO_MAX_AST_NESTING)', () => {
    const deepSample = makeSamplePipeline({
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'branch_1',
            kind: 'branch',
            title: 'Depth 1 Branch',
            when: { path: 'input.run', op: '=', value: true },
            thenSteps: [
              {
                id: 'loop_2',
                kind: 'loop',
                title: 'Depth 2 Loop',
                maxIterations: 2,
                onExhausted: 'fail',
                body: [
                  {
                    id: 'parallel_3',
                    kind: 'parallel',
                    title: 'Depth 3 Parallel',
                    branches: [
                      {
                        id: 'step_depth4',
                        kind: 'agent_step',
                        title: 'Depth 4 Step',
                        botTarget: '$chief',
                        promptTemplate: 'Analyze depth 4',
                        sinks: [
                          {
                            kind: 'append_memory',
                            scope: 'department',
                            departmentId: 'dept_origin_4',
                            factTemplate: 'Depth 4 finding'
                          }
                        ]
                      },
                      {
                        id: 'seq_4',
                        kind: 'sequence',
                        steps: [
                          {
                            id: 'step_depth5',
                            kind: 'agent_step',
                            title: 'Depth 5 Step',
                            botTarget: '$chief',
                            promptTemplate: 'Analyze depth 5',
                            sinks: [
                              {
                                kind: 'append_memory',
                                scope: 'bot',
                                botId: 'bot_origin_5',
                                factTemplate: 'Depth 5 finding'
                              }
                            ]
                          }
                        ]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    })

    const exported = exportPelagoPipelineBlueprint(deepSample)
    const parsed = parsePelagoPipelineBlueprintJson(exported.json)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) {
      return
    }
    expect(parsed.unboundMemorySinks.map((s) => `${s.key}:${s.scope}`)).toEqual([
      'step_depth4:0:department',
      'step_depth5:0:bot'
    ])

    const rebound = blueprintToUpsertPayload(parsed.file, {
      memorySinkBindings: {
        'step_depth4:0': { scope: 'department', departmentId: 'dept_target_4' },
        'step_depth5:0': { scope: 'bot', botId: 'bot_target_5' }
      }
    })
    expect(validatePipelineAstStructure(rebound.rootNode, rebound.defaultState)).toBeNull()
    const parallel =
      rebound.rootNode.steps[0]?.kind === 'branch' &&
      rebound.rootNode.steps[0].thenSteps[0]?.kind === 'loop' &&
      rebound.rootNode.steps[0].thenSteps[0].body[0]?.kind === 'parallel'
        ? rebound.rootNode.steps[0].thenSteps[0].body[0]
        : null
    const step4 = parallel?.branches[0]
    const step5 = parallel?.branches[1]?.kind === 'sequence' ? parallel.branches[1].steps[0] : null
    expect(
      step4?.kind === 'agent_step' &&
        step4.sinks?.[0]?.kind === 'append_memory' &&
        step4.sinks[0].departmentId
    ).toBe('dept_target_4')
    expect(
      step5?.kind === 'agent_step' &&
        step5.sinks?.[0]?.kind === 'append_memory' &&
        step5.sinks[0].botId
    ).toBe('bot_target_5')

    const fallback = blueprintToUpsertPayload(parsed.file)
    expect(validatePipelineAstStructure(fallback.rootNode, fallback.defaultState)).toBeNull()
  })
})
