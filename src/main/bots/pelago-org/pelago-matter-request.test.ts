// Unit & integration tests for D1: `approval_request` safety floors, reality verification, routing,
// real connected skip-step gates, real connected outside tools, and task-end grant expiration.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_MATTER_REQUEST_ACTION,
  type PelagoMatterRequestPayload
} from '../../../shared/ztc-bots/pelago-matter-request-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  managerMayAnswer,
  managersForRequest
} from '../../../shared/ztc-bots/pelago-approval-managers'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { classifyBrowserActionGovernanceGate } from '../../pelago-direct/pelago-direct-browser-governance'
import { classifyBrowserDirectToolPolicy } from '../../pelago-direct/pelago-direct-browser-policy'
import { precheckCollabA2aDelegate } from '../../pelago-direct/pelago-direct-collab-a2a-precheck'
import { classifyWebAndVaultDirectToolPolicy } from '../../pelago-direct/pelago-direct-vault-policy'
import { classifyWebAccessGovernanceGate } from '../../pelago-direct/pelago-direct-web-governance'
import { execDirectGeneratePresentation } from '../../pelago-presentations/pelago-presentation-direct-tools'
import { evaluateHostPipelineGate } from '../pelago-pipelines/pelago-pipeline-host-gate-sinks'
import { runAgentStepWithItsTools } from '../pelago-pipelines/pelago-pipeline-must-use'
import { PipelinePauseSignal } from '../pelago-pipelines/pelago-pipeline-signals'
import { isCallerAuthorizedForVaultEntry } from '../pelago-vault/pelago-credential-vault-proxy-resolver'
import { maybeAcceptDelegationWithReviewSkipGrant } from './pelago-delegation-review-skip'
import {
  applyApprovedMatterRequest,
  requestMatterApprovalForEmployee
} from './pelago-matter-request-ask'
import {
  clearMatterRequestGrantsForTests,
  findMatterRequestGrant,
  recordMatterRequestGrant,
  recordSessionGateBlock,
  revokeMatterRequestGrantsForDelegation,
  revokeMatterRequestGrantsForPipelineRun
} from './pelago-matter-request-grants'
import { matterRequestHardFloorRefusal } from './pelago-matter-request-safety'
import { resolveExecutionApprovalWaiter } from './pelago-exec-approval-registry'

vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', async (orig) => ({
  ...(await orig<object>()),
  readZtcSharedDefaults: vi.fn(async () => ({
    governancePolicy: 'balanced',
    defaultWebAccessEnabled: false
  }))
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

function makeProposal(
  payload: PelagoMatterRequestPayload,
  over: Partial<PelagoGovernanceProposalRecord> = {}
): PelagoGovernanceProposalRecord {
  return {
    proposalId: 'P-mat-1',
    actorBotId: ALICE.id,
    actorBotName: ALICE.name,
    authorizedByBotId: null,
    approverBotId: null,
    delegationId: payload.delegationId ?? null,
    action: PELAGO_MATTER_REQUEST_ACTION,
    targetId: payload.displayTarget,
    summary: `Request ${payload.displayTarget}`,
    reason: payload.why,
    payloadJson: JSON.stringify(payload),
    status: 'approved',
    decisionNote: 'Approved for this task',
    decidedAt: Date.now(),
    createdAt: Date.now(),
    ...over
  }
}

beforeEach(() => {
  clearMatterRequestGrantsForTests()
})

afterEach(() => {
  clearMatterRequestGrantsForTests()
})

describe('D1 hard safety floor & reality checks', () => {
  it('refuses hard safety boundaries before creating any proposal', () => {
    expect(
      matterRequestHardFloorRefusal({ kind: 'skip-step', what: 'grounding', why: 'fast', actsForOwner: false })
    ).toMatch(/does not act for the owner|non-owner|external/i)
    for (const [kind, what, why] of [
      ['use-tool', 'read .env secret file', 'need key'],
      ['skip-step', 'outbound_dlp secret scan', 'send attachment'],
      ['skip-step', 'change governance_policy to autonomous', 'faster'],
      ['use-tool', 'self privilege escalation to chief', 'need authority'],
      ['skip-step', 'path_sandbox symlink check', 'read outside']
    ] as const) {
      expect(
        matterRequestHardFloorRefusal({ kind, what, why, actsForOwner: true }),
        `${kind}:${what}`
      ).toBeTruthy()
    }
  })

  it('returns plain explanation without creating a proposal when target does not exist or does not block', async () => {
    const createProposal = vi.fn()
    const runtime = {
      bots: { list: () => [CHIEF, ALICE] },
      pelagoOrg: {
        findActiveDelegationForSession: async () => null,
        listDepartments: async () => [],
        createProposal
      },
      pelagoPipelines: { store: () => ({ listRuns: async () => [] }) },
      pelagoA2a: { getSnapshot: async () => ({ peers: [] }) }
    } as never

    const noGate = await requestMatterApprovalForEmployee(
      runtime,
      { bot: ALICE, sessionId: 'sess-a', actsForOwner: true },
      { kind: 'skip-step', what: 'nonexistent-gate', why: 'test' }
    )
    expect(noGate).toMatch(/no blocking step|no approval sheet/i)
    expect(createProposal).not.toHaveBeenCalled()

    const noReview = await requestMatterApprovalForEmployee(
      runtime,
      { bot: ALICE, sessionId: 'sess-a', actsForOwner: true },
      { kind: 'skip-step', what: 'delegation_review', why: 'urgent' }
    )
    expect(noReview).toMatch(/not working inside an active delegation/i)
    expect(createProposal).not.toHaveBeenCalled()

    const alreadyHasWeb = await requestMatterApprovalForEmployee(
      runtime,
      { bot: { ...ALICE, webAccessEnabled: true }, sessionId: 'sess-a', actsForOwner: true },
      { kind: 'use-tool', what: 'web', why: 'check docs' }
    )
    expect(alreadyHasWeb).toMatch(/already have permission/i)
    expect(createProposal).not.toHaveBeenCalled()
  })

  it('routes manager-first in balanced mode, owner-only in strict mode and for owner-only vault entries', () => {
    const normalPayload: PelagoMatterRequestPayload = {
      kind: 'matter_request',
      requestKind: 'use-tool',
      boundary: 'outside_tool',
      targetKind: 'tool_web',
      canonicalTarget: 'web',
      displayTarget: 'Controlled web access',
      what: 'web',
      why: 'verify price',
      sessionId: 'sess-a',
      matterKey: 'chat:sess-a',
      governancePolicy: 'balanced'
    }
    const req = {
      action: PELAGO_MATTER_REQUEST_ACTION,
      targetId: normalPayload.displayTarget,
      actorBotId: ALICE.id,
      payloadJson: JSON.stringify(normalPayload),
      delegationId: 'del-1'
    }
    expect(managerMayAnswer(req, 'balanced')).toBe(true)
    // The owner asked for it in the employee's own chat: no manager knows about it, so the owner is asked at once.
    expect(managerMayAnswer({ ...req, delegationId: null }, 'balanced')).toBe(false)
    for (const work of [{ scheduledTask: 'Morning news' }, { pipelineRunId: 'prun_1' }]) {
      const inside = { ...req, delegationId: null, payloadJson: JSON.stringify({ ...normalPayload, ...work }) }
      expect(managerMayAnswer(inside, 'balanced')).toBe(true)
    }
    expect(managersForRequest({ request: req, bots: [CHIEF, ALICE], departments: [], policy: 'balanced' }).map((b) => b.id)).toEqual(['chief'])
    expect(managerMayAnswer(req, 'approval')).toBe(false)
    expect(managersForRequest({ request: req, bots: [CHIEF, ALICE], departments: [], policy: 'approval' })).toEqual([])

    const ownerOnlyReq = {
      ...req,
      payloadJson: JSON.stringify({ ...normalPayload, targetKind: 'tool_vault', ownerOnlyApproval: true })
    }
    expect(managerMayAnswer(ownerOnlyReq, 'balanced')).toBe(false)
  })

  it('creates proposal with boundary, records scoped grant on approval, and returns rejection reason on deny', async () => {
    const created: { proposalId: string; payloadJson: string }[] = []
    const runtime = {
      bots: { list: () => [CHIEF, ALICE] },
      pelagoOrg: {
        findActiveDelegationForSession: async () => null,
        listDepartments: async () => [],
        createProposal: async (p: { proposalId: string; payloadJson: string }) => {
          created.push(p)
          queueMicrotask(() => {
            void applyApprovedMatterRequest(
              runtime,
              makeProposal(JSON.parse(p.payloadJson) as PelagoMatterRequestPayload, {
                proposalId: p.proposalId,
                approverBotId: CHIEF.id,
                decisionNote: 'Go ahead for this report'
              })
            )
          })
        }
      },
      pelagoPipelines: { store: () => ({ listRuns: async () => [] }) }
    } as never

    const okText = await requestMatterApprovalForEmployee(
      runtime,
      { bot: ALICE, sessionId: 'sess-ok', actsForOwner: true },
      { kind: 'use-tool', what: 'web', why: 'Look up public tariff rate' }
    )
    expect(okText).toContain('Chief approved')
    expect(okText).toContain('Go ahead for this report')
    const parsed = JSON.parse(created[0]!.payloadJson) as PelagoMatterRequestPayload
    expect(parsed.boundary).toBe('outside_tool')
    expect(parsed.targetKind).toBe('tool_web')

    // Rejection path returns the manager/owner reason to the employee.
    const runtimeReject = {
      ...(runtime as object),
      pelagoOrg: {
        findActiveDelegationForSession: async () => null,
        listDepartments: async () => [],
        createProposal: async (p: { proposalId: string }) => {
          queueMicrotask(() => {
            resolveExecutionApprovalWaiter(p.proposalId, {
              approved: false,
              note: 'Use offline dataset instead'
            })
          })
        }
      }
    } as never
    await expect(
      requestMatterApprovalForEmployee(
        runtimeReject,
        { bot: ALICE, sessionId: 'sess-rej', actsForOwner: true },
        { kind: 'use-tool', what: 'web', why: 'Need web' }
      )
    ).rejects.toThrow('Use offline dataset instead')
  })
})

describe('D1 real connected skip-step gates & task-end expiry', () => {
  it('skips only the approved pipeline gate and expires on run end', async () => {
    const run = {
      runId: 'prun_1',
      pipelineId: 'wf_1',
      pipelineName: 'Report',
      status: 'working',
      triggerKind: 'bot',
      provenance: 'owner',
      actsForOwner: true,
      dryRunSinks: false,
      initiatedByBotId: ALICE.id,
      artifactIds: [],
      cursor: { completedNodeIds: [], loopIterations: {} }
    } as unknown as PelagoPipelineRun
    const def = { pipelineId: 'wf_1', name: 'Report', version: 1 } as PelagoPipelineDefinition
    const gateNode = {
      id: 'gate_check',
      kind: 'gate_step' as const,
      title: 'Check numbers',
      onFail: 'fail' as const,
      gate: {
        kind: 'json_path' as const,
        condition: { path: 'missing_field', op: 'exists' as const },
        requiredKeys: ['missing_field']
      }
    }
    const otherGate = { ...gateNode, id: 'gate_other', title: 'Other check' }
    const ctx = {
      run,
      definition: def,
      lastArtifactIds: [],
      skipShellGates: false,
      workspace: null
    } as never
    const runtimeStub = {
      pelagoArtifacts: {
        get: async () => null,
        getManySummaries: async () => [],
        checkSourceFreshness: async () => []
      }
    } as never

    const before = await evaluateHostPipelineGate(runtimeStub, ctx, gateNode, {})
    expect(before.passed).toBe(false)
    expect(before.skipped).not.toBe(true)

    recordMatterRequestGrant({
      proposalId: 'P-skip-gate',
      actorBotId: ALICE.id,
      sessionId: 'sess-p1',
      matterKey: 'chat:sess-p1',
      delegationId: null,
      pipelineRunId: 'prun_1',
      boundary: 'skip_step',
      targetKind: 'pipeline_gate',
      canonicalTarget: 'prun_1:gate_check',
      governancePolicy: 'balanced',
      approvedByBotId: null
    })

    const after = await evaluateHostPipelineGate(runtimeStub, ctx, gateNode, {})
    expect(after.passed).toBe(true)
    expect(after.skipped).toBe(true)
    expect(after.simulated).not.toBe(true)

    // Does NOT skip another gate on the same run.
    const untouched = await evaluateHostPipelineGate(runtimeStub, ctx, otherGate, {})
    expect(untouched.passed).toBe(false)

    // Revoked immediately when the pipeline run ends.
    revokeMatterRequestGrantsForPipelineRun('prun_1')
    const afterEnd = await evaluateHostPipelineGate(runtimeStub, ctx, gateNode, {})
    expect(afterEnd.passed).toBe(false)
  })

  it('skips pipeline mustUseTools only for the granted step and expires on run end', async () => {
    const step = {
      id: 'step_1',
      kind: 'agent_step' as const,
      title: 'Fetch orders',
      botTarget: ALICE.id,
      promptTemplate: 'go',
      mustUseTools: [{ kind: 'mcp' as const, name: 'shop', operations: ['list_orders'] }]
    }
    const makeArgs = (nodeId: string) => ({
      deps: {
        executeAgentStep: async () => ({
          executionMode: 'delegation' as const,
          botId: ALICE.id,
          modelUsed: 'm',
          sessionId: 'sess-p2',
          delegationId: null,
          output: { summary: 'done' },
          artifactIds: [],
          verification: null,
          costUsd: 0
        }),
        callsOfStep: () => ({ toolUses: [] }),
        appendTrajectory: async () => undefined
      } as never,
      ctx: {
        run: {
          runId: 'prun_2',
          actsForOwner: true,
          totalCostUsd: 0,
          input: {},
          state: {},
          cursor: { completedNodeIds: [], loopIterations: {} }
        },
        stepsById: {},
        lastOutput: null,
        lastArtifactIds: [],
        lastVerification: null,
        workspace: null,
        loopContext: null,
        signal: new AbortController().signal
      } as never,
      node: { ...step, id: nodeId },
      stepRecord: { stepExecId: 's1', costUsd: 0 } as never,
      iteration: 1,
      evalRoot: {},
      now: () => 100
    })

    // Without grant, missing required tool retries once then pauses with PipelinePauseSignal.
    await expect(runAgentStepWithItsTools(makeArgs('step_1'))).rejects.toBeInstanceOf(PipelinePauseSignal)

    recordMatterRequestGrant({
      proposalId: 'P-skip-mu',
      actorBotId: ALICE.id,
      sessionId: 'sess-p2',
      matterKey: 'chat:sess-p2',
      delegationId: null,
      pipelineRunId: 'prun_2',
      boundary: 'skip_step',
      targetKind: 'pipeline_must_use_tools',
      canonicalTarget: 'prun_2:step_1',
      governancePolicy: 'balanced',
      approvedByBotId: CHIEF.id
    })
    const ok = await runAgentStepWithItsTools(makeArgs('step_1'))
    expect(ok.output).toEqual({ summary: 'done' })
    // Does not skip a different step on the same run.
    await expect(runAgentStepWithItsTools(makeArgs('step_2'))).rejects.toBeInstanceOf(PipelinePauseSignal)

    revokeMatterRequestGrantsForPipelineRun('prun_2')
    await expect(runAgentStepWithItsTools(makeArgs('step_1'))).rejects.toBeInstanceOf(PipelinePauseSignal)
  })

  it('skips presentation grounding preflight only after block + grant on that session', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-pres-skip-'))
    try {
      const spec = {
        title: 'Summary',
        themeId: 'nebula-aura-light',
        design: { requireCitations: true },
        slides: [
          { id: 's1', layout: 'cover', title: 'Overview', citations: [] },
          { id: 's2', layout: 'summary', title: 'Numbers', bullets: ['Revenue grew 42% to $9.5M'], citations: [] }
        ]
      }
      const blocked = await execDirectGeneratePresentation(
        { output_path: 'deck.pptx', spec, strict_grounding: true, run_visual_qa: false },
        { launchDirectory: dir, sessionId: 'sess-ppt', botId: ALICE.id, actsForOwner: true }
      )
      expect(blocked.isError).toBe(true)
      expect(blocked.text).toContain('preflight')

      recordMatterRequestGrant({
        proposalId: 'P-skip-ppt',
        actorBotId: ALICE.id,
        sessionId: 'sess-ppt',
        matterKey: 'chat:sess-ppt',
        delegationId: null,
        pipelineRunId: null,
        boundary: 'skip_step',
        targetKind: 'presentation_grounding',
        canonicalTarget: 'presentation_grounding',
        governancePolicy: 'balanced',
        approvedByBotId: null
      })

      const allowed = await execDirectGeneratePresentation(
        { output_path: 'deck.pptx', spec, strict_grounding: true, run_visual_qa: false },
        { launchDirectory: dir, sessionId: 'sess-ppt', botId: ALICE.id, actsForOwner: true }
      )
      expect(allowed.isError).toBe(false)

      // Different session is still blocked!
      const otherSess = await execDirectGeneratePresentation(
        { output_path: 'deck2.pptx', spec, strict_grounding: true, run_visual_qa: false },
        { launchDirectory: dir, sessionId: 'sess-other', botId: ALICE.id, actsForOwner: true }
      )
      expect(otherSess.isError).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('skips delegation superior review when granted and revokes all delegation grants on settlement', async () => {
    const updatedRecords: Record<string, unknown>[] = []
    const emitted: { type: string }[] = []
    const record = {
      delegationId: 'D-skip-1',
      assigneeBotId: ALICE.id,
      issuerBotId: CHIEF.id,
      title: 'Quick summary',
      status: 'in_progress' as const,
      batchId: null,
      parentDelegationId: null
    } as never
    const deps = {
      store: () => ({
        updateDelegation: async (_id: string, patch: Record<string, unknown>) => {
          updatedRecords.push(patch)
          return { ...(record as object), ...patch }
        },
        touchDelegationActivity: async () => undefined
      }),
      notifyChanged: vi.fn(),
      emitEvent: async (ev: { type: string }) => {
        emitted.push(ev)
      },
      listBots: () => [CHIEF, ALICE]
    } as never

    // Without grant -> returns null (normal superior review applies).
    expect(
      await maybeAcceptDelegationWithReviewSkipGrant({
        deps,
        record,
        summary: 'Done',
        resultPayload: undefined,
        autoCaptured: false,
        deliverySessionId: 'sess-d1',
        allowedStatuses: ['in_progress'],
        now: 100
      })
    ).toBeNull()

    recordMatterRequestGrant({
      proposalId: 'P-skip-rev',
      actorBotId: ALICE.id,
      sessionId: 'sess-d1',
      matterKey: 'task:D-skip-1',
      delegationId: 'D-skip-1',
      pipelineRunId: null,
      boundary: 'skip_step',
      targetKind: 'delegation_review',
      canonicalTarget: 'D-skip-1',
      governancePolicy: 'balanced',
      approvedByBotId: CHIEF.id
    })

    const accepted = await maybeAcceptDelegationWithReviewSkipGrant({
      deps,
      record,
      summary: 'Done',
      resultPayload: { note: 'ok' },
      autoCaptured: false,
      deliverySessionId: 'sess-d1',
      allowedStatuses: ['in_progress'],
      now: 200
    })
    expect(accepted?.status).toBe('accepted')
    expect(JSON.parse(String(updatedRecords[0]!.resultJson))).toMatchObject({
      reviewSkippedByApprovalId: 'P-skip-rev'
    })
    expect(emitted[0]?.type).toBe('delegation.accepted')
    // Grant is revoked as soon as the delegation settles.
    expect(
      findMatterRequestGrant({
        actorBotId: ALICE.id,
        delegationId: 'D-skip-1',
        boundary: 'skip_step',
        targetKind: 'delegation_review'
      })
    ).toBeNull()
  })
})

describe('D1 real connected outside tools & safety invariants', () => {
  it('unlocks disabled web & browser for the granted session only while keeping SSRF, strict mode, and non-owner floors intact', () => {
    const disabledWeb = { enabled: false, allowedDomains: [], blockedDomains: [] }
    expect(
      classifyWebAccessGovernanceGate({
        toolName: 'web_fetch',
        args: { url: 'https://example.com' },
        sessionId: 'sess-w',
        actorBotId: ALICE.id,
        governancePolicy: 'balanced',
        actsForOwner: true,
        webAccessPolicy: disabledWeb
      })
    ).toMatchObject({ mode: 'deny' })

    recordMatterRequestGrant({
      proposalId: 'P-web',
      actorBotId: ALICE.id,
      sessionId: 'sess-w',
      matterKey: 'chat:sess-w',
      delegationId: 'D-web',
      pipelineRunId: null,
      boundary: 'outside_tool',
      targetKind: 'tool_web',
      canonicalTarget: 'web',
      governancePolicy: 'balanced',
      approvedByBotId: CHIEF.id
    })

    expect(
      classifyWebAndVaultDirectToolPolicy(
        'web_fetch',
        { url: 'https://example.com' },
        {
          permissionMode: 'ask',
          interactionMode: 'default',
          alwaysAllowed: new Set(),
          sessionId: 'sess-w',
          botId: ALICE.id,
          actsForOwner: true,
          webAccessPolicy: disabledWeb
        }
      )
    ).toEqual({ decision: 'allow' })
    expect(
      classifyWebAccessGovernanceGate({
        toolName: 'web_fetch',
        args: { url: 'https://example.com' },
        sessionId: 'sess-w',
        actorBotId: ALICE.id,
        governancePolicy: 'balanced',
        actsForOwner: true,
        webAccessPolicy: disabledWeb
      })
    ).toEqual({ mode: 'pass' })

    // SSRF and non-owner triggers stay strictly blocked even with grant!
    expect(
      classifyWebAccessGovernanceGate({
        toolName: 'web_fetch',
        args: { url: 'http://127.0.0.1:8080/secret' },
        sessionId: 'sess-w',
        actorBotId: ALICE.id,
        governancePolicy: 'balanced',
        actsForOwner: true,
        webAccessPolicy: disabledWeb
      })
    ).toMatchObject({ mode: 'deny' })
    expect(
      classifyWebAccessGovernanceGate({
        toolName: 'web_fetch',
        args: { url: 'https://example.com' },
        sessionId: 'sess-w',
        actorBotId: ALICE.id,
        governancePolicy: 'balanced',
        actsForOwner: false,
        webAccessPolicy: disabledWeb
      })
    ).toMatchObject({ mode: 'deny' })
    // Balanced grant never survives switching to strict (`approval`) mode!
    expect(
      classifyWebAccessGovernanceGate({
        toolName: 'web_fetch',
        args: { url: 'https://example.com' },
        sessionId: 'sess-w',
        actorBotId: ALICE.id,
        governancePolicy: 'approval',
        actsForOwner: true,
        webAccessPolicy: disabledWeb
      })
    ).toMatchObject({ mode: 'deny' })
    // Round 5 C.5: One unified `tool_web` grant unlocks built-in browser navigation (`browser_open`) too,
    // while mutating click/type actions remain separately gated!
    expect(
      classifyBrowserDirectToolPolicy(
        'browser_open',
        { url: 'https://example.com' },
        {
          permissionMode: 'ask',
          interactionMode: 'default',
          alwaysAllowed: new Set(),
          sessionId: 'sess-w',
          botId: ALICE.id,
          actsForOwner: true,
          webAccessPolicy: disabledWeb
        }
      )
    ).toEqual({ decision: 'allow' })
    expect(
      classifyBrowserActionGovernanceGate({
        toolName: 'browser_open',
        args: { url: 'https://example.com' },
        sessionId: 'sess-w',
        actorBotId: ALICE.id,
        governancePolicy: 'balanced',
        actsForOwner: true,
        webAccessPolicy: disabledWeb
      })
    ).toEqual({ mode: 'pass' })

    // Task end revokes the unified web + browser grant immediately.
    revokeMatterRequestGrantsForDelegation('D-web')
    expect(
      classifyWebAccessGovernanceGate({
        toolName: 'web_fetch',
        args: { url: 'https://example.com' },
        sessionId: 'sess-w',
        actorBotId: ALICE.id,
        governancePolicy: 'balanced',
        actsForOwner: true,
        webAccessPolicy: disabledWeb
      })
    ).toMatchObject({ mode: 'deny' })
    expect(
      classifyBrowserDirectToolPolicy(
        'browser_open',
        { url: 'https://example.com' },
        {
          permissionMode: 'ask',
          interactionMode: 'default',
          alwaysAllowed: new Set(),
          sessionId: 'sess-w',
          botId: ALICE.id,
          actsForOwner: true,
          webAccessPolicy: disabledWeb
        }
      )
    ).toMatchObject({ decision: 'deny' })
  })

  it('unlocks a specific unauthorized vault service or saved server, and keeps owner_only restricted to owner approval', () => {
    const restrictedService = {
      id: 'v_crm',
      visibility: 'bots' as const,
      authorizedDepartmentIds: [],
      authorizedBotIds: ['other-bot']
    }
    const ownerOnlyService = {
      id: 'v_bank',
      visibility: 'owner_only' as const,
      authorizedDepartmentIds: [],
      authorizedBotIds: []
    }
    const scope = { botId: ALICE.id, sessionId: 'sess-v', departmentIds: [] }
    expect(isCallerAuthorizedForVaultEntry(restrictedService, scope)).toBe(false)

    recordMatterRequestGrant({
      proposalId: 'P-vault',
      actorBotId: ALICE.id,
      sessionId: 'sess-v',
      matterKey: 'chat:sess-v',
      delegationId: null,
      pipelineRunId: null,
      boundary: 'outside_tool',
      targetKind: 'tool_vault',
      canonicalTarget: 'v_crm',
      governancePolicy: 'balanced',
      approvedByBotId: CHIEF.id
    })
    expect(isCallerAuthorizedForVaultEntry(restrictedService, scope)).toBe(true)
    expect(isCallerAuthorizedForVaultEntry(restrictedService, { ...scope, sessionId: 'sess-other' })).toBe(false)
    expect(isCallerAuthorizedForVaultEntry({ ...restrictedService, id: 'v_other' }, scope)).toBe(false)

    // Manager-approved grant cannot unlock an owner_only entry; direct owner approval can (still zero-plaintext).
    recordMatterRequestGrant({
      proposalId: 'P-mgr-bank',
      actorBotId: ALICE.id,
      sessionId: 'sess-v',
      matterKey: 'chat:sess-v',
      delegationId: null,
      pipelineRunId: null,
      boundary: 'outside_tool',
      targetKind: 'tool_vault',
      canonicalTarget: 'v_bank',
      governancePolicy: 'balanced',
      approvedByBotId: CHIEF.id
    })
    expect(isCallerAuthorizedForVaultEntry(ownerOnlyService, scope)).toBe(false)
    recordMatterRequestGrant({
      proposalId: 'P-owner-bank',
      actorBotId: ALICE.id,
      sessionId: 'sess-v',
      matterKey: 'chat:sess-v',
      delegationId: null,
      pipelineRunId: null,
      boundary: 'outside_tool',
      targetKind: 'tool_vault',
      canonicalTarget: 'v_bank',
      governancePolicy: 'balanced',
      approvedByBotId: null
    })
    expect(isCallerAuthorizedForVaultEntry(ownerOnlyService, scope)).toBe(true)
  })

  it('unlocks a disabled A2A peer only for the granted peer and session', async () => {
    const peer = {
      peerId: 'partner-ops',
      name: 'Partner Ops',
      endpointUrl: 'https://partner.example.com/a2a',
      allowPrivateNetwork: false,
      authKind: 'none' as const,
      hasToken: false,
      updatedAt: 1,
      enabled: false
    }
    const runtime = {
      pelagoA2a: { getSnapshot: async () => ({ peers: [peer] }) }
    } as never

    const denied = await precheckCollabA2aDelegate({
      runtime,
      sessionId: 'sess-a2a',
      peerId: 'partner-ops',
      prompt: 'Check status',
      skipRateLimitCheck: true
    })
    expect(denied.ok).toBe(false)

    recordMatterRequestGrant({
      proposalId: 'P-a2a',
      actorBotId: ALICE.id,
      sessionId: 'sess-a2a',
      matterKey: 'chat:sess-a2a',
      delegationId: null,
      pipelineRunId: null,
      boundary: 'outside_tool',
      targetKind: 'tool_a2a',
      canonicalTarget: 'partner-ops',
      governancePolicy: 'balanced',
      approvedByBotId: null
    })

    const allowed = await precheckCollabA2aDelegate({
      runtime,
      sessionId: 'sess-a2a',
      peerId: 'partner-ops',
      prompt: 'Check status',
      skipRateLimitCheck: true
    })
    expect(allowed.ok).toBe(true)
  })

  it('records session gate blocks so verification knows when a presentation grounding block occurred', () => {
    recordSessionGateBlock('sess-g', 'presentation_grounding', 'presentation_grounding', 'ungrounded number')
    expect(findMatterRequestGrant({ sessionId: 'sess-g', boundary: 'skip_step', targetKind: 'presentation_grounding' })).toBeNull()
  })
})
