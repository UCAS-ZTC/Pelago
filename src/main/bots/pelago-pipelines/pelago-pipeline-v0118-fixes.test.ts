// Regression tests for Pelago v0.1.18 SOP Pipeline json_path gate, reserved-key handling & unpaired notify_im resilience (agent_step + remote_agent_step).
import { describe, expect, it, vi } from 'vitest'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import { applyPipelineStepSinks } from './pelago-pipeline-sinks'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

function baseDef(
  pipelineId: string,
  name: string,
  rootNode: PelagoPipelineDefinition['rootNode']
): PelagoPipelineDefinition {
  const now = 1_770_000_000_000
  return {
    pipelineId,
    name,
    description: null,
    version: 1,
    enabled: true,
    rootNode,
    defaultState: {},
    schedule: null,
    maxTotalCostUsd: 2,
    maxDurationMs: 60_000,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: now,
    updatedAt: now
  }
}

const emptyGateDeps = {
  getArtifact: async () => null,
  getManyArtifactSummaries: async () => [],
  checkSourceFreshness: async () => []
}

describe('Pelago v0.1.18 SOP Pipeline Gate & Sink Resilience', () => {
  it('passes a2a-readonly-brief json_path gate with { summary, keyPoints }, supports legacy bare keys, and never falls back on reserved evalRoot keys', async () => {
    const store = PelagoPipelinesStore.open(':memory:')
    const remote = inProcessPelagoPipelines(() => store)
    const def = baseDef('a2a-readonly-brief', 'A2A Read-Only Brief', {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'a2a-brief-draft',
          kind: 'agent_step',
          title: 'Synthesize Read-Only Structured Brief',
          botTarget: 'bot-analyst',
          executionMode: 'direct_http',
          tier: 'economy',
          outputMode: 'json',
          outputKey: 'brief',
          promptTemplate: 'Brief on {{input.topic}}'
        },
        {
          id: 'a2a-brief-gate',
          kind: 'gate_step',
          title: '0-Token JSON Structure Gate',
          gate: {
            kind: 'json_path',
            condition: { path: 'prev.summary', op: 'exists' },
            requiredKeys: ['prev.summary', 'prev.keyPoints']
          },
          onFail: 'fail'
        }
      ]
    })
    await remote.upsertDefinition(def)

    const engine = new PelagoPipelineEngine({
      store: () => remote,
      executeAgentStep: async (_ctx, node) => ({
        executionMode: 'direct_http',
        botId: node.botTarget,
        modelUsed: 'openai@gpt-5-mini',
        sessionId: null,
        delegationId: null,
        output: {
          summary: 'Q4 revenue grew 18% YoY.',
          keyPoints: ['ARR +18%', 'Gross margin 82%'],
          confidence: 'high'
        },
        artifactIds: [],
        verification: null,
        costUsd: 0.002
      }),
      evaluateGate: async (ctx, node, evalRoot) =>
        evaluatePipelineGate(emptyGateDeps, {
          gate: node.gate,
          evalRoot,
          prevStepArtifactIds: ctx.lastArtifactIds,
          runArtifactIds: ctx.run.artifactIds,
          runId: ctx.run.runId
        }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    const started = await engine.startRun({
      pipelineId: def.pipelineId,
      input: { topic: 'Q4 Earnings' },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(started.runId)
    expect(settled?.status).toBe('completed')

    // Legacy saved pipelines with bare requiredKeys: ['summary', 'keyPoints'] also pass.
    const legacyPass = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        condition: { path: 'prev.summary', op: 'exists' },
        requiredKeys: ['summary', 'keyPoints']
      },
      evalRoot: {
        prev: { summary: 'ok', keyPoints: ['a'] },
        output: { summary: 'ok', keyPoints: ['a'] }
      },
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-legacy'
    })
    expect(legacyPass.passed).toBe(true)

    // Missing bare key still fails cleanly.
    const legacyFail = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        condition: { path: 'prev.summary', op: 'exists' },
        requiredKeys: ['summary', 'keyPoints']
      },
      evalRoot: { prev: { summary: 'only summary' }, output: { summary: 'only summary' } },
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-legacy-missing'
    })
    expect(legacyFail.passed).toBe(false)
    expect(legacyFail.reason).toContain('keyPoints')

    // Reserved top-level evalRoot keys (e.g. `input`, `state`) MUST NOT fall back to `prev.<key>`.
    const reservedFail = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        condition: { path: 'prev.summary', op: 'exists' },
        requiredKeys: ['state']
      },
      evalRoot: { state: null, prev: { summary: 'ok', state: 'should-not-match' } },
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-reserved'
    })
    expect(reservedFail.passed).toBe(false)
    expect(reservedFail.reason).toContain('state')
    store.dispose()
  })

  it('completes agent_step and remote_agent_step with non-fatal warning when IM Bridge is unpaired while preserving card writes and ACL enforcement', async () => {
    const store = PelagoPipelinesStore.open(':memory:')
    const remote = inProcessPelagoPipelines(() => store)
    const cardUpserts: unknown[] = []
    const def = baseDef('risk-triage-branch', 'Risk Triage Branch', {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'triage-score',
          kind: 'agent_step',
          title: 'Score Daily Risk Signals',
          botTarget: 'bot-analyst',
          executionMode: 'direct_http',
          outputMode: 'json',
          outputKey: 'triage',
          promptTemplate: 'Score {{input.topic}}'
        },
        {
          id: 'risk-branch',
          kind: 'branch',
          title: 'High-Risk Escalation Branch',
          when: { path: 'prev.risk', op: '=', value: 'high' },
          thenSteps: [
            {
              id: 'chief-escalate',
              kind: 'agent_step',
              title: 'Chief Escalation Plan',
              botTarget: 'bot-chief',
              executionMode: 'direct_http',
              promptTemplate: 'Escalate {{steps.triage-score.summary}}',
              sinks: [
                {
                  kind: 'upsert_card',
                  cardId: 'sop-daily-risk-triage',
                  shared: true,
                  titleTemplate: 'Daily Risk Triage · HIGH RISK',
                  statusTemplate: 'alert',
                  markdownTemplate: '{{prev.summary}}'
                },
                {
                  kind: 'notify_im',
                  titleTemplate: 'High-Risk Triage Alert',
                  messageTemplate: '{{prev.summary}}',
                  severity: 'critical'
                }
              ]
            }
          ],
          elseSteps: []
        },
        {
          id: 'remote-notify-step',
          kind: 'remote_agent_step',
          title: 'Remote Partner Audit',
          peerId: 'a2apeer_partner',
          promptTemplate: 'Audit {{input.topic}}',
          sinks: [
            {
              kind: 'notify_im',
              titleTemplate: 'Remote Audit Done',
              messageTemplate: '{{prev.summary}}',
              severity: 'info'
            }
          ]
        }
      ]
    })
    await remote.upsertDefinition(def)

    const engine = new PelagoPipelineEngine({
      store: () => remote,
      executeAgentStep: async (_ctx, node) => ({
        executionMode: 'direct_http',
        botId: node.botTarget,
        modelUsed: 'openai@gpt-5-mini',
        sessionId: null,
        delegationId: null,
        output:
          node.id === 'triage-score'
            ? { risk: 'high', summary: 'Latency spiked 4x in eu-west.', drivers: ['db-pool'] }
            : { summary: 'Mitigation: scale pool, shed load, alert SRE.' },
        artifactIds: [],
        verification: null,
        costUsd: 0.003
      }),
      executeRemoteAgentStep: async () => ({
        remoteTaskId: 'rtask_1',
        output: { summary: 'Remote audit verified.' },
        artifactIds: [],
        verification: null,
        costUsd: 0.001
      }),
      evaluateGate: vi.fn(),
      applySinks: async (ctx, node, evalRoot, stepArtifactIds, stepVerification) =>
        applyPipelineStepSinks(
          {
            botCards: {
              upsert: async (input) => {
                cardUpserts.push(input)
                return { cardId: input.cardId, version: 1 } as never
              },
              patchPoint: vi.fn() as never
            },
            notifyIm: async () => {
              if (!ctx.run.actsForOwner) {
                throw new Error('Only owner-authorized pipeline runs can push IM notifications.')
              }
              throw new Error('No enabled and paired IM channels available for notify_im.')
            }
          },
          {
            sinks: node.sinks ?? [],
            evalRoot,
            pipelineName: ctx.definition.name,
            stepArtifactIds,
            stepVerification,
            dryRunSinks: ctx.run.dryRunSinks,
            actsForOwner: ctx.run.actsForOwner,
            initiatedByBotId: ctx.run.initiatedByBotId
          }
        ),
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    const started = await engine.startRun({
      pipelineId: def.pipelineId,
      input: { topic: 'API Latency' },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(started.runId)
    expect(settled?.status).toBe('completed')
    expect(cardUpserts).toHaveLength(1)

    const trajectory = await remote.listTrajectory(started.runId)
    const sinkEvents = trajectory.filter((ev) => ev.kind === 'sink_applied')
    expect(sinkEvents).toHaveLength(2)
    expect(sinkEvents[0]?.summary).toContain('Upserted card "sop-daily-risk-triage"')
    expect(sinkEvents[0]?.summary).toContain('Skipped notify_im sink')
    expect(sinkEvents[0]?.data).toMatchObject({
      sinkWarnings: [{ sinkKind: 'notify_im', skipped: true }]
    })
    expect(sinkEvents[1]?.nodeId).toBe('remote-notify-step')
    expect(sinkEvents[1]?.data).toMatchObject({
      sinkWarnings: [{ sinkKind: 'notify_im', skipped: true }]
    })

    // Non-owner provenance ACL errors on notify_im MUST still fail closed!
    const aclDef = baseDef('im-acl-check', 'IM ACL Check', {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'notify-only',
          kind: 'agent_step',
          title: 'Notify',
          botTarget: 'bot-chief',
          promptTemplate: 'Alert',
          sinks: [{ kind: 'notify_im', messageTemplate: '{{prev.summary}}', severity: 'info' }]
        }
      ]
    })
    await remote.upsertDefinition(aclDef)
    const unauth = await engine.startRun({
      pipelineId: aclDef.pipelineId,
      triggerKind: 'event',
      provenance: 'external',
      actsForOwner: false
    })
    const unauthSettled = await engine.waitForRun(unauth.runId)
    expect(unauthSettled?.status).toBe('failed')
    expect(unauthSettled?.errorMessage).toMatch(/owner-authorized/i)
    store.dispose()
  })
})
