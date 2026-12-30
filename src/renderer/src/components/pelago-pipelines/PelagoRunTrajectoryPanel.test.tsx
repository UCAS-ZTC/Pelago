// @vitest-environment happy-dom
// Regression tests for P0 D-01 (duplicate React key toolbar leak), P1 D-04 (pending gate popover label), and P2 D-14 (localized usage summary).
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

type MockRunDetail = {
  run: PelagoPipelineRun
  steps: PelagoPipelineStepExecution[]
  artifacts: []
}

const mocks = vi.hoisted(() => ({
  detailByRunId: new Map<string, MockRunDetail | null>(),
  loadingByRunId: new Map<string, boolean>(),
  pauseRun: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  cancelRun: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  decideGate: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
    run: { status: 'working' }
  })),
  resumeRun: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
    run: { status: 'working' }
  })),
  startRun: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
    run: { runId: 'run-new' }
  }))
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

vi.mock('./pelago-pipelines-client', () => ({
  usePelagoPipelineRunDetail: ({ runId }: { runId: string | null }) => ({
    detail: runId ? (mocks.detailByRunId.get(runId) ?? null) : null,
    loading: runId ? (mocks.loadingByRunId.get(runId) ?? false) : false,
    refresh: vi.fn(async () => {})
  }),
  pausePelagoPipelineRun: (...args: unknown[]) => mocks.pauseRun(...args),
  cancelPelagoPipelineRun: (...args: unknown[]) => mocks.cancelRun(...args),
  decidePelagoPipelineGate: (...args: unknown[]) => mocks.decideGate(...args),
  resumePelagoPipelineRun: (...args: unknown[]) => mocks.resumeRun(...args),
  startPelagoPipelineRun: (...args: unknown[]) => mocks.startRun(...args),
  getPelagoPipelineRunDiff: vi.fn(async () => ({
    kind: 'git_worktree',
    runId: 'run-code-1',
    worktreeId: 'wt-1',
    repoId: 'repo-1',
    branch: 'refs/heads/feat/clean-branch',
    missing: false,
    changedFileCount: 1,
    addedLines: 2,
    removedLines: 0,
    files: [{ path: 'src/a.ts', status: 'modified', addedLines: 2, removedLines: 0 }],
    diffPreview: '+ok'
  }))
}))

import { PelagoRunStepTimeline } from './PelagoRunStepTimeline'
import { PelagoRunTrajectoryActions } from './PelagoRunTrajectoryActions'
import { PelagoRunTrajectoryPanel } from './PelagoRunTrajectoryPanel'
import { PelagoRunWorkspaceChangesCard } from './PelagoRunWorkspaceChangesCard'
import { formatPipelineRunReportJson, formatPipelineRunReportMarkdown } from './pelago-pipeline-run-export'

function makeRun(
  runId: string,
  status: PelagoPipelineRun['status'],
  overrides: Partial<PelagoPipelineRun> = {}
): PelagoPipelineRun {
  return {
    runId,
    pipelineId: 'pipe-1',
    pipelineName: `Pipeline ${runId}`,
    status,
    input: {},
    state: {},
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
    totalCostUsd: 0.01,
    startedAt: 1000,
    updatedAt: 2000,
    settledAt: status === 'completed' || status === 'failed' ? 3000 : null,
    errorMessage: null,
    pausedReason: null,
    dryRunSinks: false,
    ...overrides
  } as PelagoPipelineRun
}

function makeStep(overrides: Partial<PelagoPipelineStepExecution> = {}): PelagoPipelineStepExecution {
  return {
    stepExecId: 'sexec-1',
    runId: 'run-1',
    nodeId: 'step-1',
    nodeTitle: 'Draft Report',
    nodeKind: 'agent_step',
    iteration: 1,
    status: 'completed',
    costUsd: 0.0042,
    startedAt: 1000,
    finishedAt: 2500,
    artifactIds: [],
    usage: { inputTokens: 1200, outputTokens: 340, cachedTokens: 600 },
    ...overrides
  } as PelagoPipelineStepExecution
}

afterEach(() => {
  cleanup()
  mocks.detailByRunId.clear()
  mocks.loadingByRunId.clear()
  vi.clearAllMocks()
})

describe('PelagoRunTrajectoryPanel & Actions (D-01, D-04, D-14)', () => {
  it('shows an orphaned waiting gate on an old canceled run as closed without altering the audit data', () => {
    const run = makeRun('run-1', 'canceled', { createdAt: 1000, errorMessage: 'Canceled by owner.' })
    const step = makeStep({
      nodeKind: 'gate_step',
      status: 'input-required',
      gateResult: {
        gateKind: 'human_approval',
        passed: false,
        reason: 'Awaiting human approval: Review',
        evaluatedAt: 2000
      },
      output: { passed: false, reason: 'Awaiting human approval: Review' }
    })
    mocks.detailByRunId.set(run.runId, { run, steps: [step], artifacts: [] })
    render(
      <PelagoRunTrajectoryPanel
        runs={[run]} selectedRunId={run.runId} bots={[]} hostId="local"
        target={{ kind: 'local' }} offline={false} onSelectRun={vi.fn()}
        onOpenEval={vi.fn()} onInspectEvidence={vi.fn()} onMutated={vi.fn()}
      />
    )
    expect(screen.queryByText(/Awaiting human approval/i)).toBeNull()
    const markdown = formatPipelineRunReportMarkdown(run, [step], [])
    expect(markdown).not.toMatch(/input-required|PENDING|Awaiting human approval/)
    expect(JSON.parse(formatPipelineRunReportJson(run, [step])).steps[0].status).toBe('input-required')
  })

  it('distinguishes retries of the same iteration and selects a newly started attempt', () => {
    const first = makeStep({ status: 'failed', output: { summary: 'Initial result' } })
    const second = makeStep({ stepExecId: 's2', status: 'failed' })
    const third = makeStep({ stepExecId: 's3', output: { summary: 'Latest result' } })
    const props = { bots: [], onInspectEvidence: vi.fn() }
    const { rerender } = render(<PelagoRunStepTimeline steps={[first, second]} {...props} />)
    const attempts = screen.getAllByRole('button', { name: /Iter 1/ })
    fireEvent.click(attempts[0]!)
    expect(screen.getByText('Initial result')).toBeTruthy()
    rerender(<PelagoRunStepTimeline steps={[first, second, third]} {...props} />)
    expect(screen.getByText('Latest result')).toBeTruthy()
    expect(attempts[0]!.textContent).not.toBe(attempts[1]!.textContent)
  })

  it('prefers a saved decision to an outdated waiting code and output', () => {
    const step = makeStep({
      nodeKind: 'gate_step',
      gateResult: {
        gateKind: 'human_approval', decision: 'approved', passed: true, reason: 'Approved',
        reasonCode: 'awaiting_approval', reasonParams: { title: 'Review' }, evaluatedAt: 2500
      },
      output: { passed: false, reason: 'Awaiting human approval: Review' }
    })
    render(<PelagoRunStepTimeline steps={[step]} bots={[]} onInspectEvidence={vi.fn()} />)
    expect(screen.queryByText(/Awaiting human approval/i)).toBeNull()
    expect(screen.getByText('Approved')).toBeTruthy()
    const md = formatPipelineRunReportMarkdown(makeRun('run-1', 'completed', {createdAt: 1000}), [step], [])
    expect(md).toContain('"passed": true')
  })

  it('does not report a canceled approval as a failed or outstanding check', () => {
    const step = makeStep({
      nodeKind: 'gate_step', status: 'canceled', errorMessage: 'Canceled by owner',
      gateResult: {
        gateKind: 'human_approval', passed: false, reason: 'Awaiting human approval: Review', evaluatedAt: 2000
      },
      output: { passed: false, reason: 'Awaiting human approval: Review' }
    })
    const md = formatPipelineRunReportMarkdown(makeRun('run-1', 'canceled', {createdAt: 1000}), [step], [])
    expect(md).not.toMatch(/FAIL|Awaiting human approval/)
    expect(md).toContain('Canceled by owner')
  })

  it('[P0 D-01] uses distinct React keys for Actions and Timeline and renders only one toolbar targeting the active run on switch', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const activeRun = makeRun('run-active', 'working')
    const gateRun = makeRun('run-gate', 'input-required', {
      cursor: {
        completedNodeIds: ['s1'],
        loopIterations: {},
        totalStepExecutions: 1,
        pendingGateStepExecId: 'gate-exec-1'
      }
    })
    const completedRun = makeRun('run-done', 'completed')
    const runs = [activeRun, gateRun, completedRun]

    mocks.detailByRunId.set('run-active', { run: activeRun, steps: [], artifacts: [] })
    mocks.detailByRunId.set('run-gate', { run: gateRun, steps: [makeStep({ runId: 'run-gate' })], artifacts: [] })
    mocks.detailByRunId.set('run-done', { run: completedRun, steps: [makeStep({ runId: 'run-done' })], artifacts: [] })

    const commonProps = {
      runs,
      bots: [],
      hostId: 'local' as const,
      target: { kind: 'local' as const },
      offline: false,
      onSelectRun: vi.fn(),
      onOpenEval: vi.fn(),
      onInspectEvidence: vi.fn(),
      onMutated: vi.fn()
    }

    const { rerender } = render(
      <PelagoRunTrajectoryPanel {...commonProps} selectedRunId="run-active" />
    )
    expect(screen.getAllByRole('button', { name: 'Pause' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Agree and go on' })).toBeNull()

    // Switch to pending-gate run -> previous active toolbar MUST unmount cleanly.
    rerender(<PelagoRunTrajectoryPanel {...commonProps} selectedRunId="run-gate" />)
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Agree and go on' })).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Agree and go on' }))
    await waitFor(() => expect(mocks.decideGate).toHaveBeenCalledTimes(1))
    expect(mocks.decideGate).toHaveBeenCalledWith('run-gate', 'approved', undefined, {
      kind: 'local'
    })

    // Switch to completed run -> only terminal toolbar renders.
    rerender(<PelagoRunTrajectoryPanel {...commonProps} selectedRunId="run-done" />)
    expect(screen.queryByRole('button', { name: 'Agree and go on' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Re-run' })).toHaveLength(1)

    // No React duplicate-key warnings emitted.
    const dupKeyWarnings = errorSpy.mock.calls.filter((args) =>
      args.some((arg) => typeof arg === 'string' && arg.includes('same key'))
    )
    expect(dupKeyWarnings).toHaveLength(0)
    errorSpy.mockRestore()
  })

  it('[P1 D-04] labels the pending approval gate popover trigger for an answer with a note, not for another try', () => {
    const pendingGateRun = makeRun('run-approval', 'input-required', {
      cursor: {
        completedNodeIds: ['s1'],
        loopIterations: {},
        totalStepExecutions: 1,
        pendingGateStepExecId: 'g-1'
      }
    })
    const escalatedRun = makeRun('run-loop', 'input-required', {
      pausedReason: 'gate_escalated',
      cursor: {
        completedNodeIds: ['s1'],
        loopIterations: {},
        totalStepExecutions: 1,
        escalatedLoopNodeId: 'loop-1'
      }
    })

    const { rerender } = render(
      <PelagoRunTrajectoryActions
        run={pendingGateRun}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={async (fn) => {
          await fn()
        }}
        onSelectRun={vi.fn()}
        onOpenEval={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Answer with a note' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Say what to improve, try again' })).toBeNull()

    rerender(
      <PelagoRunTrajectoryActions
        run={escalatedRun}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={async (fn) => {
          await fn()
        }}
        onSelectRun={vi.fn()}
        onOpenEval={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Say what to improve, try again' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Answer with a note' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Use this version' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stop this run' })).toBeTruthy()
  })

  it('offers no new run of a trial, whose plan is not saved yet', () => {
    const cursor = { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1 }
    render(
      <PelagoRunTrajectoryActions
        run={makeRun('run-trial', 'completed', { cursor: Object.assign(cursor, { trialOfRevision: 1 }) })}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={vi.fn()}
        onSelectRun={vi.fn()}
        onOpenEval={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: 'Re-run' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try other models' })).toBeNull()
  })

  it('[P2 D-14] renders token usage summaries via translation keys for both cached and non-cached steps', () => {
    render(
      <PelagoRunStepTimeline
        steps={[
          makeStep({
            stepExecId: 's-1',
            nodeId: 'n-1',
            usage: { inputTokens: 800, outputTokens: 200, cachedTokens: 300 }
          }),
          makeStep({
            stepExecId: 's-2',
            nodeId: 'n-2',
            nodeTitle: 'Verify',
            usage: { inputTokens: 100, outputTokens: 50 }
          })
        ]}
        bots={[]}
        onInspectEvidence={vi.fn()}
      />
    )
    expect(screen.getByText('Read 800 / wrote 200 tokens · 300 reused')).toBeTruthy()
    expect(screen.getByText('Read 100 / wrote 50 tokens')).toBeTruthy()
  })

  it('uses plain-language Code changes card heading without refs/heads/ prefix and hides shell exit code until details are expanded', async () => {
    const codeRun = makeRun('run-code-1', 'completed', {
      cursor: {
        completedNodeIds: ['s1'],
        loopIterations: {},
        totalStepExecutions: 1,
        isolatedWorktreeId: 'wt-1'
      }
    })
    render(
      <PelagoRunWorkspaceChangesCard
        run={codeRun}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={vi.fn(async () => undefined)}
      />
    )
    expect(await screen.findByText('Code changes')).toBeTruthy()
    expect(screen.queryByText('Isolated Git Branch')).toBeNull()
    expect(screen.getByText('feat/clean-branch')).toBeTruthy()
    expect(screen.queryByText(/refs\/heads\//)).toBeNull()
    cleanup()

    const shellStep = makeStep({
      stepExecId: 's-shell',
      nodeId: 'g-shell',
      nodeKind: 'gate_step',
      nodeTitle: 'Run tests',
      renderedPrompt: 'pnpm test',
      gateResult: {
        gateKind: 'shell',
        passed: true,
        reason: 'Shell gate exited 0',
        reasonCode: 'shell_passed',
        reasonParams: { code: 0 },
        exitCode: 0,
        evaluatedAt: 2000
      }
    })
    render(<PelagoRunStepTimeline steps={[shellStep]} bots={[]} onInspectEvidence={vi.fn()} />)
    expect(screen.getByText('Check command passed.')).toBeTruthy()
    expect(screen.queryByText(/Exit code: 0/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Check details/i }))
    expect(screen.getByText('Exit code: 0')).toBeTruthy()
  })
})
