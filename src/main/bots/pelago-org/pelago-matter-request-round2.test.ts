// Round 2 tests for D1: session-bound pipeline skip-step verification, currently-blocking-only
// check, fail-closed governance policy, owner-only workflow review gates, and missed-check copy.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { managerMayAnswer } from '../../../shared/ztc-bots/pelago-approval-managers'
import {
  PELAGO_MATTER_REQUEST_ACTION,
  type PelagoMatterRequestPayload
} from '../../../shared/ztc-bots/pelago-matter-request-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { evaluateHostPipelineGate } from '../pelago-pipelines/pelago-pipeline-host-gate-sinks'
import { executeGateStepNode } from '../pelago-pipelines/pelago-pipeline-gate-node'
import { PipelinePauseSignal } from '../pelago-pipelines/pelago-pipeline-signals'
import { buildApprovalRequestPrompt } from './pelago-approval-request-prompt'
import { requestMatterApprovalForEmployee } from './pelago-matter-request-ask'
import {
  clearMatterRequestGrantsForTests,
  recordMatterRequestGrant,
  recordPipelineRunOriginSession
} from './pelago-matter-request-grants'
import { resolveExecutionApprovalWaiter } from './pelago-exec-approval-registry'

const defaultsMock = vi.hoisted(() => ({
  readZtcSharedDefaults: vi.fn<() => Promise<{ governancePolicy: 'autonomous' | 'balanced' | 'approval' }>>(
    async () => ({ governancePolicy: 'balanced' })
  )
}))

vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', async (orig) => ({
  ...(await orig<object>()),
  readZtcSharedDefaults: () => defaultsMock.readZtcSharedDefaults()
}))

function makeBot(id: string, name: string, role: 'chief' | 'member', managerBotId?: string): Bot {
  return {
    id,
    name,
    folder: id,
    agent: 'pelago-direct',
    paused: false,
    webAccessEnabled: false,
    org: { role, ...(managerBotId ? { managerBotId } : {}) }
  } as unknown as Bot
}

const CHIEF = makeBot('chief', 'Chief', 'chief')
const ALICE = makeBot('alice', 'Alice', 'member', 'chief')
const BOB = makeBot('bob', 'Bob', 'member', 'chief')

function makePipelineDef(pipelineId: string, nodes: PelagoPipelineDefinition['rootNode']): PelagoPipelineDefinition {
  return {
    pipelineId,
    name: `Workflow ${pipelineId}`,
    description: null,
    version: 1,
    enabled: true,
    rootNode: nodes,
    defaultState: {},
    defaultWorktreeId: null,
    requiresWorkspace: false,
    schedule: null,
    maxTotalCostUsd: 2,
    maxDurationMs: null,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeRun(
  runId: string,
  pipelineId: string,
  over: Partial<PelagoPipelineRun> = {}
): PelagoPipelineRun {
  return {
    runId,
    pipelineId,
    pipelineName: `Workflow ${pipelineId}`,
    pipelineVersion: 1,
    status: 'working',
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'bot',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: BOB.id,
    correlationId: `corr_${runId}`,
    parentRunId: null,
    pipelineDepth: 0,
    dryRunSinks: false,
    modelOverrides: [],
    worktreeId: null,
    input: {},
    state: {},
    output: null,
    errorMessage: null,
    totalCostUsd: 0,
    artifactIds: [],
    startedAt: 1,
    updatedAt: 1,
    settledAt: null,
    createdAt: 1,
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
    ...over
  }
}

beforeEach(() => {
  clearMatterRequestGrantsForTests()
  defaultsMock.readZtcSharedDefaults.mockResolvedValue({ governancePolicy: 'balanced' })
})

afterEach(() => {
  clearMatterRequestGrantsForTests()
})

describe('D1 Round 2: session-bound & currently-blocking skip-step verification', () => {
  it('refuses skipping a gate in another session/employee pipeline even when caller holds an active delegation', async () => {
    const createProposal = vi.fn()
    const bobDef = makePipelineDef('wf_bob', {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'gate_bob',
          kind: 'gate_step',
          title: 'Bob check',
          onFail: 'fail',
          gate: { kind: 'json_path', condition: { path: 'ok', op: 'exists' } }
        }
      ]
    })
    const bobRun = makeRun('prun_bob', 'wf_bob', {
      status: 'input-required',
      initiatedByBotId: BOB.id,
      cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1, activeNodeId: 'gate_bob' }
    })

    const runtime = {
      bots: { list: () => [CHIEF, ALICE, BOB] },
      pelagoOrg: {
        findActiveDelegationForSession: async () => ({
          delegationId: 'D-alice-unrelated',
          assigneeBotId: ALICE.id,
          issuerBotId: CHIEF.id
        }),
        listDepartments: async () => [],
        createProposal
      },
      pelagoPipelines: {
        findActiveStepBySession: async () => null,
        findLatestStepBySession: async () => null,
        getRun: async (id: string) => (id === bobRun.runId ? bobRun : null),
        getDefinitionForRun: async (id: string) => (id === bobRun.runId ? bobDef : null),
        listStepExecutions: async () => [],
        store: () => ({ listRuns: async () => [bobRun] })
      }
    } as never

    const res = await requestMatterApprovalForEmployee(
      runtime,
      { bot: ALICE, sessionId: 'sess-alice', actsForOwner: true },
      { kind: 'skip-step', what: 'gate_bob', why: 'trying to bypass Bob gate' }
    )
    expect(res).toMatch(/no blocking step|no approval sheet/i)
    expect(createProposal).not.toHaveBeenCalled()
  })

  it('refuses a future unreached gate on caller own run and accepts only a gate blocking right now', async () => {
    const created: { proposalId: string; payloadJson: string }[] = []
    const def = makePipelineDef('wf_alice', {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'gate_now',
          kind: 'gate_step',
          title: 'Current JSON check',
          onFail: 'fail',
          gate: { kind: 'json_path', condition: { path: 'total', op: 'exists' } }
        },
        {
          id: 'gate_future',
          kind: 'gate_step',
          title: 'Later approval',
          onFail: 'fail',
          gate: { kind: 'human_approval', title: 'Later approval', promptTemplate: 'Approve before send' }
        }
      ]
    })
    const run = makeRun('prun_alice', 'wf_alice', {
      status: 'input-required',
      initiatedByBotId: ALICE.id,
      cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1, activeNodeId: 'gate_now' }
    })
    recordPipelineRunOriginSession(run.runId, 'sess-alice')

    const runtime = {
      bots: { list: () => [CHIEF, ALICE] },
      pelagoOrg: {
        findActiveDelegationForSession: async () => null,
        listDepartments: async () => [],
        createProposal: async (p: { proposalId: string; payloadJson: string }) => {
          created.push(p)
          queueMicrotask(() => {
            resolveExecutionApprovalWaiter(p.proposalId, { approved: false, note: 'Not today' })
          })
        }
      },
      pelagoPipelines: {
        findActiveStepBySession: async () => null,
        findLatestStepBySession: async () => null,
        getRun: async (id: string) => (id === run.runId ? run : null),
        getDefinitionForRun: async (id: string) => (id === run.runId ? def : null),
        listStepExecutions: async () => []
      }
    } as never

    // Future unreached gate is refused without creating a sheet.
    const futureRes = await requestMatterApprovalForEmployee(
      runtime,
      { bot: ALICE, sessionId: 'sess-alice', actsForOwner: true },
      { kind: 'skip-step', what: 'gate_future', why: 'skip ahead' }
    )
    expect(futureRes).toMatch(/has not been reached yet|not blocking/i)
    expect(created).toHaveLength(0)

    // Currently active gate creates a proposal with missedCheck and manager-approvable routing.
    await expect(
      requestMatterApprovalForEmployee(
        runtime,
        { bot: ALICE, sessionId: 'sess-alice', actsForOwner: true },
        { kind: 'skip-step', what: 'gate_now', why: 'source lacks total field' }
      )
    ).rejects.toThrow('Not today')
    expect(created).toHaveLength(1)
    const payload = JSON.parse(created[0]!.payloadJson) as PelagoMatterRequestPayload
    expect(payload.canonicalTarget).toBe('prun_alice:gate_now')
    expect(payload.ownerOnlyApproval).not.toBe(true)
    expect(payload.missedCheck).toMatch(/automated check/i)
  })
})

describe('skip-step asked for in the employee\'s own words', () => {
  const toolStep = (id: string, title: string, tool: string) => ({
    id,
    kind: 'agent_step' as const,
    title,
    botTarget: ALICE.id,
    promptTemplate: 'Register the takings',
    mustUseTools: [{ kind: 'mcp' as const, name: tool, operations: [] }]
  })

  const ask = async (steps: ReturnType<typeof toolStep>[], activeIds: string[], what: string) => {
    const created: { proposalId: string; payloadJson: string }[] = []
    const runs = activeIds.map((id) =>
      makeRun(`prun_${id}`, 'wf_tools', {
        status: 'working',
        initiatedByBotId: ALICE.id,
        cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1, activeNodeId: id }
      })
    )
    runs.forEach((run) => recordPipelineRunOriginSession(run.runId, 'sess-words'))
    const def = makePipelineDef('wf_tools', { id: 'root', kind: 'sequence', steps } as never)
    const runtime = {
      bots: { list: () => [CHIEF, ALICE] },
      pelagoOrg: {
        findActiveDelegationForSession: async () => null,
        listDepartments: async () => [],
        createProposal: async (p: { proposalId: string; payloadJson: string }) => {
          created.push(p)
          queueMicrotask(() => {
            resolveExecutionApprovalWaiter(p.proposalId, { approved: false, note: 'Not today' })
          })
        }
      },
      pelagoPipelines: {
        findActiveStepBySession: async () => null,
        findLatestStepBySession: async () => null,
        getRun: async (id: string) => runs.find((run) => run.runId === id) ?? null,
        getDefinitionForRun: async () => def,
        listStepExecutions: async () => []
      }
    } as never
    const answer = await requestMatterApprovalForEmployee(
      runtime,
      { bot: ALICE, sessionId: 'sess-words', actsForOwner: true },
      { kind: 'skip-step', what, why: 'power cut in the shop' }
    ).catch((error: Error) => error.message)
    return { answer, created }
  }

  it.each(['必须用门店订单工具', 'shop-orders', '登记今天的营业额', 'the order tool'])(
    'takes %s for the only thing in the way',
    async (what) => {
      const { created } = await ask([toolStep('s1', '登记今天的营业额', 'shop-orders')], ['s1'], what)
      expect(created).toHaveLength(1)
      const payload = JSON.parse(created[0]!.payloadJson) as PelagoMatterRequestPayload
      expect(payload.canonicalTarget).toBe('prun_s1:s1')
      // A manager who never saw this workflow reads what the step was told to do.
      const asked = buildApprovalRequestPrompt(
        { ...created[0]!, actorBotName: 'Alice', targetId: 'x', summary: '', decisionNote: null } as never,
        null
      )
      expect(asked).toContain('Task: workflow "Workflow wf_tools"')
      expect(asked).toContain('Register the takings')
      expect(asked).toContain('Judge it on its own')
    }
  )

  it('never guesses between two: it lists both with the call to copy', async () => {
    const { answer, created } = await ask(
      [toolStep('s1', 'Register', 'shop-orders'), toolStep('s2', 'Report', 'shop-mail')],
      ['s1', 's2'],
      'that tool'
    )
    expect(created).toHaveLength(0)
    expect(answer).toContain('what: "shop-orders"')
    expect(answer).toContain('what: "shop-mail"')
  })

  it('does not offer a step that has not been reached', async () => {
    const { answer, created } = await ask([toolStep('s1', 'Register', 'shop-orders')], ['other'], 'the tool')
    expect(created).toHaveLength(0)
    expect(answer).toMatch(/no blocking step/i)
  })
})

describe('D1 Round 2: fail-closed governance policy, owner-only workflow review gates & missed-check copy', () => {
  it('defaults governancePolicy to approval (owner-only) when reading shared defaults fails', async () => {
    defaultsMock.readZtcSharedDefaults.mockRejectedValue(new Error('EIO disk error'))
    const created: { proposalId: string; payloadJson: string }[] = []
    const runtime = {
      bots: { list: () => [CHIEF, ALICE] },
      pelagoOrg: {
        findActiveDelegationForSession: async () => null,
        listDepartments: async () => [],
        createProposal: async (p: { proposalId: string; payloadJson: string }) => {
          created.push(p)
          queueMicrotask(() => {
            resolveExecutionApprovalWaiter(p.proposalId, { approved: false, note: 'Declined' })
          })
        }
      },
      pelagoPipelines: {
        findActiveStepBySession: async () => null,
        findLatestStepBySession: async () => null
      }
    } as never

    await expect(
      requestMatterApprovalForEmployee(
        runtime,
        { bot: ALICE, sessionId: 'sess-fail-closed', actsForOwner: true },
        { kind: 'use-tool', what: 'web', why: 'check docs' }
      )
    ).rejects.toThrow('Declined')

    const payload = JSON.parse(created[0]!.payloadJson) as PelagoMatterRequestPayload
    expect(payload.governancePolicy).toBe('approval')
    expect(
      managerMayAnswer(
        {
          action: PELAGO_MATTER_REQUEST_ACTION,
          targetId: payload.displayTarget,
          actorBotId: ALICE.id,
          payloadJson: created[0]!.payloadJson,
          delegationId: null
        },
        payload.governancePolicy
      )
    ).toBe(false)
  })

  it('routes owner-configured human_approval and workflow grounding gates to owner-only, enforces owner grant at execution, and renders missed-check copy', async () => {
    const def = makePipelineDef('wf_review', {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'gate_human',
          kind: 'gate_step',
          title: 'Owner sign-off',
          onFail: 'fail',
          gate: { kind: 'human_approval', title: 'Owner sign-off', promptTemplate: 'Approve release' }
        },
        {
          id: 'gate_ground',
          kind: 'gate_step',
          title: 'Fact verification',
          onFail: 'fail',
          gate: { kind: 'grounding', minGroundingRate: 0.9 }
        }
      ]
    })

    for (const [nodeId, expectedKind] of [
      ['gate_human', 'human_approval'],
      ['gate_ground', 'grounding']
    ] as const) {
      const created: { proposalId: string; payloadJson: string }[] = []
      const run = makeRun(`prun_${nodeId}`, 'wf_review', {
        status: 'input-required',
        initiatedByBotId: ALICE.id,
        cursor: {
          completedNodeIds: [],
          loopIterations: {},
          totalStepExecutions: 1,
          activeNodeId: nodeId,
          ...(nodeId === 'gate_human' ? { pendingGateNodeId: nodeId } : {})
        }
      })
      recordPipelineRunOriginSession(run.runId, `sess_${nodeId}`)
      const runtime = {
        bots: { list: () => [CHIEF, ALICE] },
        pelagoOrg: {
          findActiveDelegationForSession: async () => null,
          listDepartments: async () => [],
          createProposal: async (p: { proposalId: string; payloadJson: string }) => {
            created.push(p)
            queueMicrotask(() => {
              resolveExecutionApprovalWaiter(p.proposalId, { approved: false, note: 'No skip' })
            })
          }
        },
        pelagoPipelines: {
          findActiveStepBySession: async () => null,
          findLatestStepBySession: async () => null,
          getRun: async (id: string) => (id === run.runId ? run : null),
          getDefinitionForRun: async (id: string) => (id === run.runId ? def : null),
          listStepExecutions: async () => []
        }
      } as never

      await expect(
        requestMatterApprovalForEmployee(
          runtime,
          { bot: ALICE, sessionId: `sess_${nodeId}`, actsForOwner: true },
          { kind: 'skip-step', what: nodeId, why: 'urgent' }
        )
      ).rejects.toThrow('No skip')

      const payload = JSON.parse(created[0]!.payloadJson) as PelagoMatterRequestPayload
      expect(payload.ownerOnlyApproval).toBe(true)
      expect(payload.gateKind).toBe(expectedKind)
      expect(payload.missedCheck).toBeTruthy()
      // Even in balanced mode, managers cannot approve skipping owner-configured review gates.
      expect(
        managerMayAnswer(
          {
            action: PELAGO_MATTER_REQUEST_ACTION,
            targetId: payload.displayTarget,
            actorBotId: ALICE.id,
            payloadJson: created[0]!.payloadJson,
            delegationId: null
          },
          'balanced'
        )
      ).toBe(false)

      // Both manager prompt and owner UI copy clearly describe what check will be missed.
      const prompt = buildApprovalRequestPrompt(
        {
          proposalId: 'P-1',
          actorBotId: ALICE.id,
          actorBotName: ALICE.name,
          action: PELAGO_MATTER_REQUEST_ACTION,
          targetId: payload.displayTarget,
          summary: 'Ask to skip review gate',
          reason: payload.why,
          payloadJson: created[0]!.payloadJson
        } as never,
        'Release check',
        'pelago-direct'
      )
      expect(prompt).toContain('What check will be skipped:')
      expect(prompt).toContain(payload.missedCheck!)
    }

    // Execution double-check: manager grant CANNOT skip grounding or human_approval; owner grant CAN.
    const groundingNode = {
      id: 'gate_ground',
      kind: 'gate_step' as const,
      title: 'Fact verification',
      onFail: 'fail' as const,
      gate: { kind: 'grounding' as const }
    }
    const humanNode = {
      id: 'gate_human',
      kind: 'gate_step' as const,
      title: 'Owner sign-off',
      onFail: 'fail' as const,
      gate: { kind: 'human_approval' as const, title: 'Owner sign-off', promptTemplate: 'Approve release' }
    }
    const run = makeRun('prun_exec', 'wf_review', { initiatedByBotId: ALICE.id })
    const runtimeStub = {
      pelagoArtifacts: {
        get: async () => null,
        getManySummaries: async () => [],
        checkSourceFreshness: async () => []
      }
    } as never
    const ctx = {
      run,
      definition: def,
      lastArtifactIds: [],
      skipShellGates: false,
      workspace: null,
      stepsById: {},
      lastOutput: null,
      lastVerification: null,
      loopContext: null
    } as never

    // Manager-approved grant is rejected for grounding & human_approval.
    recordMatterRequestGrant({
      proposalId: 'P-mgr-ground',
      actorBotId: ALICE.id,
      sessionId: 'sess-e',
      matterKey: 'chat:sess-e',
      delegationId: null,
      pipelineRunId: 'prun_exec',
      boundary: 'skip_step',
      targetKind: 'pipeline_gate',
      canonicalTarget: 'prun_exec:gate_ground',
      governancePolicy: 'balanced',
      approvedByBotId: CHIEF.id
    })
    recordMatterRequestGrant({
      proposalId: 'P-mgr-human',
      actorBotId: ALICE.id,
      sessionId: 'sess-e',
      matterKey: 'chat:sess-e',
      delegationId: null,
      pipelineRunId: 'prun_exec',
      boundary: 'skip_step',
      targetKind: 'pipeline_gate',
      canonicalTarget: 'prun_exec:gate_human',
      governancePolicy: 'balanced',
      approvedByBotId: CHIEF.id
    })
    const gateDeps = {
      evaluateGate: (c: never, n: never, ev: Record<string, unknown>) =>
        evaluateHostPipelineGate(runtimeStub, c, n, ev),
      saveStep: async () => undefined,
      appendTrajectory: async () => undefined,
      persistRunProgress: async () => undefined,
      emitStepEvent: async () => undefined
    } as never
    expect((await evaluateHostPipelineGate(runtimeStub, ctx, groundingNode, {})).passed).toBe(false)
    await expect(
      executeGateStepNode(gateDeps, ctx, humanNode, false, () => 10)
    ).rejects.toBeInstanceOf(PipelinePauseSignal)

    // Owner-approved grant (`approvedByBotId: null`) skips both!
    recordMatterRequestGrant({
      proposalId: 'P-owner-ground',
      actorBotId: ALICE.id,
      sessionId: 'sess-e',
      matterKey: 'chat:sess-e',
      delegationId: null,
      pipelineRunId: 'prun_exec',
      boundary: 'skip_step',
      targetKind: 'pipeline_gate',
      canonicalTarget: 'prun_exec:gate_ground',
      governancePolicy: 'balanced',
      approvedByBotId: null
    })
    recordMatterRequestGrant({
      proposalId: 'P-owner-human',
      actorBotId: ALICE.id,
      sessionId: 'sess-e',
      matterKey: 'chat:sess-e',
      delegationId: null,
      pipelineRunId: 'prun_exec',
      boundary: 'skip_step',
      targetKind: 'pipeline_gate',
      canonicalTarget: 'prun_exec:gate_human',
      governancePolicy: 'balanced',
      approvedByBotId: null
    })
    expect((await evaluateHostPipelineGate(runtimeStub, ctx, groundingNode, {})).skipped).toBe(true)
    await expect(
      executeGateStepNode(gateDeps, ctx, humanNode, false, () => 20)
    ).resolves.toBeUndefined()
  })
})
