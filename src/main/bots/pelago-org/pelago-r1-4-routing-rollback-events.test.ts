// Comprehensive unit regression tests for Wave 1 R1-4:
// 1) Bilingual task difficulty classifier, default-ON escalateOnFailure (fail-closed preserved), stream abort partial accounting
// 2) Honest FinOps savings ledger (0% single-model direct vs real configured higher-tier baseline)
// 3) Broader safe local commit recognition (strict security red lines intact), conflict preview + backup-then-restore, terminal file-change fingerprint
// 4) Trusted local event pattern alignment, bare topic namespace migration, and shared pipeline security scope analysis
import { mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoModelCatalogEntry } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  estimateBilingualTokens,
  inferLocalTaskHint
} from '../../../shared/ztc-bots/pelago-model-policy-hints'
import {
  BASE_PELAGO_MODEL_POLICY,
  CORRUPT_MODEL_POLICY_FAIL_CLOSED,
  resolveEffectiveModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  analyzePipelineSecurityScope,
  pipelineScopeRequiresTrustedLocalTools
} from '../../../shared/ztc-bots/pelago-pipeline-security-scope'
import {
  classifyEventTypesTrust,
  isLocalTrustedEventPattern,
  normalizeBareTopicToTrustedLocalWebhook
} from '../../../shared/ztc-events/ztc-event-types'
import { createStreamUsageFallbackTracker } from '../../model-fabric/model-fabric-inprocess-body'
import {
  isSafeLocalGitCommitCommand,
  parseSafeLocalGitCommitCommandSteps
} from '../../pelago-direct/pelago-direct-git-commit-command'
import {
  captureWorkspaceFingerprint,
  diffWorkspaceFingerprints
} from '../../pelago-direct/pelago-direct-workspace-fingerprint'
import { aggregateUsageEventRows } from '../pelago-model-routing/pelago-model-finops-aggregation'
import { reconcileHonestFinopsSavings } from '../pelago-model-routing/pelago-model-finops-honest-savings'
import {
  capturePostMutationFileState,
  capturePreMutationFileSnapshot,
  previewFileAuditRollback,
  restoreFileFromAuditSnapshot
} from './pelago-exec-snapshot-store'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup
    }
  }
})

describe('R1-4 Pillar 1: Bilingual routing, default auto-escalation, and stream abort usage', () => {
  it('classifies Chinese & English debugging, refactoring, deep research, and routine tasks', () => {
    const zhDebug = inferLocalTaskHint({ text: '线上接口突然报错闪退，帮我排查崩溃根因' })
    expect(zhDebug?.specialty).toBe('debugging')
    expect(zhDebug?.inferredTier).toBe('frontier')
    expect(zhDebug?.tierSource).toBe('heuristic')

    const zhArch = inferLocalTaskHint({ text: '请帮我重构这个鉴权模块并做一次架构评审' })
    expect(zhArch?.specialty).toBe('coding')
    expect(zhArch?.inferredTier).toBe('frontier')

    const zhResearch = inferLocalTaskHint({ text: '写一份关于国产算力芯片生态的深度研报' })
    expect(zhResearch?.specialty).toBe('reasoning')
    expect(zhResearch?.inferredTier).toBe('frontier')

    const zhRoutine = inferLocalTaskHint({ text: '把这段会议纪要翻译成英文并提炼要点' })
    expect(zhRoutine?.specialty).toBe('speed')
    expect(zhRoutine?.inferredTier).toBe('economy')

    const slash = inferLocalTaskHint({ text: '/tier economy 请简单回答' })
    expect(slash?.tier).toBe('economy')
    expect(slash?.tierSource).toBe('slash')

    // Casual neutral chat stays sticky (null)
    expect(inferLocalTaskHint({ text: '下午好，今天有什么安排？' })).toBeNull()
  })

  it('defaults escalateOnFailure to true while keeping fail-closed corrupt policy locked false', () => {
    expect(BASE_PELAGO_MODEL_POLICY.escalateOnFailure).toBe(true)
    expect(resolveEffectiveModelPolicy({}).escalateOnFailure).toBe(true)
    expect(resolveEffectiveModelPolicy({ company: { escalateOnFailure: false } }).escalateOnFailure).toBe(false)
    expect(
      resolveEffectiveModelPolicy({ company: CORRUPT_MODEL_POLICY_FAIL_CLOSED, bot: { escalateOnFailure: true } })
        .escalateOnFailure
    ).toBe(false)
    expect(CORRUPT_MODEL_POLICY_FAIL_CLOSED.smartCheckpoint).toBe(false)
  })

  it('synthesizes honest estimated usage on mid-stream abort for OpenAI and Anthropic streams', () => {
    // OpenAI mid-stream abort (zero upstream usage frame, bilingual output streamed)
    const openaiTracker = createStreamUsageFallbackTracker(420)
    openaiTracker.observeDelta('正在分析生产环境日志')
    openaiTracker.observeDelta(' and checking stack trace.')
    const openaiSettled = openaiTracker.settle({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0
    })
    expect(openaiSettled?.estimated).toBe(true)
    expect(openaiSettled?.usage.inputTokens).toBe(420)
    expect(openaiSettled?.usage.outputTokens).toBeGreaterThanOrEqual(12)

    // Anthropic mid-stream abort (inputTokens from message_start, outputTokens still 0)
    const anthTracker = createStreamUsageFallbackTracker(500)
    anthTracker.observeDelta('这是一段已经流式吐出的中文结论内容。')
    const anthSettled = anthTracker.settle({
      inputTokens: 512,
      outputTokens: 0,
      cacheReadTokens: 128,
      cacheCreationTokens: 0
    })
    expect(anthSettled?.estimated).toBe(true)
    expect(anthSettled?.usage.inputTokens).toBe(512)
    expect(anthSettled?.usage.cacheReadTokens).toBe(128)
    expect(anthSettled?.usage.outputTokens).toBeGreaterThanOrEqual(10)

    // Clean full usage stays non-estimated
    expect(estimateBilingualTokens('你好世界')).toBeGreaterThan(estimateBilingualTokens('abcd'))
  })
})

describe('R1-4 Pillar 2: Honest FinOps savings ledger', () => {
  const makeCatalogEntry = (
    key: string,
    tier: 'economy' | 'balanced' | 'frontier',
    inputPer1MUsd: number,
    outputPer1MUsd: number
  ): PelagoModelCatalogEntry => ({
    key,
    agent: 'pelago-direct',
    modelId: key,
    displayName: key,
    tier,
    specialties: [],
    billingKind: 'api',
    quotaWeight: tier === 'frontier' ? 5 : tier === 'balanced' ? 1 : 0.5,
    pricing: { inputPer1MUsd, outputPer1MUsd, cacheReadPer1MUsd: inputPer1MUsd * 0.1 },
    pricingSource: 'user',
    source: 'user',
    isNewDiscovery: false,
    isCustomOnly: false,
    defaultTier: tier,
    defaultSpecialties: [],
    defaultBillingKind: 'api',
    defaultQuotaWeight: tier === 'frontier' ? 5 : tier === 'balanced' ? 1 : 0.5,
    botToolsOff: false,
    installed: true,
    health: 'healthy'
  })

  it('reports single_model_direct with 0% savings when only one model/tier is configured', () => {
    const raw = aggregateUsageEventRows(
      [
        {
          bot_id: 'bot-1',
          agent: 'pelago-direct',
          model: 'ztc-fuse/group/gm',
          tier: 'economy',
          billing_kind: 'api',
          quota_weight: 0.5,
          input_tokens: 100_000,
          output_tokens: 20_000,
          cache_read_tokens: 0,
          cost_usd: 0.08,
          cost_basis: 'estimated',
          routing_source: 'pelago-direct',
          calls: 5
        }
      ],
      7,
      Date.now()
    )
    expect(raw.savingsBasis).toBe('single_model_direct')
    expect(raw.estimatedSavingsPercent).toBe(0)
    expect(raw.estimatedSavingsUsd).toBe(0)

    const reconciled = reconcileHonestFinopsSavings(
      raw,
      [makeCatalogEntry('ztc-fuse/group/gm', 'economy', 0.4, 1.6)],
      { routingMode: 'autonomous' }
    )
    expect(reconciled.savingsBasis).toBe('single_model_direct')
    expect(reconciled.estimatedSavingsPercent).toBe(0)
    expect(reconciled.savingsBaselineLabel).toBeNull()
  })

  it('computes honest savings strictly against the user’s real configured higher-tier model', () => {
    const raw = aggregateUsageEventRows(
      [
        {
          bot_id: 'bot-1',
          agent: 'pelago-direct',
          model: 'fast/mini',
          tier: 'economy',
          billing_kind: 'api',
          quota_weight: 0.5,
          input_tokens: 1_000_000,
          output_tokens: 500_000,
          cache_read_tokens: 0,
          cost_usd: 1,
          cost_basis: 'measured',
          routing_source: 'auto-route',
          calls: 10
        },
        {
          bot_id: 'bot-1',
          agent: 'pelago-direct',
          model: 'pro/frontier',
          tier: 'frontier',
          billing_kind: 'api',
          quota_weight: 5,
          input_tokens: 100_000,
          output_tokens: 50_000,
          cache_read_tokens: 0,
          cost_usd: 1.5,
          cost_basis: 'measured',
          routing_source: 'auto-route',
          calls: 1
        }
      ],
      7,
      Date.now()
    )
    const reconciled = reconcileHonestFinopsSavings(
      raw,
      [
        makeCatalogEntry('fast/mini', 'economy', 0.5, 1),
        makeCatalogEntry('pro/frontier', 'frontier', 5, 20)
      ],
      { routingMode: 'autonomous' }
    )
    // Economy calls on pro/frontier would cost (1M * $5 + 0.5M * $20) = $15; + frontier actual $1.5 = $16.5 baseline.
    // Actual = $2.5 -> saved $14 / $16.5 ≈ 85%.
    expect(reconciled.savingsBasis).toBe('configured_higher_tier')
    expect(reconciled.savingsBaselineLabel).toBe('pro/frontier')
    expect(reconciled.estimatedSavingsUsd).toBeCloseTo(14, 2)
    expect(reconciled.estimatedSavingsPercent).toBe(85)

    // Fixed routing mode and economy-only maxTier MUST fail closed to single_model_direct (0% savings).
    const fixedMode = reconcileHonestFinopsSavings(
      raw,
      [
        makeCatalogEntry('fast/mini', 'economy', 0.5, 1),
        makeCatalogEntry('pro/frontier', 'frontier', 5, 20)
      ],
      { routingMode: 'fixed' }
    )
    expect(fixedMode.savingsBasis).toBe('single_model_direct')
    expect(fixedMode.estimatedSavingsPercent).toBe(0)

    const economyCapped = reconcileHonestFinopsSavings(
      raw,
      [
        makeCatalogEntry('fast/mini', 'economy', 0.5, 1),
        makeCatalogEntry('pro/frontier', 'frontier', 5, 20)
      ],
      { routingMode: 'autonomous', maxTier: 'economy' }
    )
    expect(economyCapped.savingsBasis).toBe('single_model_direct')
    expect(economyCapped.estimatedSavingsPercent).toBe(0)
  })
})

describe('R1-4 Pillar 3: Broader safe local commits, conflict backup-then-restore, and shell file diffs', () => {
  it('recognizes safe local commit variations while strictly rejecting destructive/unsafe flags', () => {
    expect(isSafeLocalGitCommitCommand('git commit -am "feat: add feature"')).toBe(true)
    expect(isSafeLocalGitCommitCommand('git commit -a -m "title" -m "body"')).toBe(true)
    expect(isSafeLocalGitCommitCommand('git commit -s --message="fix: bug" -- src/a.ts')).toBe(true)
    expect(isSafeLocalGitCommitCommand('git add -A && git commit -m "chore: sync"')).toBe(true)
    expect(isSafeLocalGitCommitCommand('git add src/a.ts src/b.ts && git commit -m "feat: two files"')).toBe(true)

    // Strict security red lines MUST remain rejected:
    expect(isSafeLocalGitCommitCommand('git commit --amend -m "rewrite"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git commit --no-verify -m "skip hooks"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git commit -F /etc/passwd')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git -c core.sshCommand=evil commit -m "x"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git add -A && git commit -m "ok" && git push origin main')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git add .env && git commit -m "leak"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git add .env. && git commit -m "ntfs dot"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git add .git. && git commit -m "ntfs git"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git add ../escape && git commit -m "x"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git add :/ && git commit -m "magic pathspec"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git commit -m @splat')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git commit --% -m "ps stop parsing"')).toBe(false)
    expect(
      parseSafeLocalGitCommitCommandSteps('git add src/a.ts && git commit -m "feat: direct"')
    ).toEqual([
      ['add', 'src/a.ts'],
      ['commit', '-m', 'feat: direct']
    ])
  })

  it('previews conflicts and safely backs up current file before restoring on backup_and_restore', async () => {
    const worktreeRoot = makeTempDir('pelago-r1-4-wt-')
    const filePath = join(worktreeRoot, 'notes.md')
    writeFileSync(filePath, 'v1 original content\n', 'utf8')

    const before = await capturePreMutationFileSnapshot({
      absPath: filePath,
      displayPath: 'notes.md',
      zoneKind: 'worktree',
      worktreeId: 'wt-1',
      isMainWorktree: false
    })
    writeFileSync(filePath, 'v2 bot edit\n', 'utf8')
    const after = await capturePostMutationFileState({
      absPath: filePath,
      displayPath: 'notes.md',
      zoneKind: 'worktree',
      worktreeId: 'wt-1',
      op: 'edit'
    })
    // Simulate a newer manual edit after the audited bot edit -> conflict!
    writeFileSync(filePath, 'v3 newer manual edit\n', 'utf8')

    const recordedAudits: unknown[] = []
    const fakeRuntime = {
      showManagedWorktree: async () => ({
        id: 'wt-1',
        path: worktreeRoot,
        isArchived: false,
        isMainWorktree: false
      }),
      bots: { enabled: () => false, list: () => [] },
      pelagoOrg: {
        listDepartments: async () => [],
        recordAudit: async (entry: unknown) => {
          recordedAudits.push(entry)
          return { auditId: 'audit-rollback-1' }
        }
      }
    } as never

    const preview = await previewFileAuditRollback(
      fakeRuntime,
      'audit-1',
      before as unknown as Record<string, unknown>,
      after as unknown as Record<string, unknown>,
      null
    )
    expect(preview.status).toBe('conflict')
    expect(preview.conflictKind).toBe('modified')
    expect(preview.diffText).toContain('v3 newer manual edit')
    expect(preview.diffText).toContain('v1 original content')

    // Default strategy still fails closed
    await expect(
      restoreFileFromAuditSnapshot(
        fakeRuntime,
        before as unknown as Record<string, unknown>,
        after as unknown as Record<string, unknown>,
        null
      )
    ).rejects.toThrow(/modified externally/i)

    // Missing expectedLiveSha256 on backup_and_restore MUST fail closed (mandatory TOCTOU pin)
    await expect(
      restoreFileFromAuditSnapshot(
        fakeRuntime,
        before as unknown as Record<string, unknown>,
        after as unknown as Record<string, unknown>,
        null,
        { auditId: 'audit-1', conflictStrategy: 'backup_and_restore' }
      )
    ).rejects.toThrow(/requires expectedLiveSha256/i)

    // TOCTOU mismatch fails closed
    await expect(
      restoreFileFromAuditSnapshot(
        fakeRuntime,
        before as unknown as Record<string, unknown>,
        after as unknown as Record<string, unknown>,
        null,
        { auditId: 'audit-1', conflictStrategy: 'backup_and_restore', expectedLiveSha256: 'stale-sha' }
      )
    ).rejects.toThrow(/changed again/i)

    // Backup-and-restore succeeds, writes secure backup outside worktree, restores v1, and audits itself!
    const detail = await restoreFileFromAuditSnapshot(
      fakeRuntime,
      before as unknown as Record<string, unknown>,
      after as unknown as Record<string, unknown>,
      null,
      {
        auditId: 'audit-1',
        conflictStrategy: 'backup_and_restore',
        expectedLiveSha256: preview.liveSha256
      }
    )
    expect(detail.kind).toBe('file_restored')
    expect(detail.backupPath).toBeTruthy()
    expect(detail.backupPath!.startsWith(worktreeRoot)).toBe(false)
    expect(readFileSync(detail.backupPath!, 'utf8')).toBe('v3 newer manual edit\n')
    expect(readFileSync(filePath, 'utf8')).toBe('v1 original content\n')
    expect(detail.rollbackAuditId).toBe('audit-rollback-1')
    expect(recordedAudits).toHaveLength(1)

    // Symlink replacement at the rollback target path MUST be refused by both preview and restore.
    const symlinkTarget = join(worktreeRoot, 'link-target.txt')
    const symlinkPath = join(worktreeRoot, 'sym.txt')
    writeFileSync(symlinkTarget, 'secret\n', 'utf8')
    let symlinkCreated = false
    try {
      symlinkSync(symlinkTarget, symlinkPath)
      symlinkCreated = true
    } catch {
      // Windows environments without developer mode / symlink privilege skip gracefully.
    }
    if (symlinkCreated) {
      const symBefore = {
        ...before,
        path: symlinkPath,
        displayPath: 'sym.txt'
      }
      const symPreview = await previewFileAuditRollback(
        fakeRuntime,
        'audit-sym',
        symBefore as unknown as Record<string, unknown>,
        after as unknown as Record<string, unknown>,
        null
      )
      expect(symPreview.status).toBe('unavailable')
      await expect(
        restoreFileFromAuditSnapshot(
          fakeRuntime,
          symBefore as unknown as Record<string, unknown>,
          after as unknown as Record<string, unknown>,
          null
        )
      ).rejects.toThrow(/symlink|symbolic link/i)
    }
  })

  it('tracks created, modified, and deleted workspace files across terminal command execution', async () => {
    const dir = makeTempDir('pelago-r1-4-fp-')
    writeFileSync(join(dir, 'keep.txt'), 'a', 'utf8')
    writeFileSync(join(dir, 'edit.txt'), 'before', 'utf8')
    writeFileSync(join(dir, 'remove.txt'), 'bye', 'utf8')

    const before = await captureWorkspaceFingerprint(dir)
    expect(before).not.toBeNull()

    writeFileSync(join(dir, 'edit.txt'), 'after-longer-content', 'utf8')
    writeFileSync(join(dir, 'added.txt'), 'new file', 'utf8')
    unlinkSync(join(dir, 'remove.txt'))

    const after = await captureWorkspaceFingerprint(dir)
    expect(after).not.toBeNull()
    const diff = diffWorkspaceFingerprints(before!, after!)
    expect(diff.created).toEqual(['added.txt'])
    expect(diff.modified).toEqual(['edit.txt'])
    expect(diff.deleted).toEqual(['remove.txt'])
    expect(diff.totalChanged).toBe(3)

    // Anti-fabrication guard: truncated scans never invent bogus created/deleted entries
    const truncDiff = diffWorkspaceFingerprints(
      { rootAbs: dir, entries: new Map(), truncated: true },
      {
        rootAbs: dir,
        entries: new Map([['existing.txt', { size: 10n, mtimeNs: 1n, ctimeNs: 1n }]]),
        truncated: false
      }
    )
    expect(truncDiff.created).toEqual([])
    expect(truncDiff.scanTruncated).toBe(true)
  })
})

describe('R1-4 Pillar 4: Foolproof event rule guards & trusted local namespace alignment', () => {
  it('aligns local.webhook.* trust checks and bare topic namespace migration', () => {
    expect(isLocalTrustedEventPattern('local.webhook')).toBe(true)
    expect(isLocalTrustedEventPattern('local.webhook.*')).toBe(true)
    expect(isLocalTrustedEventPattern('local.webhook.training')).toBe(true)
    expect(isLocalTrustedEventPattern('local.*')).toBe(false)
    expect(isLocalTrustedEventPattern('LOCAL.WEBHOOK')).toBe(false)
    expect(isLocalTrustedEventPattern('local.webhook.')).toBe(false)
    expect(isLocalTrustedEventPattern('custom')).toBe(false)
    expect(isLocalTrustedEventPattern('bot.turn.completed')).toBe(false)

    const classified = classifyEventTypesTrust(['local.webhook', 'training', 'bot.turn.completed'])
    expect(classified.trustedPatterns).toEqual(['local.webhook'])
    expect(classified.untrustedPatterns).toEqual(['training', 'bot.turn.completed'])
    expect(classified.migratableBareTopics).toEqual(['training'])
    expect(normalizeBareTopicToTrustedLocalWebhook('training')).toBe('local.webhook.training')
    expect(normalizeBareTopicToTrustedLocalWebhook('bot.turn.completed')).toBe('bot.turn.completed')
  })

  it('detects tool-capable pipelines transitively via shared security scope analyzer', () => {
    const baseMeta = {
      description: '',
      version: 1,
      enabled: true,
      defaultState: {},
      maxTotalCostUsd: null,
      maxDurationMs: null,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    }
    const child: PelagoPipelineDefinition = {
      ...baseMeta,
      pipelineId: 'child-tool',
      name: 'Child Tool Pipe',
      rootNode: {
        id: 'seq-child',
        kind: 'sequence',
        title: 'Child seq',
        steps: [
          {
            id: 'step-1',
            kind: 'agent_step',
            title: 'Inspect',
            botTarget: 'bot-1',
            promptTemplate: 'Check repo',
            executionMode: 'auto'
          }
        ]
      }
    }
    const parent: PelagoPipelineDefinition = {
      ...baseMeta,
      pipelineId: 'parent-wrapper',
      name: 'Parent Wrapper',
      rootNode: {
        id: 'seq-parent',
        kind: 'sequence',
        title: 'Parent seq',
        steps: [
          {
            id: 'sub-1',
            kind: 'subpipeline',
            title: 'Call child',
            pipelineId: 'child-tool'
          }
        ]
      }
    }
    const scope = analyzePipelineSecurityScope([parent, child], parent.rootNode, parent.pipelineId)
    expect(scope.hasToolCapableAgentStep).toBe(true)
    expect(pipelineScopeRequiresTrustedLocalTools(scope)).toBe(true)

    // Unresolved subpipeline references MUST fail-closed to requiring trusted local tools
    const unresolvedScope = analyzePipelineSecurityScope([parent], parent.rootNode, parent.pipelineId)
    expect(unresolvedScope.unresolvedChildIds).toEqual(['child-tool'])
    expect(pipelineScopeRequiresTrustedLocalTools(unresolvedScope)).toBe(true)
  })
})
