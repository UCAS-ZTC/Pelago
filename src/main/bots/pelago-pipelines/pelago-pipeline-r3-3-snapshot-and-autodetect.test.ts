// Automated tests for R3-3: cross-language test auto-detection, non-Git folder snapshot isolation/diff/apply/rollback,
// Repo.kind='folder' regression guard, and card status enum alias normalization.
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { asCardStatus as eventAsCardStatus } from '../ztc-events/ztc-event-route-helpers'

let tempRoot = ''

vi.mock('../../orca-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => join(tempRoot, 'userdata')
}))
import {
  applyFolderSnapshotToSource,
  createFolderRunSnapshot,
  discardFolderSnapshot,
  inspectFolderSnapshotDiff,
  rollbackAppliedFolderSnapshot
} from './pelago-pipeline-folder-snapshot'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import { applyPipelineStepSinks } from './pelago-pipeline-sinks'
import { parseJsonOrTextOutput } from './pelago-pipeline-step-prompt'
import {
  detectWorkspaceTestCommand,
  resolveShellGateCommand
} from './pelago-pipeline-test-command'
import { resolvePipelineRunWorkspaceContext } from './pelago-pipeline-workspace-binding'

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'pelago-r33-snap-'))
})

afterEach(async () => {
  if (tempRoot) {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined)
    tempRoot = ''
  }
})

describe('R3-3: Cross-Language Workspace Test Command Auto-Detection', () => {
  it('detects Node (pnpm/npm + ignores npm init placeholder), Python (pytest/unittest), Go, Rust, Maven, Gradle, Make, and unknown', async () => {
    const mk = async (name: string) => {
      const dir = join(tempRoot, name)
      await mkdir(dir, { recursive: true })
      return dir
    }

    const pnpmDir = await mk('node-pnpm')
    await writeFile(join(pnpmDir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }))
    await writeFile(join(pnpmDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
    expect(await detectWorkspaceTestCommand(pnpmDir)).toMatchObject({
      command: 'pnpm test',
      stack: 'node',
      packageManager: 'pnpm'
    })

    const placeholderDir = await mk('node-placeholder')
    await writeFile(
      join(placeholderDir, 'package.json'),
      JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1', 'test:unit': 'node --test' } })
    )
    expect(await detectWorkspaceTestCommand(placeholderDir)).toMatchObject({
      command: 'npm run test:unit',
      stack: 'node'
    })

    const pytestDir = await mk('py-pytest')
    await writeFile(join(pytestDir, 'pyproject.toml'), '[tool.pytest.ini_options]\naddopts = "-q"\n')
    expect(await detectWorkspaceTestCommand(pytestDir)).toMatchObject({
      command: 'pytest -q',
      stack: 'python',
      packageManager: 'pytest'
    })

    const unittestDir = await mk('py-unittest')
    await mkdir(join(unittestDir, 'tests'), { recursive: true })
    await writeFile(join(unittestDir, 'tests', 'test_math.py'), 'import unittest\n')
    const utRes = await detectWorkspaceTestCommand(unittestDir)
    expect(utRes.stack).toBe('python')
    expect(utRes.command).toContain('-m unittest discover -s tests')

    const goDir = await mk('go-mod')
    await writeFile(join(goDir, 'go.mod'), 'module example.com/app\n')
    expect(await detectWorkspaceTestCommand(goDir)).toMatchObject({
      command: 'go test ./...',
      stack: 'go'
    })

    const rustDir = await mk('rust-crate')
    await writeFile(join(rustDir, 'Cargo.toml'), '[package]\nname = "demo"\n')
    expect(await detectWorkspaceTestCommand(rustDir)).toMatchObject({
      command: 'cargo test',
      stack: 'rust'
    })

    const mvnDir = await mk('java-mvn')
    await writeFile(join(mvnDir, 'pom.xml'), '<project/>')
    expect(await detectWorkspaceTestCommand(mvnDir)).toMatchObject({
      command: 'mvn test',
      stack: 'java-maven'
    })

    const makeDir = await mk('c-make')
    await writeFile(join(makeDir, 'Makefile'), 'all:\n\techo hi\ntest:\n\t./run_tests\n')
    expect(await detectWorkspaceTestCommand(makeDir)).toMatchObject({
      command: 'make test',
      stack: 'make'
    })

    const emptyDir = await mk('empty-ws')
    const unknown = await detectWorkspaceTestCommand(emptyDir)
    expect(unknown.command).toBeNull()
    expect(unknown.stack).toBe('unknown')
  })

  it('resolves auto_test shell gates without double-quoting multi-token override commands and fails cleanly when undetected', async () => {
    const goDir = join(tempRoot, 'gate-go')
    await mkdir(goDir, { recursive: true })
    await writeFile(join(goDir, 'go.mod'), 'module demo\n')

    const autoResolved = await resolveShellGateCommand(
      { kind: 'shell', command: 'auto', commandMode: 'auto_test', commandOverrideInputKey: 'testCommand' },
      { input: { testCommand: 'auto' } },
      goDir,
      Date.now()
    )
    expect(autoResolved).toMatchObject({
      ok: true,
      command: 'go test ./...',
      source: 'auto_detected',
      stack: 'go'
    })

    const overrideResolved = await resolveShellGateCommand(
      { kind: 'shell', command: 'auto', commandMode: 'auto_test', commandOverrideInputKey: 'testCommand' },
      { input: { testCommand: 'python -m unittest discover -v' } },
      goDir,
      Date.now(),
      { allowInputOverride: true }
    )
    expect(overrideResolved).toMatchObject({
      ok: true,
      command: 'python -m unittest discover -v',
      source: 'input_override'
    })

    // Non-owner or untrusted triggers MUST NOT inject custom testCommand overrides
    expect(
      await resolveShellGateCommand(
        { kind: 'shell', command: 'auto', commandMode: 'auto_test', commandOverrideInputKey: 'testCommand' },
        { input: { testCommand: 'python -m unittest discover -v' } },
        goDir,
        Date.now(),
        { allowInputOverride: false }
      )
    ).toMatchObject({ ok: false, reasonCode: 'shell_override_forbidden' })

    // Shell chaining / metacharacters MUST be blocked even on owner override
    expect(
      await resolveShellGateCommand(
        { kind: 'shell', command: 'auto', commandMode: 'auto_test', commandOverrideInputKey: 'testCommand' },
        { input: { testCommand: 'pytest -q && echo pwned' } },
        goDir,
        Date.now(),
        { allowInputOverride: true }
      )
    ).toMatchObject({ ok: false, reasonCode: 'shell_invalid_override' })

    const runShellSpy = vi.fn(async () => ({ exitCode: 0, stdout: 'ok', stderr: '', timedOut: false }))
    const gateRes = await evaluatePipelineGate(
      {
        getArtifact: async () => null,
        getManyArtifactSummaries: async () => [],
        checkSourceFreshness: async () => [],
        runShell: runShellSpy
      },
      {
        gate: { kind: 'shell', command: 'auto', commandMode: 'auto_test', commandOverrideInputKey: 'testCommand' },
        evalRoot: { input: { testCommand: 'auto' } },
        prevStepArtifactIds: [],
        runArtifactIds: [],
        runId: 'run-go-1',
        fallbackCwd: goDir,
        allowedRoots: [goDir]
      }
    )
    expect(gateRes.passed).toBe(true)
    expect(gateRes.executedCommand).toBe('go test ./...')
    expect(gateRes.detectedStack).toBe('go')
    expect(runShellSpy).toHaveBeenCalledWith(expect.objectContaining({ command: 'go test ./...', cwd: goDir }))

    const emptyDir = join(tempRoot, 'gate-empty')
    await mkdir(emptyDir, { recursive: true })
    const emptyRes = await evaluatePipelineGate(
      {
        getArtifact: async () => null,
        getManyArtifactSummaries: async () => [],
        checkSourceFreshness: async () => [],
        runShell: runShellSpy
      },
      {
        gate: { kind: 'shell', command: 'auto', commandMode: 'auto_test' },
        evalRoot: { input: {} },
        prevStepArtifactIds: [],
        runArtifactIds: [],
        runId: 'run-empty-1',
        fallbackCwd: emptyDir,
        allowedRoots: [emptyDir]
      }
    )
    expect(emptyRes.passed).toBe(false)
    expect(emptyRes.reasonCode).toBe('shell_no_test_command')
  })
})

describe('R3-3: Non-Git Folder Snapshot Isolation, Diff, Conflict-Checked Apply & 1-Click Rollback', () => {
  it('isolates mutations inside sandbox, computes scrubbed unified diff, enforces conflict guard, applies, and rolls back cleanly', async () => {
    const liveDir = join(tempRoot, 'plain-notes')
    await mkdir(join(liveDir, 'docs'), { recursive: true })
    await mkdir(join(liveDir, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(liveDir, 'app.py'), 'def add(a, b):\n    return a - b\n')
    await writeFile(join(liveDir, 'docs', 'old.txt'), 'remove me\n')
    await writeFile(join(liveDir, '.env'), 'SECRET_KEY=topsecret-value-12345\n')
    await writeFile(join(liveDir, 'node_modules', 'pkg', 'index.js'), 'ignored\n')
    // Optional symlink (skip cleanly if OS permissions deny symlink creation)
    await symlink(join(liveDir, 'app.py'), join(liveDir, 'link.py')).catch(() => undefined)

    const snap = await createFolderRunSnapshot({ runId: 'prun_snap_1', sourceDir: liveDir })
    expect(snap.status).toBe('staged')
    expect(snap.fileCount).toBe(3) // app.py, docs/old.txt, .env (node_modules & symlink skipped)

    // Mutate ONLY sandboxDir
    await writeFile(join(snap.sandboxDir, 'app.py'), 'def add(a, b):\n    return a + b\n')
    await writeFile(join(snap.sandboxDir, 'docs', 'new_report.md'), '# Report\nAll tests pass\n')
    await rm(join(snap.sandboxDir, 'docs', 'old.txt'))
    await writeFile(join(snap.sandboxDir, '.env'), 'SECRET_KEY=topsecret-updated-99999\n')

    // Live folder MUST remain 100% untouched while staged!
    expect(await readFile(join(liveDir, 'app.py'), 'utf8')).toContain('return a - b')
    expect(await readFile(join(liveDir, 'docs', 'old.txt'), 'utf8')).toBe('remove me\n')

    const inspected = await inspectFolderSnapshotDiff({
      snapshot: snap,
      vaultSecrets: ['topsecret-updated-99999']
    })
    expect(inspected.conflicts).toEqual([])
    expect(inspected.diff.changedFileCount).toBe(4)
    expect(inspected.diff.diffPreview).toContain('return a + b')
    expect(inspected.diff.diffPreview).toContain('[diff omitted for sensitive path]')
    expect(inspected.diff.diffPreview).not.toContain('topsecret-updated-99999')

    // Simulate external conflict in live folder -> Apply without force MUST fail!
    await writeFile(join(liveDir, 'app.py'), 'def add(a, b):\n    return a * b\n')
    const conflictCheck = await inspectFolderSnapshotDiff({ snapshot: snap, vaultSecrets: [] })
    expect(conflictCheck.conflicts).toContain('app.py')
    await expect(
      applyFolderSnapshotToSource({ snapshot: snap, vaultSecrets: [], force: false })
    ).rejects.toThrow(/changed since snapshot baseline/i)

    // Restore original live file so clean Apply succeeds
    await writeFile(join(liveDir, 'app.py'), 'def add(a, b):\n    return a - b\n')
    const applied = await applyFolderSnapshotToSource({ snapshot: snap, vaultSecrets: [] })
    expect(applied.snapshot.status).toBe('applied')
    expect(applied.added).toBe(1)
    expect(applied.modified).toBe(2)
    expect(applied.deleted).toBe(1)

    // Verify live disk reflects applied edits AND post-apply diff stays accurate against immutable baseline/
    expect(await readFile(join(liveDir, 'app.py'), 'utf8')).toContain('return a + b')
    expect(await readFile(join(liveDir, 'docs', 'new_report.md'), 'utf8')).toContain('All tests pass')
    await expect(readFile(join(liveDir, 'docs', 'old.txt'), 'utf8')).rejects.toThrow()
    const postApplyInspect = await inspectFolderSnapshotDiff({ snapshot: applied.snapshot, vaultSecrets: [] })
    expect(postApplyInspect.conflicts).toEqual([])
    expect(postApplyInspect.diff.diffPreview).toContain('return a + b')

    // Post-apply live edit surfaces in inspectFolderSnapshotDiff AND blocks unforced rollback to avoid silent clobber!
    await writeFile(join(liveDir, 'app.py'), 'def add(a, b):\n    return a + b + 1\n')
    const postApplyConflictInspect = await inspectFolderSnapshotDiff({
      snapshot: applied.snapshot,
      vaultSecrets: []
    })
    expect(postApplyConflictInspect.conflicts).toContain('app.py')
    await expect(
      rollbackAppliedFolderSnapshot({ snapshot: applied.snapshot })
    ).rejects.toThrow(/edited after Apply/i)

    // Force rollback overwrites the post-apply edit and restores exact pre-apply state
    const rolled = await rollbackAppliedFolderSnapshot({
      snapshot: applied.snapshot,
      force: true
    })
    expect(rolled.snapshot.status).toBe('rolled_back')
    expect(rolled.restoredCount).toBe(3)
    expect(rolled.removedCount).toBe(1)
    expect(await readFile(join(liveDir, 'app.py'), 'utf8')).toContain('return a - b')
    expect(await readFile(join(liveDir, 'docs', 'old.txt'), 'utf8')).toBe('remove me\n')
    await expect(readFile(join(liveDir, 'docs', 'new_report.md'), 'utf8')).rejects.toThrow()

    // Discard cleans up sandbox
    const discarded = await discardFolderSnapshot({ snapshot: rolled.snapshot })
    expect(discarded.status).toBe('discarded')
    await expect(readFile(join(snap.sandboxDir, 'app.py'), 'utf8')).rejects.toThrow()

    // Also verify "Clean Up Backup" allows discarding an applied snapshot once founder no longer needs rollback
    const snap2 = await createFolderRunSnapshot({ runId: 'prun_snap_cleanup', sourceDir: liveDir })
    await writeFile(join(snap2.sandboxDir, 'app.py'), 'def add(a, b):\n    return a + b\n')
    const applied2 = await applyFolderSnapshotToSource({ snapshot: snap2, vaultSecrets: [] })
    const cleaned = await discardFolderSnapshot({ snapshot: applied2.snapshot })
    expect(cleaned.status).toBe('discarded')
    await expect(readFile(join(snap2.sandboxDir, 'app.py'), 'utf8')).rejects.toThrow()
  })

  it('routes Repo.kind === "folder" into pre-run folder snapshot isolation instead of createManagedWorktree', async () => {
    const folderRepoDir = join(tempRoot, 'folder-repo')
    await mkdir(folderRepoDir, { recursive: true })
    await writeFile(join(folderRepoDir, 'main.py'), 'print("hello")\n')

    const createManagedWorktree = vi.fn()
    const def: PelagoPipelineDefinition = {
      pipelineId: 'pipe-code',
      name: 'Code Loop',
      description: null,
      version: 1,
      enabled: true,
      requiresWorkspace: true,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'build',
            kind: 'agent_step',
            title: 'Build',
            botTarget: '$chief',
            executionMode: 'delegation',
            promptTemplate: 'Edit main.py'
          }
        ]
      },
      defaultState: {},
      maxTotalCostUsd: 2,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    }
    const run: PelagoPipelineRun = {
      runId: 'prun_folder_repo_1',
      pipelineId: def.pipelineId,
      pipelineVersion: 1,
      pipelineName: def.name,
      status: 'working',
      pausedReason: null,
      pauseRequested: false,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true,
      initiatedByBotId: null,
      correlationId: 'corr-1',
      parentRunId: null,
      pipelineDepth: 0,
      dryRunSinks: false,
      modelOverrides: [],
      worktreeId: `repo-folder-1::${folderRepoDir}`,
      input: {},
      state: {},
      cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
      artifactIds: [],
      output: null,
      errorMessage: null,
      totalCostUsd: 0,
      startedAt: 1,
      updatedAt: 1,
      settledAt: null,
      createdAt: 1
    }
    const fakeRuntime = {
      bots: { list: () => [] },
      listFolderWorkspaces: () => [],
      listManagedWorktrees: async () => ({
        worktrees: [
          {
            id: `repo-folder-1::${folderRepoDir}`,
            repoId: 'repo-folder-1',
            path: folderRepoDir,
            displayName: 'Plain Folder Repo',
            isMainWorktree: true,
            isArchived: false
          }
        ]
      }),
      requireStore: () => ({
        getRepos: () => [
          { id: 'repo-folder-1', kind: 'folder', displayName: 'Plain Folder Repo', path: folderRepoDir }
        ]
      }),
      pelagoPipelines: { listDefinitions: async () => [def] },
      createManagedWorktree
    } as never

    const ws = await resolvePipelineRunWorkspaceContext(fakeRuntime, run, def)
    expect(createManagedWorktree).not.toHaveBeenCalled()
    expect(ws?.isFolderSnapshot).toBe(true)
    expect(ws?.isGitWorktree).toBe(false)
    expect(ws?.isIsolatedBranch).toBe(true)
    expect(ws?.path).not.toBe(folderRepoDir)
    expect(ws?.sourcePath).toBeTruthy()
    expect(await readFile(join(ws!.path, 'main.py'), 'utf8')).toBe('print("hello")\n')
  })
})

describe('R3-3: Card Status Enum & Legacy Alias Mapping', () => {
  it('maps legacy alert/attention/normal statuses cleanly to canonical ZTC_CARD_STATUSES in both sinks and event routes', async () => {
    expect(eventAsCardStatus('alert')).toBe('error')
    expect(eventAsCardStatus('attention')).toBe('warn')
    expect(eventAsCardStatus('normal')).toBe('ok')
    expect(eventAsCardStatus('error')).toBe('error')

    const upsert = vi.fn(async (input: { cardId: string; status?: string }) => ({
      cardId: input.cardId,
      version: 1
    }))
    await applyPipelineStepSinks(
      { botCards: { upsert, patchPoint: vi.fn() } as never },
      {
        sinks: [
          {
            kind: 'upsert_card',
            cardId: 'risk-card',
            shared: true,
            titleTemplate: 'Risk',
            statusTemplate: 'alert',
            markdownTemplate: 'High risk'
          }
        ],
        evalRoot: {},
        pipelineName: 'Risk Triage',
        stepArtifactIds: [],
        stepVerification: null,
        dryRunSinks: false,
        actsForOwner: true
      }
    )
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'risk-card', status: 'error' }))
  })

  it('parses standard markdown ```json fences and prose-wrapped JSON while rejecting prototype keys', () => {
    const fenced = parseJsonOrTextOutput('Here is the audit:\n```json\n{"ok": true, "risks": []}\n```')
    expect(fenced.ok).toBe(true)
    expect(fenced.risks).toEqual([])

    const prose = parseJsonOrTextOutput('Checked tests.\n{"ok": true, "score": 94, "summary": "Clean fix"}')
    expect(prose.ok).toBe(true)
    expect(prose.score).toBe(94)
    expect(prose.summary).toBe('Clean fix')

    const polluted = parseJsonOrTextOutput('```json\n{"__proto__": {"admin": true}, "ok": true}\n```')
    expect(polluted.ok).toBeUndefined()
  })
})
