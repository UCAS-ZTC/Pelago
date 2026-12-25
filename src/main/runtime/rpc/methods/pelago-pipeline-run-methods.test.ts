// Adversarial security tests for R1-01: host-aware desktop owner gates on pelago.pipelines.{run,runs.resume,runs.decideGate}.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { setRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import type { RpcContext } from '../core'
import { PELAGO_PIPELINE_RUN_METHODS } from './pelago-pipeline-run-methods'

function setDesktopHost(enabled: boolean): void {
  setRuntimeDesktopSurface(
    enabled
      ? {
          showNotification: () => true,
          sendToRenderers: () => {},
          hasWindow: () => true,
          hasLiveRenderer: () => true,
          sendToWindow: () => true,
          requestRenderer: () => Promise.reject(new Error('not used'))
        }
      : null
  )
}

function makeShellPipelineDef(): PelagoPipelineDefinition {
  return {
    pipelineId: 'pipe-shell',
    name: 'Deploy Shell Pipeline',
    description: 'Contains shell gate',
    ownerBotId: null,
    enabled: true,
    version: 1,
    defaultState: {},
    maxTotalCostUsd: 5,
    maxDurationMs: 60_000,
    maxConcurrentRuns: 1,
    cooldownMs: 0,
    rootNode: {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 's1',
          kind: 'gate_step',
          title: 'Run shell',
          gate: { kind: 'shell', command: 'echo deploy' },
          onFail: 'fail'
        }
      ]
    },
    schedule: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeFakeRun(): PelagoPipelineRun {
  return {
    runId: 'run-1',
    pipelineId: 'pipe-shell',
    pipelineName: 'Deploy Shell Pipeline',
    pipelineVersion: 1,
    status: 'input-required',
    pausedReason: 'human_approval',
    pauseRequested: false,
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    parentRunId: null,
    pipelineDepth: 0,
    correlationId: 'c-1',
    worktreeId: null,
    dryRunSinks: false,
    modelOverrides: [],
    input: {},
    state: {},
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
    output: null,
    errorMessage: null,
    totalCostUsd: 0,
    artifactIds: [],
    startedAt: 1,
    updatedAt: 1,
    settledAt: null,
    createdAt: 1
  }
}

function makeCtx(
  caller: RpcContext['caller'],
  opts?: { pairedDeviceId?: string; callerScope?: RpcContext['callerScope'] }
) {
  const startRun = vi.fn(async () => makeFakeRun())
  const resumeRun = vi.fn(async () => makeFakeRun())
  const decideGate = vi.fn(async () => makeFakeRun())
  const ctx = {
    caller,
    ...(opts?.pairedDeviceId ? { pairedDeviceId: opts.pairedDeviceId } : {}),
    ...(opts?.callerScope ? { callerScope: opts.callerScope } : {}),
    runtime: {
      bots: { list: () => [] },
      pelagoOrg: { listDepartments: async () => [] },
      pelagoPipelines: {
        listDefinitions: async () => [makeShellPipelineDef()],
        getRun: async () => makeFakeRun(),
        hasActivePipelinesForSession: () => false,
        engine: { startRun, resumeRun, decideGate }
      }
    }
  } as unknown as RpcContext
  return { ctx, startRun, resumeRun, decideGate }
}

afterEach(() => {
  setRuntimeDesktopSurface(null)
})

describe('R1-01 host-aware gates on high-risk pelago.pipelines.* execution/resume/gate approval', () => {
  const runMethod = PELAGO_PIPELINE_RUN_METHODS.find((m) => m.name === 'pelago.pipelines.run')!
  const resumeMethod = PELAGO_PIPELINE_RUN_METHODS.find((m) => m.name === 'pelago.pipelines.runs.resume')!
  const decideGateMethod = PELAGO_PIPELINE_RUN_METHODS.find((m) => m.name === 'pelago.pipelines.runs.decideGate')!

  it('rejects paired desktop with [local_desktop_only] for shell/write_file pipelines on desktop host while allowing local desktop owner', async () => {
    setDesktopHost(true)

    const local = makeCtx({ kind: 'desktop' })
    await expect(runMethod.handler({ pipelineId: 'pipe-shell' } as never, local.ctx)).resolves.toBeDefined()
    await expect(resumeMethod.handler({ runId: 'run-1' } as never, local.ctx)).resolves.toBeDefined()
    await expect(decideGateMethod.handler({ runId: 'run-1', decision: 'approved' } as never, local.ctx)).resolves.toBeDefined()

    const pairedDesk = makeCtx(
      { kind: 'paired-device', deviceId: 'desk-1' },
      { pairedDeviceId: 'desk-1', callerScope: { kind: 'runtime-paired', grants: [] } }
    )
    await expect(runMethod.handler({ pipelineId: 'pipe-shell' } as never, pairedDesk.ctx)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(resumeMethod.handler({ runId: 'run-1' } as never, pairedDesk.ctx)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(decideGateMethod.handler({ runId: 'run-1', decision: 'approved' } as never, pairedDesk.ctx)).rejects.toThrow(/\[local_desktop_only\]/)
    expect(pairedDesk.startRun).not.toHaveBeenCalled()
    expect(pairedDesk.resumeRun).not.toHaveBeenCalled()
    expect(pairedDesk.decideGate).not.toHaveBeenCalled()

    // Rejecting a gate remotely is safe (does not trigger shell execution) and allowed for owner.
    await expect(decideGateMethod.handler({ runId: 'run-1', decision: 'rejected' } as never, pairedDesk.ctx)).resolves.toBeDefined()
  })

  it('allows authenticated paired desktop on headless orcad host while still blocking paired browser and mobile', async () => {
    setDesktopHost(false)
    const pairedDesk = makeCtx(
      { kind: 'paired-device', deviceId: 'desk-1' },
      { pairedDeviceId: 'desk-1', callerScope: { kind: 'runtime-paired', grants: [] } }
    )
    await expect(runMethod.handler({ pipelineId: 'pipe-shell' } as never, pairedDesk.ctx)).resolves.toBeDefined()
    await expect(resumeMethod.handler({ runId: 'run-1' } as never, pairedDesk.ctx)).resolves.toBeDefined()
    await expect(decideGateMethod.handler({ runId: 'run-1', decision: 'approved' } as never, pairedDesk.ctx)).resolves.toBeDefined()

    const pairedBrowser = makeCtx(
      { kind: 'paired-device', deviceId: 'br-1' },
      { pairedDeviceId: 'br-1', callerScope: { kind: 'runtime-paired', grants: [], browser: true } }
    )
    const pairedMobile = makeCtx(
      { kind: 'paired-device', deviceId: 'mob-1' },
      { pairedDeviceId: 'mob-1', callerScope: { kind: 'mobile' } }
    )
    await expect(runMethod.handler({ pipelineId: 'pipe-shell' } as never, pairedBrowser.ctx)).rejects.toThrow()
    await expect(runMethod.handler({ pipelineId: 'pipe-shell' } as never, pairedMobile.ctx)).rejects.toThrow()
    await expect(resumeMethod.handler({ runId: 'run-1' } as never, pairedBrowser.ctx)).rejects.toThrow()
    await expect(decideGateMethod.handler({ runId: 'run-1', decision: 'approved' } as never, pairedMobile.ctx)).rejects.toThrow()
  })

  it('[R3-01] rejects browser:true on non-shell pipelines for pelago.pipelines.run and pelago.pipelines.runs.decideGate while allowing headless paired desktop', async () => {
    setDesktopHost(false)
    const nonShellDef: PelagoPipelineDefinition = {
      ...makeShellPipelineDef(),
      pipelineId: 'pipe-agent-only',
      name: 'Agent-Only Pipeline',
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'g1',
            kind: 'gate_step',
            title: 'Founder sign-off',
            gate: { kind: 'human_approval', title: 'Approve?' },
            onFail: 'fail'
          }
        ]
      }
    }
    const makeNonShellCtx = (
      caller: RpcContext['caller'],
      opts?: { pairedDeviceId?: string; callerScope?: RpcContext['callerScope'] }
    ) => {
      const base = makeCtx(caller, opts)
      ;(base.ctx.runtime.pelagoPipelines as unknown as { listDefinitions: () => Promise<PelagoPipelineDefinition[]> }).listDefinitions =
        async () => [nonShellDef]
      ;(base.ctx.runtime.pelagoPipelines as unknown as { getRun: () => Promise<PelagoPipelineRun> }).getRun =
        async () => ({ ...makeFakeRun(), pipelineId: 'pipe-agent-only' })
      return base
    }

    const browser = makeNonShellCtx(
      { kind: 'paired-device', deviceId: 'br-1' },
      { pairedDeviceId: 'br-1', callerScope: { kind: 'runtime-paired', grants: [], browser: true } }
    )
    await expect(runMethod.handler({ pipelineId: 'pipe-agent-only' } as never, browser.ctx)).rejects.toThrow()
    await expect(
      decideGateMethod.handler({ runId: 'run-1', decision: 'approved' } as never, browser.ctx)
    ).rejects.toThrow()
    expect(browser.startRun).not.toHaveBeenCalled()
    expect(browser.decideGate).not.toHaveBeenCalled()

    const pairedDesk = makeNonShellCtx(
      { kind: 'paired-device', deviceId: 'desk-1' },
      { pairedDeviceId: 'desk-1', callerScope: { kind: 'runtime-paired', grants: [] } }
    )
    await expect(runMethod.handler({ pipelineId: 'pipe-agent-only' } as never, pairedDesk.ctx)).resolves.toBeDefined()
    await expect(
      decideGateMethod.handler({ runId: 'run-1', decision: 'approved' } as never, pairedDesk.ctx)
    ).resolves.toBeDefined()
  })
})
