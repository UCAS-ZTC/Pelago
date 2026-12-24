import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  executeLocalBranchMerge,
  previewLocalBranchMerge
} from '../git/branches/local-branch-merge'
import { GIT_BRANCH_METHODS } from '../runtime/rpc/methods/source-control/git/git-branch-methods'
import { ZTC_BOTS_CARDS_METHODS } from '../runtime/rpc/methods/ztc-bots-cards'
import { inspectCollabCodeBranch } from './pelago-direct-collab-dev-inspect'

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

describe('R3-1 Local Branch Merge, RPC Caller Guard & Diff Redaction', () => {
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
