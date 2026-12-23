import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { PelagoCodeDeliverySummary } from '../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoVerifiedArtifact,
  PelagoVerifiedArtifactSummary
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ZtcCardUpsertInput } from '../bots/ztc-cards/ztc-cards-store'
import { botTurnFor } from '../bots/bot-turn-for'
import { canBotReadArtifact } from '../bots/pelago-artifacts/pelago-artifact-access'
import { syncOwnerDelegationBriefingCard } from '../bots/pelago-org/pelago-delegation-briefing-card'
import { enrichDelegationReportResult } from '../bots/pelago-org/pelago-delegation-report-enrichment'
import {
  applySubtreeDeliverableRollupToResult,
  rollupSubtreeDeliverables
} from '../bots/pelago-org/pelago-delegation-rollup'
import type { PelagoOrgRemote } from '../bots/pelago-org/pelago-org-ops'
import {
  executeLocalBranchMerge,
  previewLocalBranchMerge
} from '../git/branches/local-branch-merge'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { GIT_BRANCH_METHODS } from '../runtime/rpc/methods/source-control/git/git-branch-methods'
import { ZTC_BOTS_CARDS_METHODS } from '../runtime/rpc/methods/ztc-bots-cards'
import { inspectCollabArtifacts } from './pelago-direct-collab-artifact-ops'
import { inspectCollabCodeBranch } from './pelago-direct-collab-dev-inspect'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import { PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS } from './pelago-direct-collab-tool-defs-dev'
import { selectDirectCollabToolsForSession } from './pelago-direct-collab-tool-defs'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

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

function makeTempGitRepo(): { repoDir: string; worktreeDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'pelago-r3-1-merge-'))
  tempDirs.push(root)
  const repoDir = join(root, 'repo')
  const worktreeDir = join(root, 'wt-feat')
  git(root, ['init', '-b', 'main', repoDir])
  git(repoDir, ['config', 'user.email', 'test@pelago.local'])
  git(repoDir, ['config', 'user.name', 'Pelago Test'])
  writeFileSync(join(repoDir, 'math.js'), 'export const add = (a, b) => a + b\n', 'utf8')
  writeFileSync(join(repoDir, 'README.md'), '# Demo\n', 'utf8')
  git(repoDir, ['add', '.'])
  git(repoDir, ['commit', '-m', 'chore: initial commit'])
  git(repoDir, ['worktree', 'add', '-b', 'feat/mul', worktreeDir, 'main'])
  return { repoDir, worktreeDir }
}

describe('R3-1 Native Dev & Artifact Tools, Subtree Rollup & Local Branch Merge', () => {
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
    const artObj = verified.artifact as { sources: Array<Record<string, unknown>>; claims: unknown[] }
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
    expect((rolledPayload?.codeDeliveries as PelagoCodeDeliverySummary[]).map((c) => c.worktreeId)).toEqual([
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

  it('previews, conflict-checks, merges (--no-ff and --squash), and safely rejects dirty/conflicting local branches in real Git repos', async () => {
    const { repoDir, worktreeDir } = makeTempGitRepo()

    // 1. Add a clean commit on isolated branch feat/mul
    writeFileSync(
      join(worktreeDir, 'math.js'),
      'export const add = (a, b) => a + b\nexport const mul = (a, b) => a * b\n',
      'utf8'
    )
    git(worktreeDir, ['add', 'math.js'])
    git(worktreeDir, ['commit', '-m', 'feat: add mul helper'])

    const cleanPreview = await previewLocalBranchMerge({
      worktreeId: 'wt-feat',
      worktreePath: worktreeDir,
      repoPath: repoDir,
      isMainWorktree: false,
      worktreeBaseRef: 'main'
    })
    expect(cleanPreview.canMerge).toBe(true)
    expect(cleanPreview.sourceBranch).toBe('feat/mul')
    expect(cleanPreview.targetBranch).toBe('main')
    expect(cleanPreview.aheadCount).toBe(1)
    expect(cleanPreview.addedLines).toBe(1)
    expect(cleanPreview.hasConflicts).toBe(false)

    // 2. Dirty source checkout blocks preview & merge
    writeFileSync(join(worktreeDir, 'scratch.tmp'), 'dirty\n', 'utf8')
    const dirtyPreview = await previewLocalBranchMerge({
      worktreeId: 'wt-feat',
      worktreePath: worktreeDir,
      repoPath: repoDir,
      isMainWorktree: false
    })
    expect(dirtyPreview.canMerge).toBe(false)
    expect(dirtyPreview.blockedCode).toBe('source_dirty')
    rmSync(join(worktreeDir, 'scratch.tmp'))

    // 3. Execute clean --no-ff merge into main
    const mergeRes = await executeLocalBranchMerge({
      worktreeId: 'wt-feat',
      worktreePath: worktreeDir,
      repoPath: repoDir,
      isMainWorktree: false,
      strategy: 'merge'
    })
    expect(mergeRes.ok).toBe(true)
    expect(mergeRes.merged).toBe(true)
    expect(mergeRes.mergedCommitSha).toMatch(/^[0-9a-f]{40}$/i)
    expect(readFileSync(join(repoDir, 'math.js'), 'utf8')).toContain('export const mul')

    // 4. Create a conflicting branch and confirm non-mutating conflict detection + safe block
    const conflictWt = join(repoDir, '..', 'wt-conflict')
    git(repoDir, ['worktree', 'add', '-b', 'feat/conflict', conflictWt, 'main'])
    writeFileSync(join(conflictWt, 'math.js'), 'export const add = (a, b) => a + b + 1\n', 'utf8')
    git(conflictWt, ['add', 'math.js'])
    git(conflictWt, ['commit', '-m', 'feat: branch change'])

    writeFileSync(join(repoDir, 'math.js'), 'export const add = (a, b) => a + b + 2\n', 'utf8')
    git(repoDir, ['add', 'math.js'])
    git(repoDir, ['commit', '-m', 'feat: main conflicting change'])

    const mainHeadBefore = git(repoDir, ['rev-parse', 'HEAD'])
    const conflictPreview = await previewLocalBranchMerge({
      worktreeId: 'wt-conflict',
      worktreePath: conflictWt,
      repoPath: repoDir,
      isMainWorktree: false
    })
    expect(conflictPreview.canMerge).toBe(false)
    expect(conflictPreview.hasConflicts).toBe(true)
    expect(conflictPreview.blockedCode).toBe('merge_conflicts')
    expect(conflictPreview.conflictFiles).toContain('math.js')
    // Non-mutating check left main completely clean and at the same HEAD
    expect(git(repoDir, ['rev-parse', 'HEAD'])).toBe(mainHeadBefore)
    expect(git(repoDir, ['status', '--porcelain'])).toBe('')

    const blockedExec = await executeLocalBranchMerge({
      worktreeId: 'wt-conflict',
      worktreePath: conflictWt,
      repoPath: repoDir,
      isMainWorktree: false
    })
    expect(blockedExec.ok).toBe(false)
    expect(blockedExec.merged).toBe(false)
    expect(git(repoDir, ['status', '--porcelain'])).toBe('')

    // 5. Squash merge on a clean non-conflicting branch
    const squashWt = join(repoDir, '..', 'wt-squash')
    git(repoDir, ['worktree', 'add', '-b', 'feat/squash', squashWt, 'main'])
    writeFileSync(join(squashWt, 'sub.js'), 'export const sub = (a, b) => a - b\n', 'utf8')
    git(squashWt, ['add', 'sub.js'])
    git(squashWt, ['commit', '-m', 'feat: add sub'])

    const squashRes = await executeLocalBranchMerge({
      worktreeId: 'wt-squash',
      worktreePath: squashWt,
      repoPath: repoDir,
      isMainWorktree: false,
      strategy: 'squash'
    })
    expect(squashRes.ok).toBe(true)
    expect(squashRes.merged).toBe(true)
    expect(readFileSync(join(repoDir, 'sub.js'), 'utf8')).toContain('export const sub')
  })

  it('rejects agent callers from invoking git.mergeLocalBranch or forging briefing card governance actions', async () => {
    const mergeMethod = GIT_BRANCH_METHODS.find((m) => m.name === 'git.mergeLocalBranch')!
    const previewMethod = GIT_BRANCH_METHODS.find((m) => m.name === 'git.previewLocalBranchMerge')!
    await expect(
      mergeMethod.handler(
        { worktree: 'wt-feat', strategy: 'merge' },
        {
          runtime: {} as never,
          caller: { kind: 'local-cli' } as never
        } as never
      )
    ).rejects.toThrow(/human owner confirmation/i)

    // Paired remote device AND missing caller are BOTH rejected fail-closed on merge & preview
    await expect(
      mergeMethod.handler(
        { worktree: 'wt-feat', strategy: 'merge' },
        {
          runtime: {} as never,
          caller: { kind: 'paired-device', deviceId: 'dev-1' } as never
        } as never
      )
    ).rejects.toThrow(/human owner confirmation/i)

    await expect(
      previewMethod.handler(
        { worktree: 'wt-feat' },
        {
          runtime: {} as never,
          caller: undefined
        } as never
      )
    ).rejects.toThrow(/local desktop owner/i)

    const upsertCardMethod = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.upsert')!
    const chief = makeBot('chief', 'Chief', 'chief')
    const fakeRuntime = {
      bots: { list: () => [chief], assertEnabled: () => undefined },
      botCards: { upsert: vi.fn() }
    }

    await expect(
      upsertCardMethod.handler(
        {
          cardId: 'custom-card',
          ownerBotId: 'chief',
          title: 'Spoofed',
          blocks: [{ type: 'markdown', content: 'hi' }],
          actions: [
            {
              id: 'spoof-accept',
              label: 'Accept',
              kind: 'delegation_decision',
              delegationId: 'del-root',
              decision: 'accept'
            }
          ]
        } as never,
        {
          runtime: fakeRuntime as never,
          caller: { kind: 'local-cli' } as never
        } as never
      )
    ).rejects.toThrow(/cannot forge server-managed/i)

    // Forged actions hidden inside metrics/progress/table drillDown.actions are ALSO rejected
    await expect(
      upsertCardMethod.handler(
        {
          cardId: 'custom-card-drilldown',
          ownerBotId: 'chief',
          title: 'Spoofed Drilldown',
          blocks: [
            {
              type: 'metrics',
              items: [
                {
                  label: 'Revenue',
                  value: '100',
                  drillDown: {
                    title: 'Click me',
                    actions: [
                      {
                        id: 'sneaky-accept',
                        label: 'Details',
                        kind: 'delegation_decision',
                        delegationId: 'del-root',
                        decision: 'accept'
                      }
                    ]
                  }
                }
              ]
            }
          ]
        } as never,
        {
          runtime: fakeRuntime as never,
          caller: { kind: 'local-cli' } as never
        } as never
      )
    ).rejects.toThrow(/cannot forge server-managed/i)

    await expect(
      upsertCardMethod.handler(
        {
          cardId: 'custom-card-2',
          ownerBotId: 'chief',
          title: 'Spoofed Review',
          blocks: [{ type: 'markdown', content: 'hi' }],
          actions: [
            {
              id: 'spoof-review',
              label: 'Review',
              kind: 'review_worktree',
              worktreeId: 'wt-1'
            }
          ]
        } as never,
        {
          runtime: fakeRuntime as never,
          caller: { kind: 'local-cli' } as never
        } as never
      )
    ).rejects.toThrow(/cannot forge server-managed/i)
  })

  it('produces scrubbed diffPreview while redacting .env changes and rejecting unauthorized peer worktrees in inspectCollabCodeBranch', async () => {
    const { repoDir, worktreeDir } = makeTempGitRepo()
    writeFileSync(join(worktreeDir, 'math.js'), 'export const add = (a, b) => a + b + 10\n', 'utf8')
    writeFileSync(join(worktreeDir, '.env'), 'SECRET_TOKEN=super-secret-env-val\n', 'utf8')
    git(worktreeDir, ['add', 'math.js', '.env'])
    git(worktreeDir, ['commit', '-m', 'feat: update math and env'])

    const eng = makeBot('eng', 'Engineer', 'member', 'chief')
    const peer = makeBot('peer', 'Peer', 'member')
    const wtRecord = {
      id: 'wt-eng-1',
      repoId: 'repo-1',
      displayName: 'feat/mul',
      branch: 'feat/mul',
      path: worktreeDir,
      baseRef: 'main',
      isMainWorktree: false
    }
    const runtime = {
      bots: { list: () => [eng, peer] },
      listRepos: () => [{ id: 'repo-1', path: repoDir, displayName: 'demo' }],
      showManagedWorktree: vi.fn(async (selector: string) =>
        selector === 'id:wt-eng-1' ? wtRecord : null
      ),
      pelagoOrg: {
        listDelegations: vi.fn(async () => []),
        listDepartments: vi.fn(async () => [])
      },
      getOrchestrationDb: () => ({
        listDispatchLinksCreatedByAny: ({ orcaSessionIds }: { orcaSessionIds: string[] }) =>
          orcaSessionIds.includes(eng.chatSessionId!)
            ? [
                {
                  id: 'disp-1',
                  worktreeId: 'wt-eng-1',
                  assigneeOrcaSessionId: 'sess-worker-1',
                  at: Date.now()
                }
              ]
            : [],
        getWorkerDispatch: () => ({ state: 'completed', worktree_id: 'wt-eng-1' })
      })
    } as unknown as Parameters<typeof inspectCollabCodeBranch>[0]

    // Authorized creator gets real scrubbed diffPreview for math.js with .env redacted
    const res = await inspectCollabCodeBranch(runtime, eng, eng.chatSessionId!, {
      worktreeId: 'wt-eng-1',
      includeDiffPreview: true,
      maxDiffChars: 4000
    })
    expect(res.found).toBe(true)
    expect(String(res.diffPreview)).toContain('a + b + 10')
    expect(String(res.diffPreview)).toContain('Redacted 1 sensitive file diff')
    expect(String(res.diffPreview)).not.toContain('super-secret-env-val')

    // Unrelated peer bot is denied
    await expect(
      inspectCollabCodeBranch(runtime, peer, peer.chatSessionId!, {
        worktreeId: 'wt-eng-1',
        includeDiffPreview: true
      })
    ).rejects.toThrow(/not authorized/i)
  })
})
