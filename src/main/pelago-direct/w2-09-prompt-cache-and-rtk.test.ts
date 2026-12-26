// Tests for Wave 1 Bonus (Prompt-Cache Prefix Byte-Identity) & W2-09 Safe Post-Policy RTK Shell Output Compressor.
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PelagoModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import {
  buildSafeReadOnlyGitArgv,
  READONLY_GIT_NEGATIVE_PATHSPECS
} from './pelago-direct-readonly-shell'
import {
  compressPostScrubShellOutput,
  detectRtkCommandFamily,
  recordRtkCompressionToFinopsLedger
} from './pelago-direct-rtk-output-filter'
import { PELAGO_MODEL_LEDGER_OPS } from '../bots/db-worker/pelago-model-ledger-ops'
import { LocalWorkspaceBridge } from './workspace-bridge/local-workspace-bridge'
import { runDirectSandboxedShell } from './pelago-direct-shell-runner'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import {
  buildDirectTurnDynamicClockTail,
  buildDirectTurnSystemPrompts
} from './pelago-direct-turn-prompts'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('Wave 1 Bonus: Prompt-Cache static system prompt prefix stability', () => {
  it('produces byte-identical system prompts across turns >= 5 seconds apart in default, compact, and chat-only modes', () => {
    const t1 = new Date(2026, 11, 26, 14, 10, 12)
    const t2 = new Date(2026, 11, 26, 14, 10, 19) // +7 seconds
    const t3 = new Date(2026, 11, 26, 18, 55, 59) // +4h45m same calendar day

    const common = {
      hasExposedMcp: true,
      hasWebAccess: true,
      hasControlledBrowser: true,
      hasVaultProxy: true,
      hasA2aCollab: true,
      liveStandingInstructions: 'Standing charter: always verify facts before publishing.'
    }

    for (const variant of [
      { compactMode: false, toolsDisabled: false },
      { compactMode: true, toolsDisabled: false, deferredToolCategories: ['browser', 'a2a'] },
      { compactMode: false, toolsDisabled: true }
    ]) {
      const p1 = buildDirectTurnSystemPrompts({ ...common, ...variant, now: t1 })
      const p2 = buildDirectTurnSystemPrompts({ ...common, ...variant, now: t2 })
      const p3 = buildDirectTurnSystemPrompts({ ...common, ...variant, now: t3 })

      expect(JSON.stringify(p1)).toBe(JSON.stringify(p2))
      expect(JSON.stringify(p1)).toBe(JSON.stringify(p3))
      // Static prefix must carry date-only YYYY-MM-DD and zero HH:MM:SS per-second drift.
      expect(p1.join('\n')).toContain('2026-12-26')
      expect(p1.join('\n')).not.toMatch(/\b\d{2}:\d{2}:\d{2}\b/)
    }
  })

  it('places exact clock time strictly in the non-cached tail block when includeExactClockTail is enabled', () => {
    const t1 = new Date(2026, 11, 26, 9, 0, 0)
    const t2 = new Date(2026, 11, 26, 9, 0, 8)
    const p1 = buildDirectTurnSystemPrompts({
      hasExposedMcp: false,
      liveStandingInstructions: 'Company charter rules.',
      now: t1,
      includeExactClockTail: true
    })
    const p2 = buildDirectTurnSystemPrompts({
      hasExposedMcp: false,
      liveStandingInstructions: 'Company charter rules.',
      now: t2,
      includeExactClockTail: true
    })

    expect(p1.length).toBe(p2.length)
    // Every element BEFORE the final dynamic tail is 100% byte-identical.
    expect(p1.slice(0, -1)).toEqual(p2.slice(0, -1))
    expect(p1.at(-1)).toBe(buildDirectTurnDynamicClockTail(t1))
    expect(p2.at(-1)).toBe(buildDirectTurnDynamicClockTail(t2))
    expect(p1.at(-1)).not.toBe(p2.at(-1))
  })
})

describe('W2-09 Safe Post-Policy RTK Shell Output Compressor (Tension B)', () => {
  it('compresses noisy vitest, tsc, and git diff outputs by >= 60% while preserving all errors, traces, paths, and counts', () => {
    const noisyVitest = [
      '\u001b[32mRUN  v5.1.0 /repo\u001b[0m',
      ...Array.from(
        { length: 120 },
        (_, i) =>
          ` \u001b[32m\u2713\u001b[0m src/main/module-${i}/feature-${i}.test.ts (14 tests) 23ms`
      ),
      ' \u001b[31mFAIL\u001b[0m src/main/auth/token-refresh.test.ts > refreshes expired token',
      'AssertionError: expected 401 to be 200',
      '    at src/main/auth/token-refresh.test.ts:48:19',
      ' Test Files  1 failed | 120 passed (121)',
      '      Tests  1 failed | 1680 passed (1681)',
      '   Duration  4.12s'
    ].join('\n')

    const vitestRes = compressPostScrubShellOutput({
      originalCommand: 'pnpm exec vitest run --config config/vitest.config.ts',
      stdout: noisyVitest,
      stderr: '',
      enabled: true
    })
    expect(vitestRes.metrics.applied).toBe(true)
    expect(vitestRes.metrics.family).toBe('vitest')
    expect(vitestRes.metrics.savingsPercent).toBeGreaterThanOrEqual(60)
    expect(vitestRes.stdout).toContain('FAIL src/main/auth/token-refresh.test.ts')
    expect(vitestRes.stdout).toContain('AssertionError: expected 401 to be 200')
    expect(vitestRes.stdout).toContain('at src/main/auth/token-refresh.test.ts:48:19')
    expect(vitestRes.stdout).toContain('Test Files  1 failed | 120 passed (121)')

    const noisyTsc = [
      ...Array.from({ length: 80 }, (_, i) => `Checking file src/main/feature-${i}.ts ...`),
      ...Array.from(
        { length: 20 },
        () => 'src/main/router.ts(42,11): error TS2322: Type string is not assignable to type number.'
      ),
      'src/main/store.ts(88,5): error TS2345: Argument of type null is not assignable.',
      'Found 2 errors in 2 files.'
    ].join('\n')
    const tscRes = compressPostScrubShellOutput({
      originalCommand: 'pnpm run tc:node',
      stdout: noisyTsc,
      stderr: '',
      enabled: true
    })
    expect(tscRes.metrics.applied).toBe(true)
    expect(tscRes.metrics.savingsPercent).toBeGreaterThanOrEqual(60)
    expect(tscRes.stdout).toContain('src/main/router.ts(42,11): error TS2322')
    expect(tscRes.stdout).toContain('src/main/store.ts(88,5): error TS2345')
    expect(tscRes.stdout).toContain('Found 2 errors in 2 files.')

    const noisyDiff = [
      'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml',
      ...Array.from({ length: 180 }, (_, i) => `+  pkg-${i}@1.0.${i}: resolution integrity sha512-abc`),
      'diff --git a/src/app.ts b/src/app.ts',
      'index 1111111..2222222 100644',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -10,20 +10,20 @@ export function run() {',
      ...Array.from({ length: 30 }, (_, i) => ` const unchangedContextLine${i} = ${i}`),
      '-  return oldValue()',
      '+  return safeNewValue()',
      ' 2 files changed, 181 insertions(+), 1 deletion(-)'
    ].join('\n')
    const diffRes = compressPostScrubShellOutput({
      originalCommand: 'git diff',
      stdout: noisyDiff,
      stderr: '',
      enabled: true
    })
    expect(diffRes.metrics.applied).toBe(true)
    expect(diffRes.metrics.savingsPercent).toBeGreaterThanOrEqual(60)
    expect(diffRes.stdout).toContain('diff --git a/src/app.ts b/src/app.ts')
    expect(diffRes.stdout).toContain('-  return oldValue()')
    expect(diffRes.stdout).toContain('+  return safeNewValue()')
    expect(diffRes.stdout).toContain('2 files changed, 181 insertions(+), 1 deletion(-)')
  })

  it('never rewrites commands pre-policy, preserves READONLY_GIT_NEGATIVE_PATHSPECS, scrubs secrets before RTK, and logs honest FinOps savings', async () => {
    // 1. Policy & safe read-only git argv stay 100% untouched on original command.
    const policy = classifyDirectToolPolicy(
      'run_shell',
      { command: 'git diff' },
      {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: 'look-around',
        alwaysAllowed: new Set()
      }
    )
    expect(policy.decision).toBe('allow')
    const safeArgv = buildSafeReadOnlyGitArgv('git diff')
    expect(safeArgv).not.toBeNull()
    for (const negSpec of READONLY_GIT_NEGATIVE_PATHSPECS) {
      expect(safeArgv).toContain(negSpec)
    }
    expect(detectRtkCommandFamily('git diff')).toBe('git_diff')

    // 2. End-to-end real git diff in temp repo with tracked `.env` & synthetic secret + FinOps ledger recording.
    const repo = await mkdtemp(join(tmpdir(), 'pelago-rtk-git-'))
    tempDirs.push(repo)
    const fakeSecret = ['sk', 'proj', 'RtkVaultSecret1234567890'].join('-')
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'test@pelago.local'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Pelago Test'], { cwd: repo })
    await writeFile(join(repo, '.env'), `API_KEY=${fakeSecret}\n`, 'utf8')
    await writeFile(
      join(repo, 'pnpm-lock.yaml'),
      `${Array.from({ length: 80 }, (_, i) => `pkg-${i}: 1.0.0`).join('\n')}\n`,
      'utf8'
    )
    await writeFile(join(repo, 'index.ts'), 'export const v = 1\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo })

    await writeFile(join(repo, '.env'), `API_KEY=${fakeSecret}_CHANGED\n`, 'utf8')
    await writeFile(
      join(repo, 'pnpm-lock.yaml'),
      `${Array.from({ length: 80 }, (_, i) => `pkg-${i}: 2.0.${i}`).join('\n')}\n`,
      'utf8'
    )
    await writeFile(join(repo, 'index.ts'), `export const v = 2 // ${fakeSecret}\n`, 'utf8')

    const ledger = PelagoModelLedgerStore.open(':memory:')
    try {
      const shellRes = await runDirectSandboxedShell({
        launchDirectory: repo,
        sessionId: 'sess-rtk-1',
        command: 'git diff',
        vaultSecrets: [fakeSecret],
        rtkOutputCompression: true,
        rtkFinopsLedger: ledger
      })

      expect(shellRes.exitCode).toBe(0)
      // Negative pathspecs excluded `.env` completely, and secret in `index.ts` was scrubbed BEFORE RTK.
      expect(shellRes.combinedText).not.toContain('.env')
      expect(shellRes.combinedText).not.toContain(fakeSecret)
      expect(shellRes.combinedText).toContain('diff --git a/index.ts b/index.ts')
      expect(shellRes.combinedText).toContain('exit_code=0')
      expect(shellRes.rtkCompression?.applied).toBe(true)
      expect(shellRes.rtkCompression!.savedTokens).toBeGreaterThan(0)

      const finops = ledger.summarizeUsage({ windowDays: 7 })
      expect(finops.outputCompressionSavings?.events).toBe(1)
      expect(finops.outputCompressionSavings?.savedTokens).toBe(shellRes.rtkCompression!.savedTokens)
      expect(finops.outputCompressionSavings?.byFamily[0]?.commandFamily).toBe('git_diff')

      // Recording zero savings is strictly rejected (honest FinOps ledger).
      expect(
        recordRtkCompressionToFinopsLedger(
          ledger,
          {
            family: 'vitest',
            applied: false,
            rawChars: 50,
            compressedChars: 50,
            estimatedRawTokens: 13,
            estimatedCompressedTokens: 13,
            savedTokens: 0,
            savingsPercent: 0
          },
          { sessionId: 'sess-rtk-1' }
        )
      ).toBe(false)

      // Live wiring: LocalWorkspaceBridge.runCommand forwards rtkOutputCompression + rtkFinopsLedger
      // AND PELAGO_MODEL_LEDGER_OPS exposes recordOutputCompressionEvent for off-main-thread workers.
      expect(PELAGO_MODEL_LEDGER_OPS).toContain('recordOutputCompressionEvent')
      const bridge = new LocalWorkspaceBridge(repo)
      const bridgeRes = await bridge.runCommand({
        sessionId: 'sess-rtk-bridge',
        command: 'git diff',
        vaultSecrets: [fakeSecret],
        rtkOutputCompression: true,
        rtkFinopsLedger: ledger
      })
      expect(bridgeRes.exitCode).toBe(0)
      expect(bridgeRes.combinedText).not.toContain(fakeSecret)
      expect(bridgeRes.rtkCompression?.applied).toBe(true)
      const afterBridge = ledger.summarizeUsage({ windowDays: 7 })
      expect(afterBridge.outputCompressionSavings?.events).toBe(2)
    } finally {
      ledger.close()
    }
  })
})
