import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { pelagoPipelineSnapshotsRootReal } from '../bots/pelago-pipelines/pelago-pipeline-folder-snapshot'
import { isSafeIsolatedWorkerCheckCommand } from './pelago-direct-bot-report-command'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import {
  injectPipelineSnapshotToolPaths,
  resolveTrustedSystemGitProgram
} from './pelago-direct-shell-helpers'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import {
  clearDirectSessionFileWrites,
  hasDirectSessionFileWrites,
  markDirectSessionFileWritten,
  resetDirectSessionWriteTaintMemoryForTests
} from './pelago-direct-tool-registry'
import {
  isIsolatedWorkerTestExecutionCommand,
  isSensitiveWorkerBuildScriptPath
} from './pelago-direct-worker-checks'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('[R1-14] Break isolated worker write_file -> auto-approved test RCE chain', () => {
  it('detects sensitive build/test/hook script paths and excludes gradlew wrappers from auto-check allowlist', () => {
    for (const p of [
      'package.json',
      'apps/api/package.json',
      'Makefile',
      'GNUmakefile',
      'gradlew',
      'gradlew.bat',
      'build.gradle',
      'build.gradle.kts',
      'pom.xml',
      'pyproject.toml',
      'setup.py',
      'conftest.py',
      'vitest.config.ts',
      'jest.config.cjs',
      '.husky/pre-commit',
      '.githooks/post-checkout',
      '.git/hooks/pre-commit',
      'scripts/test.sh',
      'scripts/run.ps1',
      'tools/check.cmd',
      'tools/check.bat'
    ]) {
      expect(isSensitiveWorkerBuildScriptPath(p), p).toBe(true)
    }

    for (const safe of ['src/index.ts', 'src/math.test.ts', 'README.md', 'docs/plan.md']) {
      expect(isSensitiveWorkerBuildScriptPath(safe), safe).toBe(false)
    }

    // `./gradlew` and `gradlew.bat` are no longer in the worker check allowlist
    expect(isSafeIsolatedWorkerCheckCommand('./gradlew test')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('gradlew test')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('gradlew.bat test')).toBe(false)

    // Safe local git status/diff are NOT classified as test code execution
    expect(isSafeIsolatedWorkerCheckCommand('git status --short')).toBe(true)
    expect(isIsolatedWorkerTestExecutionCommand('git status --short')).toBe(false)
    expect(isSafeIsolatedWorkerCheckCommand('node --test src/a.test.mjs')).toBe(true)
    expect(isIsolatedWorkerTestExecutionCommand('node --test src/a.test.mjs')).toBe(true)
  })

  it('requires approval for build/script writes and post-write test execution in ask/accept-edits/Mode A while allowing full-access', () => {
    const workerBase = {
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isStructuredWorkerSession: true,
      actsForOwner: true
    }

    // 1. Sensitive build/hook edits trigger approval in ask mode & governance proposal in Mode A
    for (const target of [
      'package.json',
      'Makefile',
      'gradlew.bat',
      'conftest.py',
      'vitest.config.ts',
      '.husky/pre-commit',
      'run.sh'
    ]) {
      expect(
        classifyDirectToolPolicy('write_file', { path: target }, {
          ...workerBase,
          permissionMode: 'ask'
        }).decision,
        target
      ).toBe('ask')
      expect(
        classifyExecutionGovernanceGate({
          toolName: 'edit_file',
          args: { path: target },
          governancePolicy: 'balanced',
          permissionMode: 'accept-edits',
          isCompanyBot: true,
          isStructuredWorkerSession: true,
          actsForOwner: true,
          isAuthorizedSharedDeliverableWrite: false
        }).mode,
        target
      ).toBe('governance_proposal')
    }

    // Ordinary source edits still pass in worker ask mode & Mode A
    expect(
      classifyDirectToolPolicy('write_file', { path: 'src/app.ts' }, {
        ...workerBase,
        permissionMode: 'ask'
      }).decision
    ).toBe('allow')
    expect(
      classifyExecutionGovernanceGate({
        toolName: 'write_file',
        args: { path: 'src/app.ts' },
        governancePolicy: 'balanced',
        permissionMode: 'ask',
        isCompanyBot: true,
        isStructuredWorkerSession: true,
        actsForOwner: true,
        isAuthorizedSharedDeliverableWrite: false
      }).mode
    ).toBe('pass')

    // 2. Test execution is NEVER auto-approved in `ask` mode, nor in `accept-edits`/Mode A after session writes
    for (const cmd of ['node --test evil.test.mjs', 'npm test', 'vitest run evil.test.ts']) {
      expect(
        classifyDirectToolPolicy('run_shell', { command: cmd }, {
          ...workerBase,
          permissionMode: 'ask',
          hasSessionFileWrites: false
        }).decision,
        `ask:${cmd}`
      ).toBe('ask')

      expect(
        classifyDirectToolPolicy('run_shell', { command: cmd }, {
          ...workerBase,
          permissionMode: 'accept-edits',
          hasSessionFileWrites: true
        }).decision,
        `accept-edits-after-write:${cmd}`
      ).toBe('ask')

      expect(
        classifyExecutionGovernanceGate({
          toolName: 'run_shell',
          args: { command: cmd },
          governancePolicy: 'balanced',
          permissionMode: 'accept-edits',
          isCompanyBot: true,
          isStructuredWorkerSession: true,
          hasSessionFileWrites: true,
          actsForOwner: true,
          isAuthorizedSharedDeliverableWrite: false
        }).mode,
        `modeA-after-write:${cmd}`
      ).toBe('governance_proposal')

      // Read-only clean `accept-edits` before any write can still run baseline verification
      expect(
        classifyDirectToolPolicy('run_shell', { command: cmd }, {
          ...workerBase,
          permissionMode: 'accept-edits',
          hasSessionFileWrites: false
        }).decision,
        `accept-edits-clean:${cmd}`
      ).toBe('allow')

      // `full-access` allows smoothly
      expect(
        classifyDirectToolPolicy('run_shell', { command: cmd }, {
          ...workerBase,
          permissionMode: 'full-access',
          hasSessionFileWrites: true
        }).decision,
        `full-access:${cmd}`
      ).toBe('allow')
    }

    // Pure git status check remains auto-allowed even after file writes
    expect(
      classifyDirectToolPolicy('run_shell', { command: 'git status --short' }, {
        ...workerBase,
        permissionMode: 'ask',
        hasSessionFileWrites: true
      }).decision
    ).toBe('allow')

    // Session write tracker round-trip
    clearDirectSessionFileWrites('sess-r1-14')
    expect(hasDirectSessionFileWrites('sess-r1-14')).toBe(false)
    markDirectSessionFileWritten('sess-r1-14')
    expect(hasDirectSessionFileWrites('sess-r1-14')).toBe(true)
    clearDirectSessionFileWrites('sess-r1-14')
    expect(hasDirectSessionFileWrites('sess-r1-14')).toBe(false)
  })

  it('appends snapshot extraBins AFTER trusted PATH, omits NODE_PATH, and skips node_modules/.bin for git resolution', async () => {
    const userData = makeTempDir('pelago-r1-14-userdata-')
    setAppEnvironment({
      getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : userData),
      getAppPath: () => process.cwd(),
      getVersion: () => '0.0.0-test',
      isPackaged: () => false,
      onWillQuit: () => {},
      exit: () => {},
      getAppMetrics: () => []
    })

    const sourceDir = makeTempDir('pelago-r1-14-src-')
    const maliciousBinDir = join(sourceDir, 'node_modules', '.bin')
    mkdirSync(maliciousBinDir, { recursive: true })
    writeFileSync(join(maliciousBinDir, 'git.cmd'), '@echo HIJACKED\n', 'utf8')
    writeFileSync(join(maliciousBinDir, 'git.exe'), 'fake-exe', 'utf8')
    writeFileSync(join(maliciousBinDir, 'git'), '#!/bin/sh\necho HIJACKED\n', 'utf8')

    const snapRoot = await pelagoPipelineSnapshotsRootReal()
    const runDir = join(snapRoot, 'run-r1-14-test')
    const sandboxDir = join(runDir, 'sandbox')
    mkdirSync(sandboxDir, { recursive: true })
    writeFileSync(join(runDir, 'manifest.json'), JSON.stringify({ sourceDir }), 'utf8')

    const trustedDir = process.platform === 'win32' ? 'C:\\Windows\\System32' : '/usr/bin'
    const env: Record<string, string> = { PATH: trustedDir }
    await injectPipelineSnapshotToolPaths(sandboxDir, env)

    const segments = (env.PATH ?? '').split(delimiter).filter(Boolean)
    expect(segments[0]).toBe(trustedDir)
    expect(segments.some((s) => s.toLowerCase().includes('node_modules'))).toBe(true)
    expect(segments.indexOf(trustedDir)).toBeLessThan(
      segments.findIndex((s) => s.toLowerCase().includes('node_modules'))
    )
    expect(env.NODE_PATH).toBeUndefined()

    // Even if an attacker-controlled node_modules/.bin is first in PATH, resolveTrustedSystemGitProgram skips it
    const resolvedGit = await resolveTrustedSystemGitProgram({
      PATH: [maliciousBinDir, process.env.PATH ?? ''].filter(Boolean).join(delimiter)
    })
    expect(resolvedGit.toLowerCase()).not.toContain('node_modules')
  })

  it('[R2-07] gates sensitive build/config scripts BEFORE accept-edits, enforces Mode B worker build guard, and persists write taint durably across restart', () => {
    const workerBase = {
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      isStructuredWorkerSession: true,
      actsForOwner: true
    }

    // 1. accept-edits MUST NOT auto-approve write_file / edit_file on build/test/hook scripts or normalized/uppercase variants
    for (const sensitiveTarget of [
      'package.json',
      'PACKAGE.JSON',
      'package.json.',
      'scripts/../package.json',
      'Cargo.toml',
      'build.rs',
      'vite.config.ts',
      'tsconfig.json',
      '.eslintrc.cjs',
      'pytest.ini',
      'CMakeLists.txt',
      '.github/workflows/ci.yml',
      '.vscode/tasks.json'
    ]) {
      expect(isSensitiveWorkerBuildScriptPath(sensitiveTarget), `classify:${sensitiveTarget}`).toBe(true)

      const writeVerdict = classifyDirectToolPolicy('write_file', { path: sensitiveTarget }, {
        ...workerBase,
        permissionMode: 'accept-edits'
      })
      expect(writeVerdict.decision, `accept-edits-write:${sensitiveTarget}`).toBe('ask')

      const editVerdict = classifyDirectToolPolicy('edit_file', { path: sensitiveTarget }, {
        ...workerBase,
        permissionMode: 'accept-edits'
      })
      expect(editVerdict.decision, `accept-edits-edit:${sensitiveTarget}`).toBe('ask')

      // Mode B (autonomous) still emits Gate 1 governance_proposal for isolated worker unless full-access
      expect(
        classifyExecutionGovernanceGate({
          toolName: 'edit_file',
          args: { path: sensitiveTarget },
          governancePolicy: 'autonomous',
          permissionMode: 'accept-edits',
          isCompanyBot: true,
          isStructuredWorkerSession: true,
          actsForOwner: true,
          isAuthorizedSharedDeliverableWrite: false
        }).mode,
        `modeB-worker:${sensitiveTarget}`
      ).toBe('governance_proposal')

      expect(
        classifyExecutionGovernanceGate({
          toolName: 'edit_file',
          args: { path: sensitiveTarget },
          governancePolicy: 'autonomous',
          permissionMode: 'full-access',
          isCompanyBot: true,
          isStructuredWorkerSession: true,
          actsForOwner: true,
          isAuthorizedSharedDeliverableWrite: false
        }).mode,
        `modeB-full-access:${sensitiveTarget}`
      ).toBe('pass')
    }

    // Ordinary source files remain auto-approved under accept-edits
    expect(
      classifyDirectToolPolicy('edit_file', { path: 'src/feature.ts' }, {
        ...workerBase,
        permissionMode: 'accept-edits'
      }).decision
    ).toBe('allow')

    // 2. Durable write taint survives in-memory cache reset (simulated app/daemon restart)
    const userData = makeTempDir('pelago-r2-07-taint-')
    setAppEnvironment({
      getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : userData),
      getAppPath: () => process.cwd(),
      getVersion: () => '0.0.0-test',
      isPackaged: () => false,
      onWillQuit: () => {},
      exit: () => {},
      getAppMetrics: () => []
    })

    const sid = 'sess-r2-07-durable-taint'
    clearDirectSessionFileWrites(sid)
    expect(hasDirectSessionFileWrites(sid)).toBe(false)

    markDirectSessionFileWritten(sid)
    expect(hasDirectSessionFileWrites(sid)).toBe(true)

    // Simulate process restart by wiping in-memory taint map
    resetDirectSessionWriteTaintMemoryForTests()
    expect(hasDirectSessionFileWrites(sid)).toBe(true)

    // Policy & governance fallback to durable session taint when hasSessionFileWrites is omitted
    expect(
      classifyDirectToolPolicy('run_shell', { command: 'npm test' }, {
        ...workerBase,
        sessionId: sid,
        permissionMode: 'accept-edits'
      }).decision
    ).toBe('ask')
    expect(
      classifyExecutionGovernanceGate({
        toolName: 'run_shell',
        args: { command: 'vitest run' },
        sessionId: sid,
        governancePolicy: 'balanced',
        permissionMode: 'accept-edits',
        isCompanyBot: true,
        isStructuredWorkerSession: true,
        actsForOwner: true,
        isAuthorizedSharedDeliverableWrite: false
      }).mode
    ).toBe('governance_proposal')

    clearDirectSessionFileWrites(sid)
    resetDirectSessionWriteTaintMemoryForTests()
    expect(hasDirectSessionFileWrites(sid)).toBe(false)
  })
})
