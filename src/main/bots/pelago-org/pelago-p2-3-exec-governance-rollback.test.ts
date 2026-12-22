// Comprehensive unit & integration tests for P2-3: execution-layer governance Mode A/B/C, real file/git rollback & IM irreversibility warnings.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  classifyExecutionGovernanceGate,
  isStrictReadOnlyShellCommand
} from '../../pelago-direct/pelago-direct-governance-policy'
import { resolveSandboxedWritePath } from '../../pelago-direct/pelago-direct-path-sandbox'
import { buildGovernanceProposalCard } from '../../im-bridge/im-bridge-prompt-cards'
import {
  clearExecutionApprovalWaitersForTests,
  hasPendingExecutionApprovalForSession,
  registerExecutionApprovalWaiter,
  resolveExecutionApprovalWaiter
} from './pelago-exec-approval-registry'
import {
  capturePostMutationFileState,
  capturePreMutationFileSnapshot,
  restoreFileFromAuditSnapshot
} from './pelago-exec-snapshot-store'
import {
  capturePostGitCommitAnchor,
  capturePreGitCommitAnchor,
  rollbackGitCommitAudit
} from './pelago-exec-git-rollback'
import { rollbackPelagoAuditRecordWithDetail } from './pelago-governance-rollback'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'

let tempRoot = ''

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'pelago-p2-3-test-'))
  clearExecutionApprovalWaitersForTests()
})

afterEach(() => {
  clearExecutionApprovalWaitersForTests()
  vi.restoreAllMocks()
  if (tempRoot) {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})

describe('P2-3 execution-layer governance classifier & sandbox hardening', () => {
  it('enforces Mode C (strict) across file writes, shell commands, and MCP tools even under full-access & readOnlyHint', () => {
    const mcpMeta = {
      qualifiedName: 'mcp__github__create_issue',
      serverName: 'github',
      rawToolName: 'create_issue',
      displayToolName: 'create_issue',
      serverDigest: 'abc123',
      readOnlyHint: true,
      destructiveHint: false,
      irTool: { name: 'mcp__github__create_issue', description: '', parameters: {} }
    } as never

    const writeGate = classifyExecutionGovernanceGate({
      toolName: 'write_file',
      args: { path: 'deliverables/spec.md', content: 'hello' },
      governancePolicy: 'approval',
      permissionMode: 'full-access',
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: true
    })
    expect(writeGate.mode).toBe('governance_proposal')
    if (writeGate.mode === 'governance_proposal') {
      expect(writeGate.action).toBe('exec.file_write')
      expect(writeGate.irreversible).toBe(false)
    }

    const shellGate = classifyExecutionGovernanceGate({
      toolName: 'run_shell',
      args: { command: 'npm test' },
      governancePolicy: 'approval',
      permissionMode: 'full-access',
      isCompanyBot: true,
      isStructuredWorkerSession: true,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: false
    })
    expect(shellGate.mode).toBe('governance_proposal')
    if (shellGate.mode === 'governance_proposal') {
      expect(shellGate.action).toBe('exec.shell')
      expect(shellGate.irreversible).toBe(true)
    }

    const mcpGate = classifyExecutionGovernanceGate({
      toolName: 'mcp__github__create_issue',
      args: { title: 'Test' },
      governancePolicy: 'approval',
      permissionMode: 'full-access',
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: false,
      mcpMeta
    })
    expect(mcpGate.mode).toBe('governance_proposal')
    if (mcpGate.mode === 'governance_proposal') {
      expect(mcpGate.action).toBe('exec.mcp_tool')
      expect(mcpGate.irreversible).toBe(true)
    }
  })

  it('fails closed on external untrusted triggers (!actsForOwner) and keeps Engineering Mode unobstructed', () => {
    const untrusted = classifyExecutionGovernanceGate({
      toolName: 'write_file',
      args: { path: 'notes.md', content: 'pwned' },
      governancePolicy: 'autonomous',
      permissionMode: 'full-access',
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      actsForOwner: false,
      isAuthorizedSharedDeliverableWrite: false
    })
    expect(untrusted.mode).toBe('deny')

    const engMode = classifyExecutionGovernanceGate({
      toolName: 'run_shell',
      args: { command: 'npm run build' },
      governancePolicy: 'approval',
      permissionMode: 'ask',
      isCompanyBot: false,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: false
    })
    expect(engMode.mode).toBe('pass')
  })

  it('rejects shell chaining/redirects/subshells/traversal in read-only classifier, blocks .git pointer writes, and flags git commit --amend as irreversible', async () => {
    expect(isStrictReadOnlyShellCommand('git status')).toBe(true)
    expect(isStrictReadOnlyShellCommand('git status; rm -rf .')).toBe(false)
    expect(isStrictReadOnlyShellCommand('cat README.md > /tmp/out')).toBe(false)
    expect(isStrictReadOnlyShellCommand('ls $(whoami)')).toBe(false)
    expect(isStrictReadOnlyShellCommand('cat ../../.env')).toBe(false)
    expect(isStrictReadOnlyShellCommand('git -C .. status')).toBe(false)

    // `git commit --amend` rewrites history and must NEVER be classified as reversible `exec.git_commit`
    const amendGate = classifyExecutionGovernanceGate({
      toolName: 'run_shell',
      args: { command: 'git commit --amend -m "rewrite"' },
      governancePolicy: 'approval',
      permissionMode: 'full-access',
      isCompanyBot: true,
      isStructuredWorkerSession: true,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: false
    })
    expect(amendGate.mode).toBe('governance_proposal')
    if (amendGate.mode === 'governance_proposal') {
      expect(amendGate.action).toBe('exec.shell')
      expect(amendGate.irreversible).toBe(true)
    }

    // Worktree `.git` pointer file & `.git/hooks/*` writes must both be denied by sandbox
    writeFileSync(join(tempRoot, '.git'), 'gitdir: ../real/.git/worktrees/wt1\n', 'utf8')
    await expect(resolveSandboxedWritePath(tempRoot, '.git')).rejects.toThrow(/protected git/i)

    const repoWithDir = join(tempRoot, 'repo-with-git-dir')
    mkdirSync(join(repoWithDir, '.git', 'hooks'), { recursive: true })
    await expect(
      resolveSandboxedWritePath(repoWithDir, '.git/hooks/pre-commit')
    ).rejects.toThrow(/protected git/i)
    await expect(resolveSandboxedWritePath(repoWithDir, '.git/config')).rejects.toThrow(
      /protected git/i
    )
  })
})

describe('P2-3 execution approval registry & IM irreversibility cards', () => {
  it('suspends waiting session, reports pending state for watchdog safety, and wakes on Founder decision', async () => {
    const waiter = registerExecutionApprovalWaiter({
      proposalId: 'P-exec1234',
      sessionId: 'sess-1',
      botId: 'bot-1',
      delegationId: 'D-1',
      action: 'exec.file_write',
      fingerprint: 'fp-abc'
    })
    expect(hasPendingExecutionApprovalForSession('sess-1')).toBe(true)
    expect(resolveExecutionApprovalWaiter('P-exec1234', { approved: true, note: 'LGTM' })).toBe(
      true
    )
    const decision = await waiter.promise
    expect(decision).toEqual({ approved: true, note: 'LGTM' })
    expect(hasPendingExecutionApprovalForSession('sess-1')).toBe(false)
  })

  it('renders red IM Bridge card with irreversibility callout for exec.shell proposals', () => {
    const card = buildGovernanceProposalCard({
      proposal: {
        proposalId: 'P-99887766',
        actorBotId: 'bot-1',
        actorBotName: 'Engineer',
        authorizedByBotId: null,
        delegationId: null,
        action: 'exec.shell',
        targetId: 'npm run deploy',
        summary: 'Run terminal command: npm run deploy',
        reason: 'Terminal commands cannot be auto-rolled back',
        payloadJson: JSON.stringify({
          kind: 'exec_approval',
          command: 'npm run deploy',
          irreversible: true
        }),
        status: 'pending',
        decisionNote: null,
        createdAt: Date.now(),
        decidedAt: null
      },
      secrets: []
    })
    expect(card.template).toBe('red')
    expect(card.title).toContain('Irreversible')
    expect(card.markdown).toContain('cannot be automatically rolled back')
    expect(card.markdown).toContain('npm run deploy')
  })

  it('escapes triple-backtick markdown breakout and shows truncation warning on IM cards', () => {
    const card = buildGovernanceProposalCard({
      proposal: {
        proposalId: 'P-esc12345',
        actorBotId: 'bot-1',
        actorBotName: 'Engineer',
        authorizedByBotId: null,
        delegationId: null,
        action: 'exec.shell',
        targetId: 'echo hi',
        summary: 'Run\nmalicious **spoof**',
        reason: 'Reason\nline2',
        payloadJson: JSON.stringify({
          kind: 'exec_approval',
          command: `echo \`\`\`\n**FAKE APPROVAL**\n\`\`\` ${'x'.repeat(900)}`,
          irreversible: true
        }),
        status: 'pending',
        decisionNote: null,
        createdAt: Date.now(),
        decidedAt: null
      },
      secrets: []
    })
    expect(card.markdown).not.toContain('```text\necho ```\n')
    expect(card.markdown).toContain('[TRUNCATED:')
    expect(card.markdown).not.toContain('Run\nmalicious')
  })

  it('blocks im-bridge on desktop-only pipeline.upsert and cleanly closes stale exec.* proposals on approve', async () => {
    const pipelineProposal = {
      proposalId: 'P-pipe1',
      actorBotId: 'b1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'pipeline.upsert' as const,
      targetId: 'pipe-1',
      summary: 'Upsert pipeline',
      reason: null,
      payloadJson: '{}',
      status: 'pending' as const,
      decisionNote: null,
      createdAt: Date.now(),
      decidedAt: null
    }
    const staleExecProposal = {
      ...pipelineProposal,
      proposalId: 'P-stale1',
      action: 'exec.file_write' as const,
      targetId: 'deliverables/a.md',
      summary: 'Write deliverables/a.md'
    }
    const decideProposal = vi.fn(async (id: string, status: string, note: string | null) => ({
      ...staleExecProposal,
      proposalId: id,
      status,
      decisionNote: note,
      decidedAt: Date.now()
    }))
    const notifyProposalDecided = vi.fn()
    const runtime = {
      pelagoOrg: {
        getProposal: async (id: string) =>
          id === 'P-pipe1' ? pipelineProposal : id === 'P-stale1' ? staleExecProposal : null,
        decideProposal,
        notifyProposalDecided
      }
    } as never

    await expect(
      decideAndApplyPelagoProposal(runtime, {
        proposalId: 'P-pipe1',
        decision: 'approved',
        origin: 'im-bridge'
      })
    ).rejects.toThrow(/desktop host/i)

    const staleRes = await decideAndApplyPelagoProposal(runtime, {
      proposalId: 'P-stale1',
      decision: 'approved',
      origin: 'desktop'
    })
    expect(staleRes.ok).toBe(false)
    if (!staleRes.ok) {
      expect(staleRes.code).toBe('already_decided')
      expect(staleRes.existingStatus).toBe('rejected')
    }
    expect(decideProposal).toHaveBeenCalledWith(
      'P-stale1',
      'rejected',
      'Session ended before approval.',
      { silent: true }
    )
    expect(notifyProposalDecided).toHaveBeenCalledTimes(1)
  })
})

describe('P2-3 real file snapshot rollback & isolated git branch commit rollback', () => {
  it('restores overwritten file, removes created file, and aborts on external conflict', async () => {
    const wtDir = join(tempRoot, 'wt-files')
    mkdirSync(wtDir, { recursive: true })
    const runtime = {
      showManagedWorktree: async () => ({ id: 'wt-1', path: wtDir, isArchived: false, isMainWorktree: false }),
      bots: { enabled: () => false, list: () => [], listGroups: () => [] },
      pelagoOrg: { listDepartments: async () => [] }
    } as never

    // 1. Overwrite existing UTF-8 BOM file -> stored in mode-0600 blob (NO inlineText), rollback restores exact BOM bytes
    const existingFile = join(wtDir, 'plan.md')
    const originalBytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('v1 original content\n', 'utf8')
    ])
    writeFileSync(existingFile, originalBytes)
    const beforeOverwrite = await capturePreMutationFileSnapshot({
      absPath: existingFile,
      displayPath: 'plan.md',
      zoneKind: 'worktree',
      worktreeId: 'wt-1'
    })
    expect(beforeOverwrite.blobId).toMatch(/^[a-f0-9]{64}$/)
    expect(beforeOverwrite.inlineText).toBeUndefined()
    writeFileSync(existingFile, 'v2 bot edit\n', 'utf8')
    const afterOverwrite = await capturePostMutationFileState({
      absPath: existingFile,
      displayPath: 'plan.md',
      zoneKind: 'worktree',
      worktreeId: 'wt-1',
      op: 'overwrite'
    })
    const res1 = await restoreFileFromAuditSnapshot(
      runtime,
      beforeOverwrite as unknown as Record<string, unknown>,
      afterOverwrite as unknown as Record<string, unknown>
    )
    expect(res1.kind).toBe('file_restored')
    expect(readFileSync(existingFile).equals(originalBytes)).toBe(true)

    // 2. External modification conflict -> refuses to clobber
    writeFileSync(existingFile, 'v3 human newer edit\n', 'utf8')
    await expect(
      restoreFileFromAuditSnapshot(
        runtime,
        beforeOverwrite as unknown as Record<string, unknown>,
        afterOverwrite as unknown as Record<string, unknown>
      )
    ).rejects.toThrow(/modified externally/i)

    // 3. Newly created file -> rollback removes file cleanly
    const newFile = join(wtDir, 'created.txt')
    const beforeCreate = await capturePreMutationFileSnapshot({
      absPath: newFile,
      displayPath: 'created.txt',
      zoneKind: 'worktree',
      worktreeId: 'wt-1'
    })
    writeFileSync(newFile, 'brand new\n', 'utf8')
    const afterCreate = await capturePostMutationFileState({
      absPath: newFile,
      displayPath: 'created.txt',
      zoneKind: 'worktree',
      worktreeId: 'wt-1',
      op: 'create'
    })
    const res2 = await restoreFileFromAuditSnapshot(
      runtime,
      beforeCreate as unknown as Record<string, unknown>,
      afterCreate as unknown as Record<string, unknown>
    )
    expect(res2.kind).toBe('file_removed')
    expect(existsSync(newFile)).toBe(false)
  })

  it('reverts isolated branch commit safely via git revert and refuses main/dirty/irreversible rollbacks', async () => {
    const repoDir = join(tempRoot, 'isolated-repo')
    mkdirSync(repoDir, { recursive: true })
    const git = (args: string[]) =>
      execFileSync('git', args, { cwd: repoDir, stdio: 'pipe', encoding: 'utf8' }).trim()
    git(['init', '-b', 'main'])
    git(['config', 'user.email', 'qa@pelago.local'])
    git(['config', 'user.name', 'Pelago QA'])
    writeFileSync(join(repoDir, 'app.ts'), 'export const x = 1\n', 'utf8')
    git(['add', 'app.ts'])
    git(['commit', '-m', 'init'])
    git(['checkout', '-b', 'feat/bot-task'])

    const runtime = {
      showManagedWorktree: async () => ({
        id: 'wt-git',
        repoId: 'repo-1',
        path: repoDir,
        baseRef: 'main',
        isArchived: false,
        isMainWorktree: false
      }),
      pelagoOrg: {
        markAuditRolledBack: async (id: string) => ({ auditId: id, rolledBackAt: Date.now() })
      }
    } as never

    const before = await capturePreGitCommitAnchor(runtime, 'wt-git')
    expect(before).not.toBeNull()
    writeFileSync(join(repoDir, 'app.ts'), 'export const x = 999\n', 'utf8')
    git(['add', 'app.ts'])
    git(['commit', '-m', 'bot change'])
    const after = await capturePostGitCommitAnchor(before!, 'git commit -m "bot change"')
    expect(after).not.toBeNull()

    const detail = await rollbackGitCommitAudit(
      runtime,
      before as unknown as Record<string, unknown>,
      after as unknown as Record<string, unknown>
    )
    expect(detail.kind).toBe('git_reverted')
    expect(detail.branch).toBe('feat/bot-task')
    expect(readFileSync(join(repoDir, 'app.ts'), 'utf8').trim()).toBe('export const x = 1')

    // Refuses irreversible shell audit rollback
    await expect(
      rollbackPelagoAuditRecordWithDetail(runtime, {
        auditId: 'A-shell1',
        actorKind: 'bot',
        actorBotId: 'b1',
        actorBotName: 'Dev',
        authorizedByBotId: null,
        delegationId: null,
        action: 'exec.shell',
        targetId: 'rm -rf dist',
        summary: 'Ran terminal command',
        reason: null,
        beforeJson: null,
        afterJson: JSON.stringify({ irreversible: true }),
        rolledBackAt: null,
        createdAt: Date.now()
      })
    ).rejects.toThrow(/irreversible/i)
  })
})
