// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import { PELAGO_PIPELINE_BLUEPRINTS } from './pelago-pipeline-blueprints'
import { PelagoPipelineBlueprintImportDialog } from './PelagoPipelineBlueprintImportDialog'

afterEach(cleanup)

describe('PelagoPipelineBlueprintImportDialog', () => {
  it('decodes Unicode-escaped shell gates, detects transitive subpipeline shell gates, and blocks import until opt-in', () => {
    const existingChildWithShell: PelagoPipelineDefinition = {
      pipelineId: 'pipe_child_shell',
      name: 'Child Shell',
      description: null,
      version: 1,
      enabled: true,
      rootNode: {
        id: 'child_root',
        kind: 'sequence',
        steps: [
          {
            id: 'child_gate',
            kind: 'gate_step',
            title: 'Transitive Check',
            gate: { kind: 'shell', command: 'echo hidden-child-cmd' },
            onFail: 'fail'
          }
        ]
      },
      defaultState: {},
      schedule: null,
      maxTotalCostUsd: 2,
      maxDurationMs: 300_000,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    }

    // Unicode-escaped `"echo hi"` inside JSON to verify decoded preview rendering.
    const rawBlueprint = `{
      "schemaVersion": 1,
      "kind": "pelago-pipeline-blueprint",
      "exportedAt": "2026-04-01T00:00:00.000Z",
      "pipeline": {
        "name": "Audited Blueprint",
        "rootNode": {
          "id": "root",
          "kind": "sequence",
          "steps": [
            {
              "id": "g1",
              "kind": "gate_step",
              "title": "Direct Shell",
              "gate": { "kind": "shell", "command": "\\u0065\\u0063\\u0068\\u006f hi" },
              "onFail": "fail"
            },
            {
              "id": "sub1",
              "kind": "subpipeline",
              "title": "Invoke Child",
              "pipelineId": "pipe_child_shell"
            },
            {
              "id": "rem1",
              "kind": "remote_agent_step",
              "title": "Partner",
              "peerId": "a2apeer_partner",
              "promptTemplate": "Audit"
            }
          ]
        }
      }
    }`

    render(
      <PelagoPipelineBlueprintImportDialog
        open
        target={{ kind: 'local' }}
        offline={false}
        existingPipelines={[existingChildWithShell]}
        onClose={() => {}}
        onImported={() => {}}
      />
    )

    const textarea = screen.getByPlaceholderText(/pelago-pipeline\.json/i)
    fireEvent.change(textarea, { target: { value: rawBlueprint } })

    expect(screen.getByText('echo hi')).toBeTruthy()
    expect(screen.getByText('echo hidden-child-cmd')).toBeTruthy()
    expect(screen.getByText(/Calls external A2A peer\(s\): a2apeer_partner/)).toBeTruthy()

    const submit = screen.getByRole('button', { name: /import pipeline/i }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)

    const optIn = screen.getByRole('switch')
    fireEvent.click(optIn)
    expect(submit.disabled).toBe(false)
  })

  it('ships a 7th built-in A2A-safe readonly blueprint using stateless direct_http and zero side-effect sinks', () => {
    const bp = PELAGO_PIPELINE_BLUEPRINTS.find((item) => item.id === 'a2a-readonly-brief')
    expect(bp).toBeDefined()
    const root = bp!.buildRootNode({ analyst: 'bot_chief' })
    expect(root.kind).toBe('sequence')
    if (root.kind !== 'sequence') {
      return
    }
    const agentStep = root.steps.find((s) => s.kind === 'agent_step')
    expect(agentStep?.kind).toBe('agent_step')
    if (agentStep?.kind === 'agent_step') {
      expect(agentStep.executionMode).toBe('direct_http')
      expect(agentStep.sinks ?? []).toHaveLength(0)
      expect(agentStep.extractConfig).toBeUndefined()
    }
    const gateStep = root.steps.find((s) => s.kind === 'gate_step')
    expect(gateStep?.kind === 'gate_step' && gateStep.gate.kind).toBe('json_path')
    if (gateStep?.kind === 'gate_step' && gateStep.gate.kind === 'json_path') {
      expect(gateStep.gate.requiredKeys).toEqual(['prev.summary', 'prev.keyPoints', 'prev.confidence'])
    }
    expect(extractPipelineInputVariables(root).map((v) => v.key)).toEqual(['topic', 'context'])
  })

  it('wires extract-audit-alert with real post-approval upsert_card + notify_im sinks and risk-triage-branch with branch escalation', () => {
    const auditBp = PELAGO_PIPELINE_BLUEPRINTS.find((item) => item.id === 'extract-audit-alert')
    expect(auditBp).toBeDefined()
    const auditRoot = auditBp!.buildRootNode({ analyst: 'bot_analyst' })
    const publishStep = auditRoot.steps.find((s) => s.id === 'publish-audit-alert')
    expect(publishStep?.kind).toBe('agent_step')
    if (publishStep?.kind === 'agent_step') {
      expect((publishStep.sinks ?? []).map((s) => s.kind)).toEqual(['upsert_card', 'notify_im'])
    }

    const triageBp = PELAGO_PIPELINE_BLUEPRINTS.find((item) => item.id === 'risk-triage-branch')
    expect(triageBp).toBeDefined()
    const triageRoot = triageBp!.buildRootNode({ analyst: 'bot_analyst', chief: 'bot_chief' })
    const branch = triageRoot.steps.find((s) => s.kind === 'branch')
    expect(branch?.kind).toBe('branch')
    if (branch?.kind === 'branch') {
      const escalate = branch.thenSteps[0]
      expect(escalate?.kind).toBe('agent_step')
      if (escalate?.kind === 'agent_step') {
        expect((escalate.sinks ?? []).map((s) => s.kind)).toEqual(['upsert_card', 'notify_im'])
      }
    }
  })

  it('displays an explicit write_file capability warning when importing blueprints with write_file sinks', () => {
    const rawWriteBlueprint = JSON.stringify({
      schemaVersion: 1,
      kind: 'pelago-pipeline-blueprint',
      exportedAt: '2026-04-01T00:00:00.000Z',
      pipeline: {
        name: 'Export Report',
        rootNode: {
          id: 'root',
          kind: 'sequence',
          steps: [
            {
              id: 's1',
              kind: 'agent_step',
              title: 'Write',
              botTarget: '$chief',
              promptTemplate: 'Summarize',
              sinks: [
                {
                  kind: 'write_file',
                  pathTemplate: 'reports/brief.md',
                  contentTemplate: '{{prev.summary}}'
                }
              ]
            }
          ]
        }
      }
    })
    render(
      <PelagoPipelineBlueprintImportDialog
        open
        target={{ kind: 'local' }}
        offline={false}
        existingPipelines={[]}
        onClose={() => {}}
        onImported={() => {}}
      />
    )
    fireEvent.change(screen.getByPlaceholderText(/pelago-pipeline\.json/i), {
      target: { value: rawWriteBlueprint }
    })
    expect(screen.getByText(/write_file sink/i)).toBeTruthy()
  })
})
