// Persistence, provenance lifecycle, and security-boundary tests for PelagoArtifactsStore & source reader.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { verifyClaimsDeterministically } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveArtifactSourceInput } from './pelago-artifact-source-reader'
import { PelagoArtifactsStore } from './pelago-artifacts-store'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('PelagoArtifactsStore & source-reader security boundaries', () => {
  it('keeps the differing number of a refused claim, also in strict mode', () => {
    const store = PelagoArtifactsStore.open(':memory:')
    try {
      for (const groundingPolicy of ['annotate', 'strict'] as const) {
        const artifact = verifyClaimsDeterministically({
          title: 'Team',
          producerKind: 'bot_cli',
          groundingPolicy,
          source: {
            kind: 'inline_text',
            label: 'team.md',
            text: '工程中心有一名专员。客户不同意该项变更方案。'
          },
          claims: ['工程中心有五名专员', '客户同意该项变更方案'].map((extractionText) => ({
            extractionClass: 'fact',
            extractionText
          }))
        })
        store.save(artifact)
        const expected = [
          { claimText: '工程中心有五名专员', claimNumber: '五', sourceNumber: '一' },
          {
            claimText: '客户同意该项变更方案',
            kind: 'wording',
            claimNumber: '同意',
            sourceNumber: '不同意'
          }
        ]
        expect(store.get(artifact.artifactId)?.verification.numberMismatches).toEqual(expected)
        expect(store.getManySummaries([artifact.artifactId])[0]?.verification.numberMismatches).toEqual(expected)
      }
    } finally {
      store.dispose()
    }
  })

  it('persists verified artifacts, supports snapshot stripping, and syncs memory provenance', () => {
    const store = PelagoArtifactsStore.open(':memory:')
    try {
      const artifact = verifyClaimsDeterministically({
        title: 'Q3 Revenue Brief',
        producerKind: 'bot_cli',
        producerBotId: 'bot-analyst',
        taskId: 'D-101',
        source: {
          kind: 'inline_text',
          label: 'q3.md',
          text: 'Q3 核心营收同比增长 18.5%，毛利率维持在 64.2%。'
        },
        claims: [
          { extractionClass: 'metric', extractionText: '核心营收同比增长 18.5%' },
          { extractionClass: 'metric', extractionText: '毛利率维持在 64.2%' }
        ]
      })

      store.save(artifact)
      const fetched = store.get(artifact.artifactId, true)
      expect(fetched?.artifactId).toBe(artifact.artifactId)
      expect(fetched?.sources[0]?.snapshotText).toContain('18.5%')
      expect(fetched?.verification.verdict).toBe('verified')

      const withoutSnapshot = store.get(artifact.artifactId, false)
      expect(withoutSnapshot?.sources[0]?.snapshotText).toBeUndefined()

      const listed = store.list({ botId: 'bot-analyst', taskId: 'D-101', verdict: 'verified' })
      expect(listed).toHaveLength(1)
      expect(listed[0]?.sourceLabels).toEqual(['q3.md'])

      // Link a Shared Brain memory fact and verify normalized lookup + cascade delete.
      const linked = store.linkMemoryProvenance({
        scopeKey: 'shared',
        factText: 'Q3 核心营收同比增长 18.5%',
        artifactId: artifact.artifactId,
        spanIds: ['sp_1']
      })
      expect(linked?.verdict).toBe('verified')
      expect(linked?.spanIds).toEqual(['sp_1'])
      expect(store.listMemoryProvenance('shared')).toHaveLength(1)

      expect(store.unlinkMemoryProvenance('shared', '  Q3   核心营收同比增长 18.5% ')).toBe(true)
      expect(store.listMemoryProvenance('shared')).toHaveLength(0)

      // Expired artifacts are hidden from getManySummaries & pruned together with orphaned provenance.
      const expiring = verifyClaimsDeterministically({
        title: 'Expiring Brief',
        producerKind: 'bot_cli',
        producerBotId: 'bot-analyst',
        source: { kind: 'inline_text', label: 'exp.md', text: '营收 100 万元' },
        claims: [{ extractionClass: 'metric', extractionText: '营收 100 万元' }]
      })
      const past = Date.now() - 10_000
      store.save({ ...expiring, expiresAt: Date.now() + 60_000 })
      store.linkMemoryProvenance({
        scopeKey: 'shared',
        factText: '临时指标 100 万元',
        artifactId: expiring.artifactId
      })
      store.save({ ...expiring, expiresAt: past })
      expect(store.getManySummaries([expiring.artifactId])).toHaveLength(0)
      expect(store.listMemoryProvenance('shared')).toHaveLength(0)

      // Re-link and verify removing the artifact cascades provenance cleanup.
      store.linkMemoryProvenance({
        scopeKey: 'shared',
        factText: '毛利率维持在 64.2%',
        artifactId: artifact.artifactId,
        spanIds: ['sp_2']
      })
      expect(store.remove(artifact.artifactId)).toBe(true)
      expect(store.listMemoryProvenance('shared')).toHaveLength(0)
      expect(store.get(artifact.artifactId)).toBeNull()
    } finally {
      store.dispose()
    }
  })

  it('blocks agent path traversal, UNC/SMB, cross-bot folder home, ADS, and reserved device names', async () => {
    const workspaceDir = await mkdtemp(join(tmpdir(), 'pelago-art-ws-'))
    const outsideDir = await mkdtemp(join(tmpdir(), 'pelago-art-out-'))
    const otherBotDir = await mkdtemp(join(tmpdir(), 'pelago-art-botb-'))
    tempDirs.push(workspaceDir, outsideDir, otherBotDir)

    await writeFile(join(workspaceDir, 'report.md'), '营收增长 22%', 'utf8')
    await writeFile(join(outsideDir, 'secret.txt'), 'TOP_SECRET', 'utf8')
    await writeFile(join(otherBotDir, 'MEMORY.md'), 'Bot B secret', 'utf8')

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime stub for isolated workspace containment test.
    const fakeRuntime = {
      listManagedWorktrees: async () => ({ worktrees: [{ id: 'wt-1', path: workspaceDir }] }),
      listFolderWorkspaces: () => [{ id: 'fw-botb', folderPath: otherBotDir }],
      bots: { list: () => [{ id: 'bot-b', folderWorkspaceId: 'fw-botb' }] }
    } as unknown as OrcaRuntimeService

    // Allowed: file inside workspace (both bare id and worktree: prefix).
    const allowed = await resolveArtifactSourceInput({
      runtime: fakeRuntime,
      filePath: 'report.md',
      worktreeId: 'worktree:wt-1',
      isAgentCaller: true,
      callerBotId: 'bot-a',
      callerBotFolder: null
    })
    expect(allowed.text).toBe('营收增长 22%')
    expect(allowed.workspacePath).toBe('report.md')

    // Blocked: escaping workspace via absolute path.
    await expect(
      resolveArtifactSourceInput({
        runtime: fakeRuntime,
        filePath: join(outsideDir, 'secret.txt'),
        worktreeId: 'wt-1',
        isAgentCaller: true,
        callerBotId: 'bot-a',
        callerBotFolder: null
      })
    ).rejects.toThrow(/confined/i)

    // Blocked: reading another bot's private home via folder: workspace.
    await expect(
      resolveArtifactSourceInput({
        runtime: fakeRuntime,
        filePath: 'MEMORY.md',
        worktreeId: 'folder:fw-botb',
        isAgentCaller: true,
        callerBotId: 'bot-a',
        callerBotFolder: null
      })
    ).rejects.toThrow(/another bot home/i)

    // Blocked: Windows UNC / SMB path before any filesystem call.
    await expect(
      resolveArtifactSourceInput({
        runtime: fakeRuntime,
        filePath: '\\\\attacker.invalid\\share\\leak.txt',
        worktreeId: 'wt-1',
        isAgentCaller: true,
        callerBotId: 'bot-a',
        callerBotFolder: null
      })
    ).rejects.toThrow(/UNC/i)

    // Blocked: Windows ADS syntax.
    await expect(
      resolveArtifactSourceInput({
        runtime: fakeRuntime,
        filePath: 'report.md:hidden',
        worktreeId: 'wt-1',
        isAgentCaller: true,
        callerBotId: 'bot-a',
        callerBotFolder: null
      })
    ).rejects.toThrow(/Alternate data stream/i)

    // Blocked: Windows reserved device name.
    await expect(
      resolveArtifactSourceInput({
        runtime: fakeRuntime,
        filePath: 'CON.txt',
        worktreeId: 'wt-1',
        isAgentCaller: true,
        callerBotId: 'bot-a',
        callerBotFolder: null
      })
    ).rejects.toThrow(/can't be used|reserved/i)
  })

  it('[V22-01] lets verified bot callers extract from registered non-bot Folder Workspaces with auto-inferred worktreeId while blocking secrets, other bot homes, and non-bot callers', async () => {
    const projectFolder = await mkdtemp(join(tmpdir(), 'pelago-art-proj-'))
    const otherBotDir = await mkdtemp(join(tmpdir(), 'pelago-art-otherbot-'))
    tempDirs.push(projectFolder, otherBotDir)

    const specPath = join(projectFolder, 'product-spec.md')
    const envPath = join(projectFolder, '.env')
    const otherBotMem = join(otherBotDir, 'MEMORY.md')
    await writeFile(specPath, 'ARR reached $12.5M in Q4.\n', 'utf8')
    await writeFile(envPath, 'API_SECRET=topsecret\n', 'utf8')
    await writeFile(otherBotMem, 'Private bot B note\n', 'utf8')

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime stub for registered Folder Workspace isolation test.
    const fakeRuntime = {
      listManagedWorktrees: async () => ({ worktrees: [] }),
      listVisibleFolderWorkspaces: () => [
        { id: 'fw-proj-1', name: '项目工作区 1', folderPath: projectFolder, projectGroupId: 'pg-1', isArchived: false },
        { id: 'fw-botb', name: 'Bot B', folderPath: otherBotDir, projectGroupId: 'pg-bots', isArchived: false }
      ],
      listFolderWorkspaces: () => [
        { id: 'fw-proj-1', name: '项目工作区 1', folderPath: projectFolder, projectGroupId: 'pg-1', isArchived: false },
        { id: 'fw-botb', name: 'Bot B', folderPath: otherBotDir, projectGroupId: 'pg-bots', isArchived: false }
      ],
      bots: {
        list: () => [
          { id: 'bot-b', folderWorkspaceId: 'fw-botb' },
          { id: 'bot-qa', folderWorkspaceId: 'fw-botqa' }
        ]
      }
    } as unknown as OrcaRuntimeService

    // Verified bot caller reads from registered Folder Workspace without passing worktreeId -> auto-infers `folder:fw-proj-1`.
    const fromFolder = await resolveArtifactSourceInput({
      runtime: fakeRuntime,
      filePath: specPath,
      isAgentCaller: true,
      callerBotId: 'bot-qa',
      actsForOwner: true,
      callerBotFolder: null,
      includeSharedBrain: false
    })
    expect(fromFolder.text).toContain('$12.5M')
    expect(fromFolder.workspacePath).toBe('product-spec.md')
    expect(fromFolder.worktreeId).toBe('folder:fw-proj-1')

    // Sensitive files in registered Folder Workspace are rejected.
    await expect(
      resolveArtifactSourceInput({
        runtime: fakeRuntime,
        filePath: envPath,
        isAgentCaller: true,
        callerBotId: 'bot-qa',
        actsForOwner: true,
        callerBotFolder: null,
        includeSharedBrain: false
      })
    ).rejects.toThrow(/sensitive file/i)

    // Another bot's home folder remains blocked even without passing worktreeId.
    await expect(
      resolveArtifactSourceInput({
        runtime: fakeRuntime,
        filePath: otherBotMem,
        isAgentCaller: true,
        callerBotId: 'bot-qa',
        callerBotFolder: null,
        includeSharedBrain: false
      })
    ).rejects.toThrow(/confined|another bot home/i)

    // Non-bot confined callers (e.g. paired mobile / plugin where callerBotId is null) do NOT get registered workspaces.
    await expect(
      resolveArtifactSourceInput({
        runtime: fakeRuntime,
        filePath: specPath,
        isAgentCaller: true,
        callerBotId: null,
        callerBotFolder: null,
        includeSharedBrain: false
      })
    ).rejects.toThrow(/confined/i)
  })

  it('[R1-04] opens transactionally with WAL user_version and throttles retention pruning without serving expired artifacts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-art-wal-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'artifacts.sqlite')
    const store = PelagoArtifactsStore.open(dbPath)
    try {
      const expired = verifyClaimsDeterministically({
        title: 'Expired Metric',
        producerKind: 'bot_cli',
        producerBotId: 'bot-a',
        source: { kind: 'inline_text', label: 'old.md', text: 'Margin 50%' },
        claims: [{ extractionClass: 'metric', extractionText: 'Margin 50%' }]
      })
      store.save({ ...expired, expiresAt: Date.now() - 5_000 })
      // Even before the 50-write throttle fires, reads never return expired artifacts.
      expect(store.getManySummaries([expired.artifactId])).toHaveLength(0)
      expect(store.list({ botId: 'bot-a' })).toHaveLength(0)

      // Explicit prune removes expired rows cleanly.
      const pruned = store.pruneRetention(Date.now())
      expect(pruned).toBeGreaterThanOrEqual(1)
    } finally {
      store.dispose()
    }
  })
})
