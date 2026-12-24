import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { PelagoCodeDeliverySummary } from '../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoVerifiedArtifact,
  PelagoVerifiedArtifactSummary
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { botTurnFor } from '../bots/bot-turn-for'
import { canBotReadArtifact } from '../bots/pelago-artifacts/pelago-artifact-access'
import { syncOwnerDelegationBriefingCard } from '../bots/pelago-org/pelago-delegation-briefing-card'
import { enrichDelegationReportResult } from '../bots/pelago-org/pelago-delegation-report-enrichment'
import {
  applySubtreeDeliverableRollupToResult,
  rollupSubtreeDeliverables
} from '../bots/pelago-org/pelago-delegation-rollup'
import type { PelagoOrgRemote } from '../bots/pelago-org/pelago-org-ops'
import type { ZtcCardUpsertInput } from '../bots/ztc-cards/ztc-cards-store'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { inspectCollabArtifacts } from './pelago-direct-collab-artifact-ops'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import { selectDirectCollabToolsForSession } from './pelago-direct-collab-tool-defs'
import { PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS } from './pelago-direct-collab-tool-defs-dev'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

function makeBot(id: string, name: string, role: 'chief' | 'member', reportsTo?: string): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    org: {
      role,
      managerBotId: reportsTo ?? null,
      departmentId: null,
      title: name
    },
    createdAt: 1,
    updatedAt: 1
  }
}

function makeDelegation(overrides: Partial<PelagoDelegationRecord>): PelagoDelegationRecord {
  return {
    delegationId: 'del-1',
    parentDelegationId: null,
    batchId: null,
    expectedCount: null,
    issuerBotId: null,
    issuerSessionId: null,
    assigneeBotId: 'chief',
    assigneeSessionId: 'sess-chief',
    title: '实现汇率换算模块',
    body: '完成代码改造与测试',
    acceptanceCriteria: null,
    notifyPolicy: 'each',
    status: 'submitted',
    summary: '已完成',
    resultJson: null,
    feedback: null,
    lastError: null,
    revisionCount: 0,
    maxRevisions: 2,
    depth: 0,
    grantScopes: [],
    autoCaptured: false,
    timeoutMs: 1_800_000,
    stallNotifiedAt: null,
    lastActivityAt: 200,
    createdAt: 100,
    updatedAt: 200,
    settledAt: 200,
    ...overrides
  }
}

function makeCodeDelivery(overrides?: Partial<PelagoCodeDeliverySummary>): PelagoCodeDeliverySummary {
  return {
    worktreeId: 'wt-eng-1',
    repoId: 'repo-erp',
    repoName: 'demo-erp',
    branch: 'feat/currency-fix',
    baseRef: 'main',
    baseCommit: 'abc1234',
    headCommit: 'def5678',
    changedFileCount: 2,
    addedLines: 48,
    removedLines: 9,
    files: [
      { path: 'src/fx.ts', status: 'modified', addedLines: 30, removedLines: 9 },
      { path: 'src/fx.test.ts', status: 'added', addedLines: 18, removedLines: 0 }
    ],
    checks: [{ command: 'node --test', exitCode: 0, timedOut: false }],
    collectedAt: '2026-12-23T05:00:00.000Z',
    ...overrides
  }
}

describe('R3-1 Native Dev & Artifact Tools & Subtree Rollup', () => {
  it('exposes flat 4-dialect-safe schemas and respects plan-mode & policy gating for dev/artifact tools', () => {
    const forbidden = new Set(['oneOf', 'anyOf', 'allOf', '$ref', 'patternProperties'])
    const scan = (node: unknown): string[] => {
      if (!node || typeof node !== 'object') {
        return []
      }
      if (Array.isArray(node)) {
        return node.flatMap(scan)
      }
      const hits: string[] = []
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (forbidden.has(k)) {
          hits.push(k)
        }
        hits.push(...scan(v))
      }
      return hits
    }

    expect(PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS.map((t) => t.name)).toEqual([
      'workspace_list',
      'code_task_start',
      'code_branch_inspect',
      'artifact_inspect'
    ])
    for (const def of PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS) {
      expect(scan(def.inputSchema)).toEqual([])
    }

    const member = makeBot('eng', 'Engineer', 'member', 'chief')
    const defaultNames = selectDirectCollabToolsForSession({
      bot: member,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default'
    }).map((t) => t.name)
    expect(defaultNames).toContain('workspace_list')
    expect(defaultNames).toContain('code_task_start')
    expect(defaultNames).toContain('code_branch_inspect')
    expect(defaultNames).toContain('artifact_inspect')

    const planNames = selectDirectCollabToolsForSession({
      bot: member,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'plan'
    }).map((t) => t.name)
    expect(planNames).toContain('workspace_list')
    expect(planNames).toContain('code_branch_inspect')
    expect(planNames).toContain('artifact_inspect')
    expect(planNames).not.toContain('code_task_start')

    const policyBase = {
      permissionMode: 'ask' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isBotSession: true,
      actsForOwner: true,
      hasCollabServices: true
    }
    expect(
      classifyDirectToolPolicy('workspace_list', {}, { ...policyBase, interactionMode: 'plan' }).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy('code_task_start', {}, { ...policyBase, interactionMode: 'plan' }).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('code_task_start', {}, { ...policyBase, interactionMode: 'default' }).decision
    ).toBe('allow')
  })

  it('dispatches code_task_start with multi-line Chinese/Unicode specs verbatim without CLI quoting loss', async () => {
    const startCodeTask = vi.fn(async (_caller, input) => ({ ok: true, received: input }))
    const listWorkspaces = vi.fn(async () => ({ count: 1, workspaces: [{ id: 'repo-1', name: 'demo-erp' }] }))
    const inspectCodeBranch = vi.fn(async () => ({ found: true, codeDelivery: makeCodeDelivery() }))
    const inspectArtifacts = vi.fn(async () => ({ count: 0, artifacts: [] }))

    const services = {
      listWorkspaces,
      startCodeTask,
      inspectCodeBranch,
      inspectArtifacts
    } as unknown as PelagoDirectCollabServices

    const multilineSpec = [
      '1. 在 `src/fx.ts` 中新增汇率换算函数 "convertCnyToUsd"；',
      "2. 处理负数、NaN 与 `'$100'` 边界；",
      '3. 运行 `node --test` 确保全部通过并提交到隔离分支。'
    ].join('\n')

    const caller = { initialBotId: 'eng', sessionId: 'orca-sess-1' }
    const execCtx = { sessionId: caller.sessionId, initialBotId: caller.initialBotId, services, secrets: [] }
    const startOut = await executeDirectCollabTool(
      'code_task_start',
      { repo: 'demo-erp', title: '汇率改造', spec: multilineSpec, base_branch: 'main' },
      execCtx
    )
    expect(startOut.isError).toBe(false)
    expect(startCodeTask).toHaveBeenCalledWith(caller, {
      repo: 'demo-erp',
      title: '汇率改造',
      spec: multilineSpec,
      baseBranch: 'main',
      branchName: undefined
    })

    const wsOut = await executeDirectCollabTool('workspace_list', { kind: 'repo' }, execCtx)
    expect(wsOut.isError).toBe(false)
    expect(listWorkspaces).toHaveBeenCalledWith(caller, { kind: 'repo' })

    const branchOut = await executeDirectCollabTool(
      'code_branch_inspect',
      { worktree_id: 'wt-eng-1', include_diff_preview: true, max_diff_chars: 2000 },
      execCtx
    )
    expect(branchOut.isError).toBe(false)
    expect(inspectCodeBranch).toHaveBeenCalledWith(caller, {
      worktreeId: 'wt-eng-1',
      dispatchId: undefined,
      includeDiffPreview: true,
      maxDiffChars: 2000
    })

    const artOut = await executeDirectCollabTool(
      'artifact_inspect',
      { action: 'list', verdict: 'verified', limit: 5 },
      execCtx
    )
    expect(artOut.isError).toBe(false)
    expect(inspectArtifacts).toHaveBeenCalledWith(caller, {
      action: 'list',
      artifactId: undefined,
      verdict: 'verified',
      limit: 5,
      includeClaims: true
    })
  })

  it('enforces authorization and strips foreign absolutePath in inspectCollabArtifacts', async () => {
    const chief = makeBot('chief', 'Chief', 'chief')
    const engineer = makeBot('eng', 'Engineer', 'member', 'chief')
    const peer = makeBot('peer', 'Peer', 'member')

    const artifact: PelagoVerifiedArtifact = {
      artifactId: 'art_sub_001',
      schemaVersion: 1,
      title: '测试报告',
      description: null,
      producerKind: 'pelago_direct',
      producerBotId: engineer.id,
      sessionId: engineer.chatSessionId,
      taskId: null,
      contextId: null,
      worktreeId: null,
      sources: [
        {
          sourceId: 'src-1',
          kind: 'file',
          label: 'report.md',
          absolutePath: 'C:/Users/SecretHost/bots/eng/report.md',
          contentSha256: 'sha1',
          charLength: 100
        }
      ],
      parts: [],
      spans: [
        {
          spanId: 'sp-1',
          sourceIndex: 0,
          extractionClass: 'metric',
          extractionText: 'tests passed: 12/12',
          charStart: 0,
          charEnd: 19,
          lineStart: 1,
          lineEnd: 1,
          colStart: 1,
          matchedText: 'tests passed: 12/12',
          alignmentStatus: 'exact',
          confidence: 1
        }
      ],
      verification: {
        totalClaims: 1,
        groundedCount: 1,
        exactCount: 1,
        fuzzyCount: 0,
        ungroundedCount: 0,
        groundingRate: 1,
        schemaValid: true,
        verdict: 'verified',
        ungroundedTexts: []
      },
      modelUsed: null,
      createdAt: 100,
      updatedAt: 100,
      expiresAt: null
    }

    const subDelegation = makeDelegation({
      delegationId: 'del-sub-art',
      issuerBotId: chief.id,
      assigneeBotId: engineer.id,
      assigneeSessionId: 'sess-eng-del-1',
      resultJson: JSON.stringify({ artifactIds: ['art_sub_001'] })
    })

    const runtime = {
      bots: { list: () => [chief, engineer, peer] },
      pelagoOrg: {
        listDepartments: vi.fn(async () => []),
        listDelegations: vi.fn(async () => [subDelegation]),
        findDelegationsForArtifact: vi.fn(async () => [subDelegation])
      },
      pelagoArtifacts: {
        get: vi.fn(async (id: string) => (id === 'art_sub_001' ? artifact : null)),
        checkSourceFreshness: vi.fn(async () => [{ sourceIndex: 0, fresh: true }])
      }
    } as unknown as Parameters<typeof inspectCollabArtifacts>[0]

    // Chief (org ancestor) can verify subordinate's artifact, but foreign absolutePath is stripped.
    const verified = await inspectCollabArtifacts(runtime, chief, chief.chatSessionId!, {
      action: 'verify',
      artifactId: 'art_sub_001'
    })
    expect(verified.verified).toBe(true)
    const artObj = verified.artifact as { sources: Record<string, unknown>[]; claims: unknown[] }
    expect(artObj.sources[0]!.absolutePath).toBeUndefined()
    expect(artObj.claims).toHaveLength(1)

    // Unrelated peer bot is denied.
    await expect(
      inspectCollabArtifacts(runtime, peer, peer.chatSessionId!, {
        action: 'get',
        artifactId: 'art_sub_001'
      })
    ).rejects.toThrow(/not authorized/i)
  })

  it('rolls up child code branches, deliverables & verified artifacts into Chief root & Home Briefing Card while ignoring failed/rejected children', async () => {
    const chief = makeBot('chief', '总裁助理', 'chief')
    const eng = makeBot('eng', '研发工程师', 'member', 'chief')
    const validCode = makeCodeDelivery()
    const failedCode = makeCodeDelivery({
      worktreeId: 'wt-failed-attempt',
      branch: 'feat/broken-attempt',
      addedLines: 999
    })

    const rootDel = makeDelegation({
      delegationId: 'del-root',
      issuerBotId: null,
      assigneeBotId: chief.id,
      status: 'submitted',
      summary: '已完成汇率换算模块改造并通过全部单测。',
      resultJson: JSON.stringify({ deliverablePaths: ['D:/shared/summary.md'] })
    })
    const goodChild = makeDelegation({
      delegationId: 'del-child-ok',
      parentDelegationId: 'del-root',
      issuerBotId: chief.id,
      assigneeBotId: eng.id,
      status: 'accepted',
      settledAt: 500,
      resultJson: JSON.stringify({
        codeDelivery: validCode,
        deliverablePaths: ['D:/shared/fx-notes.md'],
        artifactIds: ['art_fx_01'],
        verification: { verdict: 'verified', groundedCount: 3, totalClaims: 3 }
      })
    })
    const failedChild = makeDelegation({
      delegationId: 'del-child-failed',
      parentDelegationId: 'del-root',
      issuerBotId: chief.id,
      assigneeBotId: eng.id,
      status: 'failed',
      settledAt: 600,
      resultJson: JSON.stringify({
        codeDelivery: failedCode,
        artifactIds: ['art_broken_99']
      })
    })

    const allRows = [rootDel, goodChild, failedChild]
    const store = {
      getDelegation: vi.fn(async (id: string) => allRows.find((r) => r.delegationId === id) ?? null),
      listDelegations: vi.fn(async (opts?: { parentDelegationId?: string }) =>
        opts?.parentDelegationId
          ? allRows.filter((r) => r.parentDelegationId === opts.parentDelegationId)
          : allRows
      )
    } as unknown as PelagoOrgRemote

    const artifactSummary: PelagoVerifiedArtifactSummary = {
      artifactId: 'art_fx_01',
      schemaVersion: 1,
      title: 'FX Verification',
      description: null,
      producerKind: 'pelago_direct',
      producerBotId: eng.id,
      sessionId: eng.chatSessionId,
      taskId: null,
      contextId: null,
      worktreeId: null,
      sourceLabels: ['fx.test.ts'],
      spanCount: 3,
      verification: {
        totalClaims: 3,
        groundedCount: 3,
        exactCount: 3,
        fuzzyCount: 0,
        ungroundedCount: 0,
        groundingRate: 1,
        schemaValid: true,
        verdict: 'verified',
        ungroundedTexts: []
      },
      modelUsed: null,
      createdAt: 400,
      updatedAt: 400,
      expiresAt: null
    }

    const rolledPayload = await applySubtreeDeliverableRollupToResult({
      store,
      delegationId: 'del-root',
      ownResult: { deliverablePaths: ['D:/shared/summary.md'] },
      getArtifactSummaries: async () => [artifactSummary]
    })
    expect((rolledPayload?.codeDelivery as PelagoCodeDeliverySummary)?.worktreeId).toBe('wt-eng-1')
    const codeDeliveries = rolledPayload?.codeDeliveries as PelagoCodeDeliverySummary[] | undefined
    expect(codeDeliveries?.map((c) => c.worktreeId)).toEqual([
      'wt-eng-1'
    ])
    expect(rolledPayload?.artifactIds).toEqual(['art_fx_01'])
    expect((rolledPayload?.verification as { verdict: string })?.verdict).toBe('verified')

    const upserted: ZtcCardUpsertInput[] = []
    await syncOwnerDelegationBriefingCard(
      {
        store,
        bots: [chief, eng],
        upsertCard: async (payload) => {
          upserted.push(payload)
        },
        uiLanguage: 'zh'
      },
      rootDel
    )
    expect(upserted).toHaveLength(1)
    const card = upserted[0]!
    expect(card.actions?.map((a) => a.kind)).toEqual([
      'review_worktree',
      'delegation_decision',
      'delegation_decision',
      'ask_bot'
    ])
    expect(card.actions?.[0]).toMatchObject({
      kind: 'review_worktree',
      worktreeId: 'wt-eng-1',
      branch: 'feat/currency-fix'
    })
    expect(card.evidence?.artifactId).toBe('art_fx_01')

    // Reworking root clears stale review_worktree & evidence until Rev 2 completes
    const reworkingRoot = { ...rootDel, status: 'rejected' as const, revisionCount: 1, feedback: '补充测试' }
    allRows[0] = reworkingRoot
    await syncOwnerDelegationBriefingCard(
      {
        store,
        bots: [chief, eng],
        upsertCard: async (payload) => {
          upserted.push(payload)
        },
        uiLanguage: 'zh'
      },
      reworkingRoot
    )
    const reworkCard = upserted[1]!
    expect(reworkCard.actions?.some((a) => a.kind === 'review_worktree')).toBe(false)
    expect(reworkCard.evidence).toBeNull()

    // Pure rollup excludes failed child AND filters out stale Rev 1 children when revisionStartedAt is set
    const pureRolled = rollupSubtreeDeliverables(
      { artifactIds: [], deliverablePaths: [], fullReportPath: null, codeDelivery: null, codeDeliveries: [] },
      [goodChild, failedChild]
    )
    expect(pureRolled.codeDeliveries).toHaveLength(1)
    expect(pureRolled.artifactIds).toEqual(['art_fx_01'])

    const rev2Rolled = rollupSubtreeDeliverables(
      { artifactIds: [], deliverablePaths: [], fullReportPath: null, codeDelivery: null, codeDeliveries: [] },
      [goodChild, failedChild],
      { revisionStartedAt: 550 }
    )
    expect(rev2Rolled.codeDeliveries).toHaveLength(0)
    expect(rev2Rolled.artifactIds).toEqual([])
  })

  it('allows Chief to attach subordinate verified artifacts in enrichDelegationReportResult when acting for owner', async () => {
    const chief = makeBot('chief', 'Chief', 'chief')
    const eng = makeBot('eng', 'Engineer', 'member', 'chief')
    const rootDel = makeDelegation({ delegationId: 'del-root', assigneeBotId: chief.id })

    const summary: PelagoVerifiedArtifactSummary = {
      artifactId: 'art_eng_42',
      schemaVersion: 1,
      title: 'Engineer Report',
      description: null,
      producerKind: 'pelago_direct',
      producerBotId: eng.id,
      sessionId: eng.chatSessionId,
      taskId: null,
      contextId: null,
      worktreeId: null,
      sourceLabels: ['spec.md'],
      spanCount: 2,
      verification: {
        totalClaims: 2,
        groundedCount: 2,
        exactCount: 2,
        fuzzyCount: 0,
        ungroundedCount: 0,
        groundingRate: 1,
        schemaValid: true,
        verdict: 'verified',
        ungroundedTexts: []
      },
      modelUsed: null,
      createdAt: 100,
      updatedAt: 100,
      expiresAt: null
    }

    const engDelegation = makeDelegation({
      delegationId: 'del-eng-42',
      parentDelegationId: 'del-root',
      issuerBotId: chief.id,
      assigneeBotId: eng.id,
      assigneeSessionId: 'sess-eng-del-42',
      resultJson: JSON.stringify({ artifactIds: ['art_eng_42'] })
    })

    const runtime = {
      bots: { list: () => [chief, eng] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      pelagoOrg: {
        store: () => ({
          getDelegation: vi.fn(async () => rootDel),
          findActiveDelegationBySession: vi.fn(async () => rootDel)
        }),
        listDepartments: vi.fn(async () => []),
        listDelegations: vi.fn(async () => [rootDel, engDelegation]),
        findDelegationsForArtifact: vi.fn(async () => [engDelegation])
      },
      pelagoArtifacts: {
        getManySummaries: vi.fn(async () => [summary])
      },
      getExternalConversationSeam: () => ({
        replyTarget: () => null,
        findBySessionId: () => null
      }),
      ensureStructuredAgentSessionHost: async () => ({
        journalReads: async () => ({
          readSlice: async () => ({ items: [] })
        })
      }),
      getOrchestrationDb: () => ({
        getBotConversationActsFor: () => ({
          actsFor: [{ kind: 'owner' }]
        }),
        getBotRequest: () => undefined,
        getDispatchContextByAssigneeSession: () => null
      }),
      getSessionById: () => ({ id: chief.chatSessionId })
    } as unknown as Parameters<typeof enrichDelegationReportResult>[0]['runtime']

    setStructuredAgentSessionHost({
      deps: {},
      journalReads: async () => ({
        operationWindow: async () => ({
          snapshot: { items: [], submissions: [] },
          complete: true
        })
      })
    } as never)
    try {
      const turnFor = await botTurnFor(runtime, chief.chatSessionId!, {
        verifiedSessionId: chief.chatSessionId!
      })
      expect(turnFor).toBe('owner')
      const canRead = await canBotReadArtifact({
        runtime,
        callerBot: chief,
        verifiedSessionId: chief.chatSessionId!,
        actsForOwner: true,
        artifact: summary,
        allowWarRoom: false
      })
      expect(canRead).toBe(true)
      const enriched = await enrichDelegationReportResult({
        runtime,
        callerBot: chief,
        verifiedSessionId: chief.chatSessionId!,
        delegationId: 'del-root',
        artifactIds: ['art_eng_42']
      })
      expect(enriched?.artifactIds).toEqual(['art_eng_42'])
      expect((enriched?.verification as { verdict: string })?.verdict).toBe('verified')
    } finally {
      setStructuredAgentSessionHost(null)
    }
  })
})
