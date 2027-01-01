// Regression tests for the 5 R3-1 hardening items (#9, #10, #11, #12, #16).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { PelagoCodeDeliverySummary } from '../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import { botRulesSections } from '../bots/bot-preamble'
import { buildPelagoOrgRosterSection } from '../bots/ztc-shared/pelago-org-preamble'
import { syncDelegationsAfterLocalWorktreeLifecycle } from '../bots/pelago-org/pelago-code-delivery-merge-sync'
import { collectCodeDeliveriesForSession } from '../bots/pelago-org/pelago-code-delivery-summary'
import { buildBriefingActions } from '../bots/pelago-org/pelago-delegation-briefing-copy'
import { rollupSubtreeDeliverables } from '../bots/pelago-org/pelago-delegation-rollup'
import { executeLocalBranchMerge } from '../git/branches/local-branch-merge'
import { selectDirectCollabToolsForSession } from './pelago-direct-collab-tool-defs'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const tempDirs: string[] = []
function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeBot(id: string, name: string, role: 'chief' | 'member' = 'member'): Bot {
  return {
    id,
    name,
    agent: 'pelago-direct',
    folder: id,
    folderWorkspaceId: `folder:${id}`,
    chatSessionId: `orca:sess:${id}`,
    org: { role }
  } as Bot
}

function makeDelegation(partial: Partial<PelagoDelegationRecord>): PelagoDelegationRecord {
  return {
    delegationId: partial.delegationId ?? 'D-1',
    batchId: null,
    expectedCount: null,
    parentDelegationId: null,
    issuerBotId: null,
    issuerSessionId: null,
    assigneeBotId: 'chief',
    assigneeSessionId: 'orca:sess:chief',
    title: 'Implement feature',
    body: 'body',
    acceptanceCriteria: null,
    notifyPolicy: 'each',
    grantScopes: [],
    status: 'submitted',
    depth: 1,
    revisionCount: 0,
    maxRevisions: 2,
    timeoutMs: 60_000,
    autoCaptured: false,
    summary: 'Done',
    resultJson: null,
    feedback: null,
    lastError: null,
    stallNotifiedAt: null,
    createdAt: 1000,
    updatedAt: 2000,
    lastActivityAt: 2000,
    settledAt: 2000,
    revisionStartedAt: null,
    ...partial
  }
}

describe('R3-1 Hardening #9: Remove contradictory CLI code-dispatch prompts for pelago-direct', () => {
  it('uses native workspace_list / code_task_start rules for pelago-direct and omits CLI worker-start recipes', async () => {
    const directSections = botRulesSections('pelago-direct', false)
    // Category (b) git-repo coding rules live at the tail of `## Rules` for Prompt Cache stability.
    expect(directSections.rules).toContain('workspace_list')
    expect(directSections.rules).toContain('code_task_start')
    expect(directSections.rules).toContain('--reference employee-coding')
    expect(directSections.block).not.toContain('Projects: `pelago repo list`')
    expect(directSections.rules).not.toContain('orchestration worker-start --worktree new-child')

    // Flat team preamble also passes native collab flag for pelago-direct
    const solo = makeBot('b1', 'Engineer', 'member')
    solo.org = undefined
    const roster = await buildPelagoOrgRosterSection({
      selfBotId: solo.id,
      sessionAgent: 'pelago-direct',
      allBots: [solo],
      departments: [],
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    expect(roster).toContain('code_task_start')
    expect(roster).not.toContain('orchestration worker-start')
  })
})

describe('R3-1 Hardening #10: Mode C (approval) governance gate on code_task_start', () => {
  it('queues an owner governance proposal under Mode C and passes under Mode A/B', () => {
    const baseInput = {
      toolName: 'code_task_start',
      args: { repo: 'demo-app', base_branch: 'develop', title: 'Add VAT helper', spec: 'Implement VAT calculation' },
      permissionMode: 'full-access' as const,
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: false
    }
    const modeC = classifyExecutionGovernanceGate({ ...baseInput, governancePolicy: 'approval' })
    expect(modeC.mode).toBe('governance_proposal')
    if (modeC.mode === 'governance_proposal') {
      expect(modeC.summary).toContain('demo-app')
      expect(modeC.preview).toContain('base_branch: develop')
    }
    expect(classifyExecutionGovernanceGate({ ...baseInput, governancePolicy: 'balanced' }).mode).toBe('pass')
    expect(classifyExecutionGovernanceGate({ ...baseInput, governancePolicy: 'autonomous' }).mode).toBe('pass')
    expect(
      classifyExecutionGovernanceGate({ ...baseInput, governancePolicy: 'balanced', actsForOwner: false }).mode
    ).toBe('deny')
  })
})

describe('R3-1 Hardening #11 & #16: Multi-branch collection, accepted priority, and post-merge Briefing sync', () => {
  it('collects ALL completed worker branches for a session using worktree.baseRef and syncs merged status to briefing cards', async () => {
    const repoDir = makeDir('pelago-multi-wt-repo-')
    git(repoDir, ['init', '-b', 'develop'])
    git(repoDir, ['config', 'user.name', 'Test'])
    git(repoDir, ['config', 'user.email', 'test@example.com'])
    writeFileSync(join(repoDir, 'base.txt'), 'base\n', 'utf8')
    git(repoDir, ['add', 'base.txt'])
    git(repoDir, ['commit', '-m', 'init'])

    const wt1 = join(makeDir('pelago-wt1-'), 'branch1')
    const wt2 = join(makeDir('pelago-wt2-'), 'branch2')
    git(repoDir, ['worktree', 'add', '-b', 'feat/api', wt1, 'develop'])
    git(repoDir, ['worktree', 'add', '-b', 'feat/ui', wt2, 'develop'])
    writeFileSync(join(wt1, 'api.ts'), 'export const api = 1\n', 'utf8')
    writeFileSync(join(wt2, 'ui.ts'), 'export const ui = 2\n', 'utf8')

    const runtime = {
      getExistingOrchestrationDb: () => ({
        listDispatchLinksCreatedByAny: () => [
          { id: 'd1', worktreeId: 'wt-1', assigneeOrcaSessionId: 's-w1', status: 'completed', lastFailure: null, at: 100 },
          { id: 'd2', worktreeId: 'wt-2', assigneeOrcaSessionId: 's-w2', status: 'completed', lastFailure: null, at: 200 }
        ]
      }),
      showManagedWorktree: async (sel: string) => {
        if (sel === 'id:wt-1') { return { id: 'wt-1', repoId: 'r1', path: wt1, baseRef: 'develop', isMainWorktree: false } }
        if (sel === 'id:wt-2') { return { id: 'wt-2', repoId: 'r1', path: wt2, baseRef: 'develop', isMainWorktree: false } }
        return null
      },
      requireStore: () => ({ getRepos: () => [{ id: 'r1', displayName: 'demo', worktreeBaseRef: 'main' }] }),
      bots: { list: () => [] }
    } as unknown as Parameters<typeof collectCodeDeliveriesForSession>[0]

    const all = await collectCodeDeliveriesForSession(runtime, 'orca:sess:chief')
    expect(all.length).toBe(2)
    expect(all.map((d) => d.branch).sort()).toEqual(['feat/api', 'feat/ui'])
    expect(all.every((d) => d.baseRef === 'develop')).toBe(true)

    // Multi-branch briefing actions expose BOTH unmerged branches; once one merges, only unmerged stays!
    const root = makeDelegation({ delegationId: 'D-root', resultJson: JSON.stringify({ codeDelivery: all[0], codeDeliveries: all }) })
    const beforeActions = buildBriefingActions({
      root,
      assigneeName: 'Chief',
      safeTitle: root.title,
      codeDeliveries: all,
      locale: 'zh',
      scrub: (s) => s
    })
    expect(beforeActions.filter((a) => a.kind === 'review_worktree').length).toBe(2)

    // Simulate post-merge lifecycle sync
    let savedResultJson = root.resultJson
    const upsertedCards: Record<string, unknown>[] = []
    const notifyBotsChanged = vi.fn()
    const chief = makeBot('chief', 'Chief', 'chief')
    const syncStore = {
      getDelegation: async () => ({ ...root, resultJson: savedResultJson }),
      listDelegations: async () => [],
      updateDelegation: async (_id: string, patch: { resultJson?: string }) => {
        if (patch.resultJson) { savedResultJson = patch.resultJson }
        return { ...root, resultJson: savedResultJson }
      }
    }
    const syncRuntime = {
      pelagoOrg: {
        listDelegations: async () => [{ ...root, resultJson: savedResultJson }],
        store: () => syncStore
      },
      bots: { list: () => [chief] },
      botCards: {
        upsert: async (card: Record<string, unknown>) => { upsertedCards.push(card) },
        remove: async () => undefined
      },
      pelagoArtifacts: { getManySummaries: async () => [] },
      notifyBotsChanged
    } as unknown as Parameters<typeof syncDelegationsAfterLocalWorktreeLifecycle>[0]

    const updated = await syncDelegationsAfterLocalWorktreeLifecycle(syncRuntime, {
      kind: 'merged',
      worktreeId: 'wt-1',
      targetBranch: 'develop',
      mergedCommitSha: 'abc1234'
    })
    expect(updated).toBe(1)
    expect(notifyBotsChanged).toHaveBeenCalledWith({ kinds: ['org'] })
    expect(upsertedCards.length).toBe(1)
    const remainingReviews = ((upsertedCards[0]?.actions ?? []) as { kind: string; worktreeId?: string }[]).filter(
      (a) => a.kind === 'review_worktree'
    )
    expect(remainingReviews.map((a) => a.worktreeId)).toEqual(['wt-2'])

    // Accepted children are prioritized ahead of merely submitted children during rollup
    const cdAcc: PelagoCodeDeliverySummary = {
      worktreeId: 'wt-acc', branch: 'feat/accepted', changedFileCount: 1, addedLines: 5, removedLines: 0, files: [], checks: [], collectedAt: new Date().toISOString()
    }
    const cdSub: PelagoCodeDeliverySummary = {
      worktreeId: 'wt-sub', branch: 'feat/submitted', changedFileCount: 1, addedLines: 3, removedLines: 0, files: [], checks: [], collectedAt: new Date().toISOString()
    }
    const rolled = rollupSubtreeDeliverables(
      { artifactIds: [], deliverablePaths: [], fullReportPath: null, codeDelivery: null, codeDeliveries: [] },
      [
        makeDelegation({ delegationId: 'D-sub', status: 'submitted', settledAt: 5000, resultJson: JSON.stringify({ codeDelivery: cdSub, codeDeliveries: [cdSub] }) }),
        makeDelegation({ delegationId: 'D-acc', status: 'accepted', settledAt: 4000, resultJson: JSON.stringify({ codeDelivery: cdAcc, codeDeliveries: [cdAcc] }) })
      ]
    )
    expect(rolled.codeDeliveries[0]?.worktreeId).toBe('wt-acc')
  })
})

describe('R3-1 Hardening #12: keepTargetCheckedOut merge switch & SOP pipeline persona dev tools', () => {
  it('keeps main checkout on targetBranch when keepTargetCheckedOut is true', async () => {
    const repoDir = makeDir('pelago-merge-keep-target-')
    git(repoDir, ['init', '-b', 'master'])
    git(repoDir, ['config', 'user.name', 'Test'])
    git(repoDir, ['config', 'user.email', 'test@example.com'])
    writeFileSync(join(repoDir, 'a.txt'), 'init\n', 'utf8')
    git(repoDir, ['add', 'a.txt'])
    git(repoDir, ['commit', '-m', 'init'])
    // Put main checkout on another branch `wip/other`
    git(repoDir, ['checkout', '-b', 'wip/other'])

    const featWt = join(makeDir('pelago-feat-wt-'), 'feat')
    git(repoDir, ['worktree', 'add', '-b', 'feat/hello', featWt, 'master'])
    writeFileSync(join(featWt, 'hello.txt'), 'world\n', 'utf8')
    git(featWt, ['add', 'hello.txt'])
    git(featWt, ['commit', '-m', 'feat: hello'])

    const res = await executeLocalBranchMerge({
      worktreeId: 'wt-feat',
      worktreePath: featWt,
      repoPath: repoDir,
      isMainWorktree: false,
      targetBranch: 'master',
      keepTargetCheckedOut: true
    })
    expect(res.ok).toBe(true)
    expect(res.merged).toBe(true)
    expect(git(repoDir, ['symbolic-ref', '--short', 'HEAD'])).toBe('master')
  })

  it('exposes the 4 native dev & evidence tools to workspace-bound SOP pipeline persona sessions while blocking org mutations', () => {
    const eng = makeBot('eng', 'Engineer', 'member')
    const tools = selectDirectCollabToolsForSession({
      bot: eng,
      isBotHomeSession: false,
      hasBoundPersona: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default'
    })
    expect(tools.map((t) => t.name).sort()).toEqual([
      'a2a_delegate',
      'a2a_list_peers',
      'approval_request',
      'artifact_inspect',
      'code_branch_inspect',
      'code_task_start',
      'model_runs',
      'model_stop',
      'workspace_list'
    ])

    // Tool policy allows dev tools in persona sessions, denies org tools
    expect(
      classifyDirectToolPolicy('code_task_start', {}, {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        isBotSession: false,
        hasBoundPersona: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy('delegation_dispatch', {}, {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        isBotSession: false,
        hasBoundPersona: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('deny')
  })
})
