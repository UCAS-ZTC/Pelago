// @vitest-environment happy-dom
// UI regression tests for Pelago v0.1.20: P1-30 Eval UI, P1-31 Composer & Blueprint Import Rebind, P2-50 Schedule UI.
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  blueprintToUpsertPayload,
  exportPelagoPipelineBlueprint,
  parsePelagoPipelineBlueprintJson
} from '../../../../shared/ztc-bots/pelago-pipeline-blueprint-export'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineGateStepNode,
  PelagoPipelineLoopNode,
  PelagoPipelineRun,
  PelagoPipelineSubpipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineAgentStepFields } from './PelagoPipelineAgentStepFields'
import { PelagoPipelineEvalDialog } from './PelagoPipelineEvalDialog'
import { PelagoPipelineGateFields } from './PelagoPipelineGateFields'
import { parseGateOperand } from './PelagoPipelineJsonPathGateFields'
import { evaluateJsonCondition } from '../../../../shared/ztc-events/ztc-json-path-evaluator'
import { PelagoPipelineLoopCard } from './PelagoPipelineLoopCard'
import { PelagoPipelineSinksEditor } from './PelagoPipelineSinksEditor'
import { PelagoPipelineSubpipelineFields } from './PelagoPipelineSubpipelineFields'
import {
  buildComposerUpsertPayload,
  resolveInitialComposerWorktreeId
} from './pelago-pipeline-composer-payload'
import { SHARED_EXPORTS_WORKTREE_VALUE } from './use-pelago-pipeline-actions'

const evalMocks = vi.hoisted(() => ({
  listEvals: vi.fn(),
  startEval: vi.fn(),
  applyEval: vi.fn()
}))

vi.mock('./pelago-pipelines-client', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    listPelagoPipelineEvals: (...args: unknown[]) => evalMocks.listEvals(...args),
    startPelagoPipelineEval: (...args: unknown[]) => evalMocks.startEval(...args),
    applyPelagoPipelineEval: (...args: unknown[]) => evalMocks.applyEval(...args)
  }
})

afterEach(() => {
  cleanup()
  evalMocks.listEvals.mockReset()
  evalMocks.startEval.mockReset()
  evalMocks.applyEval.mockReset()
})

function makePipe(steps: PelagoPipelineDefinition['rootNode']['steps']): PelagoPipelineDefinition {
  return {
    pipelineId: 'pipe-1',
    name: 'Test Pipe',
    description: null,
    version: 1,
    enabled: true,
    rootNode: { id: 'root', kind: 'sequence', steps },
    defaultState: {},
    schedule: { enabled: true, cron: '@daily', worktreeId: null, skipIfRunning: false, input: { topic: 'Daily' } },
    maxTotalCostUsd: 2,
    maxDurationMs: 60_000,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

describe('Pelago v0.1.20 SOP Pipeline UI Fixes', () => {
  it('[P1-30] filters Eval baseline runs to completed, shows preflight notice, and allows switching to historical passing report', async () => {
    const failedLatest: PelagoPipelineEvalReport = {
      evalId: 'eval-failed-new',
      pipelineId: 'pipe-1',
      pipelineName: 'Pipe 1',
      status: 'failed',
      overrides: [{ targetKind: 'all', tier: 'economy' }],
      cases: [],
      aggregate: {
        totalCases: 1,
        completedCases: 0,
        baselineGatePassRate: 1,
        candidateGatePassRate: 0,
        avgIterationsDelta: 0,
        avgLatencyDeltaMs: 0,
        totalBaselineCostUsd: 0.1,
        totalCandidateCostUsd: 0,
        totalCostSavingsPct: null,
        avgGroundingDelta: null,
        avgTrajectoryMatchRate: 0,
        avgOutputSimilarityScore: null
      },
      createdAt: 200,
      updatedAt: 210,
      settledAt: 210
    }
    const passedOlder: PelagoPipelineEvalReport = {
      ...failedLatest,
      evalId: 'eval-pass-old',
      status: 'completed',
      aggregate: {
        ...failedLatest.aggregate,
        completedCases: 1,
        candidateGatePassRate: 1,
        totalCandidateCostUsd: 0.02,
        totalCostSavingsPct: 80,
        avgTrajectoryMatchRate: 1,
        avgOutputSimilarityScore: 0.94
      }
    }
    evalMocks.listEvals.mockResolvedValue({ reports: [failedLatest, passedOlder] })

    const pipe = makePipe([
      {
        id: 's1',
        kind: 'agent_step',
        title: 'Tool Step',
        botTarget: '$chief',
        executionMode: 'delegation',
        promptTemplate: 'Run tools'
      },
      {
        id: 'g1',
        kind: 'gate_step',
        title: 'Approve',
        gate: { kind: 'human_approval', title: 'Sign off' },
        onFail: 'pause'
      }
    ])
    const runs: PelagoPipelineRun[] = [
      { runId: 'run-ok', pipelineId: 'pipe-1', status: 'completed', totalCostUsd: 0.1 } as PelagoPipelineRun,
      { runId: 'run-failed', pipelineId: 'pipe-1', status: 'failed', totalCostUsd: 0.05 } as PelagoPipelineRun
    ]

    render(
      <PelagoPipelineEvalDialog
        open
        pipeline={pipe}
        pipelineId="pipe-1"
        pipelineName="Test Pipe"
        candidateRuns={runs}
        initialRunId="run-ok"
        hostId="local"
        target={{ kind: 'local' }}
        offline={false}
        onClose={() => {}}
      />
    )

    // Preflight banner warns about delegation and human_approval steps; failed run is excluded.
    expect(screen.getByText(/Sandbox replay compatibility notice/i)).toBeTruthy()
    expect(screen.getByText('run-ok')).toBeTruthy()
    expect(screen.queryByText('run-failed')).toBeNull()

    // Wait for reports; newest failed report is shown initially, so Apply button is absent until selecting older passing report.
    await waitFor(() => expect(screen.getByText(/eval-failed-new/)).toBeTruthy())
    expect(screen.queryByRole('button', { name: /Apply Model to Workflow/i })).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: /eval-pass-ol/i }))
    expect(screen.getByRole('button', { name: /Apply Model to Workflow/i })).toBeTruthy()
    expect(screen.getByText(/Lexical · Numeric · Polarity/i)).toBeTruthy()
  })

  it('[P1-31] edits compound json_path clauses, shell cwd/timeout, human_approval timeout, retryable, loop escalateBotTarget, subpipeline inputTemplate, and notify_im channels', () => {
    // 1. Compound json_path renders ALL clauses & adds/removes clauses.
    let gateNode: PelagoPipelineGateStepNode = {
      id: 'g1',
      kind: 'gate_step',
      title: 'Compound Gate',
      gate: {
        kind: 'json_path',
        condition: {
          all: [
            { path: 'output.score', op: '>=', value: 90 },
            { path: 'output.risk', op: '=', value: 'low' }
          ]
        }
      },
      onFail: 'fail'
    }
    const GateHarness = () => {
      const [n, setN] = useState(gateNode)
      return (
        <PelagoPipelineGateFields
          node={n}
          insideLoop={false}
          onChange={(next) => {
            gateNode = next
            setN(next)
          }}
        />
      )
    }
    const { unmount } = render(<GateHarness />)
    expect(screen.getByDisplayValue('output.score')).toBeTruthy()
    expect(screen.getByDisplayValue('output.risk')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /ANY \(OR\)/i }))
    expect(gateNode.gate.kind === 'json_path' && 'any' in gateNode.gate.condition).toBe(true)
    const remaining = screen.getByDisplayValue('output.risk')
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove condition' })[0]!)
    expect(screen.getByDisplayValue('output.risk')).toBe(remaining)
    unmount()

    // 2. Shell gate cwd + timeoutMs & human_approval timeoutMs.
    let shellNode: PelagoPipelineGateStepNode = {
      id: 'g2',
      kind: 'gate_step',
      title: 'Shell',
      gate: { kind: 'shell', command: 'echo ok' },
      onFail: 'fail'
    }
    const r2 = render(
      <PelagoPipelineGateFields node={shellNode} insideLoop={false} onChange={(n) => { shellNode = n }} />
    )
    fireEvent.change(screen.getByPlaceholderText('packages/app'), { target: { value: 'apps/web' } })
    expect(shellNode.gate.kind === 'shell' && shellNode.gate.cwd).toBe('apps/web')
    r2.unmount()

    let approvalNode: PelagoPipelineGateStepNode = {
      id: 'g3',
      kind: 'gate_step',
      title: 'Approve',
      gate: { kind: 'human_approval', title: 'Sign off' },
      onFail: 'pause'
    }
    const r3 = render(
      <PelagoPipelineGateFields node={approvalNode} insideLoop={false} onChange={(n) => { approvalNode = n }} />
    )
    fireEvent.change(screen.getByPlaceholderText('3600000 (1h)'), { target: { value: '60000' } })
    expect(approvalNode.gate.kind === 'human_approval' && approvalNode.gate.timeoutMs).toBe(60000)
    r3.unmount()

    // 3. Agent step retryable switch.
    let agentNode: PelagoPipelineAgentStepNode = {
      id: 'a1',
      kind: 'agent_step',
      title: 'Step',
      botTarget: '$chief',
      promptTemplate: 'Hi'
    }
    const r4 = render(
      <PelagoPipelineAgentStepFields node={agentNode} bots={[]} onChange={(n) => { agentNode = n }} />
    )
    fireEvent.click(screen.getByRole('button', { name: 'More settings' }))
    fireEvent.click(screen.getByRole('switch', { name: /Try once more/i }))
    expect(agentNode.retryable).toBe(true)
    r4.unmount()

    // 4. Loop escalateBotTarget selector visible when onExhausted === 'escalate'.
    const loopNode: PelagoPipelineLoopNode = {
      id: 'l1',
      kind: 'loop',
      title: 'Loop',
      maxIterations: 2,
      onExhausted: 'escalate',
      body: [agentNode]
    }
    const r5 = render(
      <PelagoPipelineLoopCard
        node={loopNode}
        index={0}
        bots={[]}
        headerControls={null}
        onChange={() => {}}
        renderChild={() => null}
      />
    )
    expect(screen.getByRole('combobox', { name: /Escalate To/i })).toBeTruthy()
    r5.unmount()

    // 5. Subpipeline inputTemplate editor.
    let subNode: PelagoPipelineSubpipelineNode = {
      id: 'sub1',
      kind: 'subpipeline',
      title: 'Child',
      pipelineId: 'pipe-child'
    }
    const SubHarness = () => {
      const [n, setN] = useState(subNode)
      return (
        <PelagoPipelineSubpipelineFields
          node={n}
          onChange={(next) => {
            subNode = next
            setN(next)
          }}
        />
      )
    }
    const r6 = render(<SubHarness />)
    fireEvent.click(screen.getByRole('button', { name: /Add Input/i }))
    fireEvent.change(screen.getByLabelText(/Child input key/i), { target: { value: 'topic' } })
    fireEvent.change(screen.getByLabelText(/Child input template/i), { target: { value: '{{prev.summary}}' } })
    expect(subNode.inputTemplate).toEqual({ topic: '{{prev.summary}}' })
    r6.unmount()

    // 6. notify_im titleTemplate + channels toggle.
    let sinks = [{ kind: 'notify_im' as const, messageTemplate: '{{prev.summary}}' }]
    const SinkHarness = () => {
      const [s, setS] = useState(sinks)
      return (
        <PelagoPipelineSinksEditor
          sinks={s}
          bots={[]}
          departments={[]}
          onChange={(next) => {
            sinks = next as typeof sinks
            setS(sinks)
          }}
        />
      )
    }
    const r7 = render(<SinkHarness />)
    fireEvent.change(screen.getByLabelText(/IM title template/i), { target: { value: 'Ops Alert' } })
    fireEvent.click(screen.getByRole('button', { name: 'Feishu' }))
    expect(sinks[0]).toMatchObject({ titleTemplate: 'Ops Alert', channels: ['feishu'] })
    r7.unmount()
  })

  it('[P1-31 & P2-50] detects & rebinds stripped append_memory sinks on blueprint import and preserves unbound scheduled worktree + schedule.input', () => {
    const deptPipe = makePipe([
      {
        id: 'mem-step',
        kind: 'agent_step',
        title: 'Save Dept Memory',
        botTarget: '$chief',
        promptTemplate: 'Summarize',
        sinks: [
          {
            kind: 'append_memory',
            scope: 'department',
            departmentId: 'dept_origin_99',
            factTemplate: '{{prev.summary}}'
          }
        ]
      }
    ])
    const exported = exportPelagoPipelineBlueprint(deptPipe)
    const parsed = parsePelagoPipelineBlueprintJson(exported.json)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) { return }
    expect(parsed.unboundMemorySinks).toHaveLength(1)
    expect(parsed.unboundMemorySinks[0]?.key).toBe('mem-step:0')

    // Default fallback converts unbound department sink to shared so runs never crash.
    const fallbackPayload = blueprintToUpsertPayload(parsed.file)
    const fallbackStep = fallbackPayload.rootNode.steps[0]
    expect(
      fallbackStep?.kind === 'agent_step' &&
        fallbackStep.sinks?.[0]?.kind === 'append_memory' &&
        fallbackStep.sinks[0].scope
    ).toBe('shared')

    // Explicit rebinding attaches new local departmentId.
    const reboundPayload = blueprintToUpsertPayload(parsed.file, {
      memorySinkBindings: { 'mem-step:0': { scope: 'department', departmentId: 'dept_local_1' } }
    })
    const reboundStep = reboundPayload.rootNode.steps[0]
    expect(
      reboundStep?.kind === 'agent_step' &&
        reboundStep.sinks?.[0]?.kind === 'append_memory' &&
        reboundStep.sinks[0].departmentId
    ).toBe('dept_local_1')

    // P2-50 UI: editing unbound scheduled pipeline must NOT overwrite worktreeId with defaultWorktreeId!
    expect(resolveInitialComposerWorktreeId(deptPipe, 'wt-default-1')).toBe(
      SHARED_EXPORTS_WORKTREE_VALUE
    )
    expect(resolveInitialComposerWorktreeId(null, 'wt-default-1')).toBe('wt-default-1')

    const built = buildComposerUpsertPayload({
      editing: deptPipe,
      name: 'Test Pipe',
      description: '',
      maxTotalCostUsd: '2',
      maxConcurrentRuns: '2',
      runWorktreeId: SHARED_EXPORTS_WORKTREE_VALUE,
      scheduleEnabled: true,
      scheduleCron: '@daily',
      scheduleTimezone: 'UTC',
      scheduleCatchUpMinutes: 60,
      scheduleSkipIfRunning: false,
      scheduleInputEntries: [{ id: '1', key: 'topic', value: 'Morning Brief' }],
      defaultStateEntries: [],
      rootNode: deptPipe.rootNode,
      messages: { nameRequired: 'Name required', invalidCostCap: 'Invalid cost', stepNeedsWords: (title) => `${title}?` }
    })
    expect(built.ok).toBe(true)
    if (built.ok) {
      expect(built.payload.schedule?.worktreeId).toBeNull()
      expect(built.payload.schedule?.skipIfRunning).toBe(false)
      expect(built.payload.schedule?.input).toEqual({ topic: 'Morning Brief' })
    }
  })

  it('[P1-3] keeps timeoutMs draft editable while typing and backspacing and clamps only on blur', () => {
    let shellNode: PelagoPipelineGateStepNode = {
      id: 'g-shell-draft',
      kind: 'gate_step',
      title: 'Shell Timeout',
      gate: { kind: 'shell', command: 'echo ok' },
      onFail: 'fail'
    }
    const ShellHarness = () => {
      const [n, setN] = useState(shellNode)
      return (
        <PelagoPipelineGateFields
          node={n}
          insideLoop={false}
          onChange={(next) => {
            shellNode = next
            setN(next)
          }}
        />
      )
    }
    const rShell = render(<ShellHarness />)
    const shellInput = screen.getByPlaceholderText('30000') as HTMLInputElement

    // Typing "3" -> "30" -> "300" -> "30000" must not clamp early to 500.
    fireEvent.change(shellInput, { target: { value: '3' } })
    expect(shellInput.value).toBe('3')
    expect(shellNode.gate.kind === 'shell' && shellNode.gate.timeoutMs).toBeUndefined()

    fireEvent.change(shellInput, { target: { value: '300' } })
    expect(shellInput.value).toBe('300')
    expect(shellNode.gate.kind === 'shell' && shellNode.gate.timeoutMs).toBeUndefined()

    fireEvent.change(shellInput, { target: { value: '30000' } })
    expect(shellInput.value).toBe('30000')
    expect(shellNode.gate.kind === 'shell' && shellNode.gate.timeoutMs).toBe(30000)

    // Backspacing below min stays editable; blurring clamps to min (500).
    fireEvent.change(shellInput, { target: { value: '300' } })
    expect(shellInput.value).toBe('300')
    fireEvent.blur(shellInput)
    expect(shellNode.gate.kind === 'shell' && shellNode.gate.timeoutMs).toBe(500)
    expect(shellInput.value).toBe('500')

    // Clearing via Backspace clears timeoutMs without snapping back.
    fireEvent.change(shellInput, { target: { value: '' } })
    expect(shellInput.value).toBe('')
    expect(shellNode.gate.kind === 'shell' && shellNode.gate.timeoutMs).toBeUndefined()
    fireEvent.blur(shellInput)
    expect(shellInput.value).toBe('')
    rShell.unmount()

    let approvalNode: PelagoPipelineGateStepNode = {
      id: 'g-approval-draft',
      kind: 'gate_step',
      title: 'Approval Timeout',
      gate: { kind: 'human_approval', title: 'Sign off' },
      onFail: 'pause'
    }
    const ApprovalHarness = () => {
      const [n, setN] = useState(approvalNode)
      return (
        <PelagoPipelineGateFields
          node={n}
          insideLoop={false}
          onChange={(next) => {
            approvalNode = next
            setN(next)
          }}
        />
      )
    }
    const rApproval = render(<ApprovalHarness />)
    const approvalInput = screen.getByPlaceholderText('3600000 (1h)') as HTMLInputElement
    fireEvent.change(approvalInput, { target: { value: '6' } })
    expect(approvalInput.value).toBe('6')
    fireEvent.change(approvalInput, { target: { value: '60000' } })
    expect(approvalInput.value).toBe('60000')
    expect(approvalNode.gate.kind === 'human_approval' && approvalNode.gate.timeoutMs).toBe(60000)
    fireEvent.change(approvalInput, { target: { value: '100' } })
    expect(approvalInput.value).toBe('100')
    fireEvent.blur(approvalInput)
    expect(approvalNode.gate.kind === 'human_approval' && approvalNode.gate.timeoutMs).toBe(5000)
    rApproval.unmount()
  })

  it('keeps gate operands compatible with the evaluator after an operator switch', () => {
    for (const [op, raw, actual] of [
      ['in', 'ok, verified', 'verified'], ['not_in', '1, 2', 3],
      ['startsWith', '001', '00123'], ['matches', '123', '1234'], ['contains', 'false', 'falsehood']
    ] as const) {
      expect(evaluateJsonCondition({ path: 'x', op, value: parseGateOperand(op, raw) }, { x: actual })).toBe(true)
    }
  })

  it('[P1-4] allows freely typing trailing comma in `in` and decimal point in `>=` json_path conditions', () => {
    let gateNode: PelagoPipelineGateStepNode = {
      id: 'g-json-draft',
      kind: 'gate_step',
      title: 'Compound Draft',
      gate: {
        kind: 'json_path',
        condition: {
          all: [
            { path: 'output.status', op: 'in', value: [] },
            { path: 'output.confidence', op: '>=', value: 0 }
          ]
        }
      },
      onFail: 'fail'
    }
    const GateHarness = () => {
      const [n, setN] = useState(gateNode)
      return (
        <PelagoPipelineGateFields
          node={n}
          insideLoop={false}
          onChange={(next) => {
            gateNode = next
            setN(next)
          }}
        />
      )
    }
    render(<GateHarness />)

    const listInput = screen.getByLabelText('Condition value 1') as HTMLInputElement
    fireEvent.change(listInput, { target: { value: 'ok,' } })
    expect(listInput.value).toBe('ok,')
    fireEvent.change(listInput, { target: { value: 'ok, verified' } })
    expect(listInput.value).toBe('ok, verified')
    expect(
      gateNode.gate.kind === 'json_path' &&
        'all' in gateNode.gate.condition &&
        'path' in gateNode.gate.condition.all[0]! &&
        gateNode.gate.condition.all[0].value
    ).toEqual(['ok', 'verified'])
    fireEvent.blur(listInput)
    expect(listInput.value).toBe('ok, verified')

    const numInput = screen.getByLabelText('Condition value 2') as HTMLInputElement
    fireEvent.change(numInput, { target: { value: '0.' } })
    expect(numInput.value).toBe('0.')
    fireEvent.change(numInput, { target: { value: '0.85' } })
    expect(numInput.value).toBe('0.85')
    expect(
      gateNode.gate.kind === 'json_path' &&
        'all' in gateNode.gate.condition &&
        'path' in gateNode.gate.condition.all[1]! &&
        gateNode.gate.condition.all[1].value
    ).toBe(0.85)
    fireEvent.blur(numInput)
    expect(numInput.value).toBe('0.85')
  })
})
