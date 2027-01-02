#!/usr/bin/env node
// Automated Windows NSIS compile (-WX) & transactional rollback verification runner.
// Compiles config/nsis/pelago-installer-test-harness.nsi (which includes pelago-installer.nsh)
// in installer, one-click+C# banner, and uninstaller modes, then executes real Windows
// upgrade/rollback scenarios and asserts byte-for-byte restoration.

import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  TEST_UNINSTALL_KEY,
  V1_FIXTURE_FILES,
  assert,
  assertMatchesV1,
  cleanTestRegistry,
  compileHarness,
  hashDirectory,
  holdReadShareLock,
  readRegValue,
  resolveNsisToolset,
  runInstaller,
  seedV1Registry,
  writeFileTree
} from './rollback-verification-helpers.mjs'
import { verifyFormerInstall } from './verify-former-install.mjs'
import { verifyInstallerLanguage, verifyInstallerWindows } from './verify-installer-windows.mjs'

/** The line of `whoami /priv` that decides whether denied rights count for this process. */
function privileges() {
  const { stdout } = spawnSync('whoami.exe', ['/priv'], { encoding: 'utf8' })
  return stdout.split(/\r?\n/).find((line) => line.includes('SeRestorePrivilege')) ?? 'no SeRestorePrivilege'
}

async function main() {
  assert(process.platform === 'win32', 'run-rollback-verification.mjs must run on Windows')

  const workDir = mkdtempSync(join(tmpdir(), 'pelago-nsis-verify-'))
  const toolset = await resolveNsisToolset()
  console.log(`[pelago-installer-verify] Using makensis: ${toolset.makensisPath}`)

  try {
    // 1. Strict -WX compilation checks across ALL three build targets.
    const installerExe = join(workDir, 'pelago-harness-installer.exe')
    const oneClickExe = join(workDir, 'pelago-harness-oneclick.exe')
    const uninstallerExe = join(workDir, 'pelago-harness-uninstaller.exe')

    console.log('[pelago-installer-verify] Compiling installer harness (-WX)...')
    compileHarness(toolset, installerExe)
    console.log('[pelago-installer-verify] Compiling ONE_CLICK + C# banner harness (-WX)...')
    compileHarness(toolset, oneClickExe, ['-DONE_CLICK'])
    console.log('[pelago-installer-verify] Compiling BUILD_UNINSTALLER harness (-WX)...')
    compileHarness(toolset, uninstallerExe, ['-DBUILD_UNINSTALLER'])
    console.log(`[pelago-installer-verify] Started with: ${privileges()}`)
    console.log('[pelago-installer-verify] All 3 NSIS -WX compile targets passed with 0 warnings!')

    // 2. Scenario A: Simulated verification failure via CLI flag /PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL
    {
      const instDir = join(workDir, 'Pelago Install With Spaces')
      const logPath = join(workDir, 'scenario-cli-flag.log')
      writeFileTree(instDir, V1_FIXTURE_FILES)
      const v1Hashes = hashDirectory(instDir)
      writeFileTree(join(instDir, 'userData'), { 'profile.json': '{"keep":true}' })
      seedV1Registry(instDir)

      const exitCode = runInstaller(installerExe, {
        instDir,
        extraArgs: ['/PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL'],
        env: { PELAGO_INSTALL_LOG: logPath, HARNESS_PAYLOAD: 'healthy' }
      })
      assert(exitCode === 2, `CLI flag rollback expected exit 2, got ${exitCode}`)
      assertMatchesV1(instDir, v1Hashes, 'CLI flag rollback')
      assert(
        readFileSync(join(instDir, 'userData', 'profile.json'), 'utf8') === '{"keep":true}',
        'CLI flag rollback: userData folder was altered'
      )
      const restoredVer = readRegValue(TEST_UNINSTALL_KEY, 'DisplayVersion')
      const logText = readFileSync(logPath, 'utf8')
      assert(
        restoredVer === '0.1.31',
        `CLI flag rollback: registry DisplayVersion not restored to 0.1.31 (got ${JSON.stringify(restoredVer)})\n--- LOG ---\n${logText}`
      )
      assert(
        logText.includes('simulated_upgrade_verify_failure') &&
          logText.includes('rollback_restore_verified ok=1'),
        `CLI flag rollback: missing expected log markers:\n${logText}`
      )
      console.log(
        '[pelago-installer-verify] PASS: Scenario A (CLI flag /PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL + spaces + userData guard)'
      )
    }

    // 3. Scenario B: Simulated verification failure via env PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL=1
    {
      const instDir = join(workDir, 'scenario-env-flag')
      const logPath = join(workDir, 'scenario-env-flag.log')
      writeFileTree(instDir, V1_FIXTURE_FILES)
      const v1Hashes = hashDirectory(instDir)
      seedV1Registry(instDir)

      const exitCode = runInstaller(installerExe, {
        instDir,
        env: {
          PELAGO_INSTALL_LOG: logPath,
          PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL: '1',
          HARNESS_PAYLOAD: 'healthy'
        }
      })
      assert(exitCode === 2, `Env flag rollback expected exit 2, got ${exitCode}`)
      assertMatchesV1(instDir, v1Hashes, 'Env flag rollback')
      assert(
        readRegValue(TEST_UNINSTALL_KEY, 'DisplayVersion') === '0.1.31',
        'Env flag rollback: registry DisplayVersion not restored to 0.1.31'
      )
      console.log(
        '[pelago-installer-verify] PASS: Scenario B (env PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL=1)'
      )
    }

    // 4. Scenario C: Real integrity failures (0-byte exe, 0-byte asar, missing CLI entry, missing pelago.exe)
    for (const [mode, expectedReason] of [
      ['corrupt_exe', 'missing_or_empty_exe'],
      ['corrupt_asar', 'missing_or_empty_app_bundle'],
      ['corrupt_cli', 'missing_or_empty_cli_entry'],
      ['corrupt_launcher', 'missing_or_empty_cli_launcher']
    ]) {
      const instDir = join(workDir, `scenario-${mode}`)
      const logPath = join(workDir, `scenario-${mode}.log`)
      writeFileTree(instDir, V1_FIXTURE_FILES)
      const v1Hashes = hashDirectory(instDir)
      seedV1Registry(instDir)

      const exitCode = runInstaller(installerExe, {
        instDir,
        env: { PELAGO_INSTALL_LOG: logPath, HARNESS_PAYLOAD: mode }
      })
      assert(exitCode === 2, `${mode} rollback expected exit 2, got ${exitCode}`)
      assertMatchesV1(instDir, v1Hashes, mode)
      const logText = readFileSync(logPath, 'utf8')
      assert(
        logText.includes(`reason=${expectedReason}`),
        `${mode}: expected log reason ${expectedReason}, got:\n${logText}`
      )
      console.log(`[pelago-installer-verify] PASS: Scenario C (${mode} -> ${expectedReason})`)
    }

    // 5. Scenario D: Partial old-uninstaller failure triggers customUnInstallCheck rollback
    {
      const instDir = join(workDir, 'scenario-uninstall-fail')
      const logPath = join(workDir, 'scenario-uninstall-fail.log')
      writeFileTree(instDir, V1_FIXTURE_FILES)
      const v1Hashes = hashDirectory(instDir)
      seedV1Registry(instDir)

      const exitCode = runInstaller(installerExe, {
        instDir,
        env: { PELAGO_INSTALL_LOG: logPath, HARNESS_SIMULATE_UNINSTALL_FAIL: '1' }
      })
      assert(exitCode === 2, `uninstall-fail rollback expected exit 2, got ${exitCode}`)
      assertMatchesV1(instDir, v1Hashes, 'uninstall-fail')
      console.log(
        '[pelago-installer-verify] PASS: Scenario D (partial old-uninstaller failure rollback)'
      )
    }

    // 6. Scenario E: Healthy upgrade v1 -> v2 (with stale leftover .pelago-backup & .tmp dirs)
    {
      const instDir = join(workDir, 'scenario-healthy-upgrade')
      const logPath = join(workDir, 'scenario-healthy-upgrade.log')
      writeFileTree(instDir, V1_FIXTURE_FILES)
      writeFileTree(`${instDir}.pelago-backup`, { 'stale.txt': 'old leftover backup' })
      writeFileTree(`${instDir}.pelago-backup.tmp`, { 'stale-tmp.txt': 'old leftover tmp' })
      seedV1Registry(instDir)

      const exitCode = runInstaller(installerExe, {
        instDir,
        env: { PELAGO_INSTALL_LOG: logPath, HARNESS_PAYLOAD: 'healthy' }
      })
      assert(exitCode === 0, `Healthy upgrade expected exit 0, got ${exitCode}`)
      assert(
        readFileSync(join(instDir, 'Pelago.exe'), 'utf8') === 'PELAGO_V2_BINARY_PAYLOAD',
        'Healthy upgrade: Pelago.exe not updated to v2'
      )
      assert(
        readFileSync(join(instDir, 'resources', 'app.asar'), 'utf8') ===
          'PELAGO_V2_ASAR_ARCHIVE_BYTES',
        'Healthy upgrade: app.asar not updated to v2'
      )
      assert(!existsSync(`${instDir}.pelago-backup`), 'Healthy upgrade: .pelago-backup not cleaned')
      assert(
        !existsSync(`${instDir}.pelago-backup.tmp`),
        'Healthy upgrade: .pelago-backup.tmp not cleaned'
      )
      assert(
        readRegValue(TEST_UNINSTALL_KEY, 'DisplayVersion') === '0.2.0',
        'Healthy upgrade: registry DisplayVersion not updated to 0.2.0'
      )
      const logText = readFileSync(logPath, 'utf8')
      assert(
        logText.includes('upgrade_verify_passed') &&
          logText.includes('upgrade_commit_backup_cleanup ok=1'),
        `Healthy upgrade: missing expected log markers:\n${logText}`
      )
      console.log(
        '[pelago-installer-verify] PASS: Scenario E (healthy upgrade + stale backup cleanup)'
      )
    }

    // 7. Scenario F: Crash-recovery adoption (missing $INSTDIR\Pelago.exe + valid existing .pelago-backup)
    {
      const instDir = join(workDir, 'scenario-crash-recovery')
      const logPath = join(workDir, 'scenario-crash-recovery.log')
      mkdirSync(instDir, { recursive: true })
      const backupDir = `${instDir}.pelago-backup`
      writeFileTree(backupDir, {
        ...V1_FIXTURE_FILES,
        '.pelago-backup-ready': 'pelago-backup-ready version=0.1.31'
      })
      const v1Hashes = new Map(
        [...hashDirectory(backupDir).entries()].filter(([rel]) => rel !== '.pelago-backup-ready')
      )
      cleanTestRegistry()

      const exitCode = runInstaller(installerExe, {
        instDir,
        extraArgs: ['/PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL'],
        env: { PELAGO_INSTALL_LOG: logPath, HARNESS_PAYLOAD: 'healthy' }
      })
      assert(exitCode === 2, `Crash recovery expected exit 2, got ${exitCode}`)
      assertMatchesV1(instDir, v1Hashes, 'crash-recovery')
      const logText = readFileSync(logPath, 'utf8')
      assert(
        logText.includes('backup_adopted_crash_recovery'),
        `Crash recovery: expected adoption log marker:\n${logText}`
      )
      console.log('[pelago-installer-verify] PASS: Scenario F (crash-recovery backup adoption)')
    }

    // 8. Scenario G: Fresh install with unpacked app layout
    {
      const instDir = join(workDir, 'scenario-fresh-unpacked')
      const logPath = join(workDir, 'scenario-fresh-unpacked.log')
      cleanTestRegistry()

      const exitCode = runInstaller(installerExe, {
        instDir,
        env: { PELAGO_INSTALL_LOG: logPath, HARNESS_PAYLOAD: 'unpacked_layout' }
      })
      assert(exitCode === 0, `Fresh unpacked install expected exit 0, got ${exitCode}`)
      assert(
        existsSync(join(instDir, 'resources', 'app', 'package.json')),
        'Fresh unpacked install: package.json missing'
      )
      assert(
        !existsSync(`${instDir}.pelago-backup`),
        'Fresh unpacked install: unexpected backup dir'
      )
      console.log(
        '[pelago-installer-verify] PASS: Scenario G (fresh install + unpacked app layout)'
      )
    }

    // 9. Scenario H: Read-only v1 files survive rollback & backup cleanup succeeds cleanly
    {
      const instDir = join(workDir, 'scenario-readonly-files')
      const logPath = join(workDir, 'scenario-readonly-files.log')
      writeFileTree(instDir, {
        ...V1_FIXTURE_FILES,
        'resources/readonly-asset.txt': 'PELAGO_V1_READONLY_CONTENT'
      })
      const roFile = join(instDir, 'resources', 'readonly-asset.txt')
      chmodSync(roFile, 0o444)
      const v1Hashes = hashDirectory(instDir)
      seedV1Registry(instDir)

      const exitCode = runInstaller(installerExe, {
        instDir,
        extraArgs: ['/PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL'],
        env: { PELAGO_INSTALL_LOG: logPath, HARNESS_PAYLOAD: 'healthy' }
      })
      assert(exitCode === 2, `Read-only rollback expected exit 2, got ${exitCode}`)
      assertMatchesV1(instDir, v1Hashes, 'readonly-files')
      chmodSync(roFile, 0o666)
      console.log(
        '[pelago-installer-verify] PASS: Scenario H (read-only v1 files rollback + backup cleanup)'
      )
    }

    // 10. Scenario I: Fresh install corruption fails cleanly in /S silent mode without blocking
    {
      const instDir = join(workDir, 'scenario-fresh-corrupt')
      const logPath = join(workDir, 'scenario-fresh-corrupt.log')
      cleanTestRegistry()

      const exitCode = runInstaller(installerExe, {
        instDir,
        env: { PELAGO_INSTALL_LOG: logPath, HARNESS_PAYLOAD: 'corrupt_exe' }
      })
      assert(exitCode === 2, `Fresh corrupt install expected exit 2, got ${exitCode}`)
      const logText = readFileSync(logPath, 'utf8')
      assert(
        logText.includes('reason=missing_or_empty_exe hasBackup=0'),
        `Fresh corrupt install: missing expected log entry:\n${logText}`
      )
      console.log(
        '[pelago-installer-verify] PASS: Scenario I (fresh install corruption silent non-blocking abort)'
      )
    }

    // 11. Scenario J: Locked file during rollback restores all unlocked files/dirs best-effort & preserves backup
    {
      const instDir = join(workDir, 'scenario-locked-file-rollback')
      const logPath = join(workDir, 'scenario-locked-file-rollback.log')
      writeFileTree(instDir, V1_FIXTURE_FILES)
      const v1Hashes = hashDirectory(instDir)
      seedV1Registry(instDir)

      const releaseLock = await holdReadShareLock(join(instDir, 'ffmpeg.dll'))
      try {
        const exitCode = runInstaller(installerExe, {
          instDir,
          env: { PELAGO_INSTALL_LOG: logPath, HARNESS_SIMULATE_UNINSTALL_FAIL: '1' }
        })
        assert(exitCode === 2, `Locked-file rollback expected exit 2, got ${exitCode}`)
      } finally {
        await releaseLock()
      }

      const actualHashes = hashDirectory(instDir)
      for (const [rel, expectedHash] of v1Hashes.entries()) {
        assert(actualHashes.has(rel), `Locked-file rollback: missing restored v1 file ${rel}`)
        assert(
          actualHashes.get(rel) === expectedHash,
          `Locked-file rollback: SHA-256 mismatch on ${rel}`
        )
      }
      const backupDir = `${instDir}.pelago-backup`
      assert(
        existsSync(join(backupDir, '.pelago-backup-ready')) &&
          existsSync(join(backupDir, 'Pelago.exe')),
        'Locked-file rollback: backup directory was deleted despite incomplete file copy'
      )
      assert(
        readRegValue(TEST_UNINSTALL_KEY, 'DisplayVersion') === '0.1.31',
        'Locked-file rollback: registry DisplayVersion not restored to 0.1.31'
      )
      const logText = readFileSync(logPath, 'utf8')
      assert(
        logText.includes('rollback_restore_failed backupPreserved='),
        `Locked-file rollback: missing backupPreserved log entry:\n${logText}`
      )
      console.log(
        '[pelago-installer-verify] PASS: Scenario J (locked-file best-effort rollback + preserved backup)'
      )
    }

    // 12. Scenario K: Unwritable sibling parent uses persistent fallback backup (never $PLUGINSDIR)
    {
      const lockedParent = join(workDir, 'unwritable-parent')
      const instDir = join(lockedParent, 'Pelago')
      const fallbackRoot = join(workDir, 'persistent-fallback-root')
      const fallbackBackupDir = join(fallbackRoot, 'Pelago-Upgrade-Backup')
      const logPath = join(workDir, 'scenario-persistent-fallback.log')
      const logPathCommit = join(workDir, 'scenario-persistent-fallback-commit.log')

      writeFileTree(instDir, V1_FIXTURE_FILES)
      const v1Hashes = hashDirectory(instDir)
      mkdirSync(fallbackRoot, { recursive: true })
      seedV1Registry(instDir)

      const userAccount = process.env.USERNAME || 'Users'
      execFileSync('icacls.exe', [lockedParent, '/deny', `${userAccount}:(AD,WD)`], {
        stdio: 'ignore'
      })
      const releaseLock = await holdReadShareLock(join(instDir, 'ffmpeg.dll'))
      try {
        const exitCode = runInstaller(installerExe, {
          instDir,
          env: {
            PELAGO_INSTALL_LOG: logPath,
            PELAGO_BACKUP_FALLBACK_ROOT: fallbackRoot,
            HARNESS_SIMULATE_UNINSTALL_FAIL: '1'
          }
        })
        assert(exitCode === 2, `Persistent fallback rollback expected exit 2, got ${exitCode}`)
      } finally {
        await releaseLock()
        execFileSync('icacls.exe', [lockedParent, '/remove:d', userAccount], { stdio: 'ignore' })
      }

      const logText = readFileSync(logPath, 'utf8')
      // A process whose restore privilege is switched on may write in spite of denied rights, and then the
      // backup is rightly made beside the folder. Seen on GitHub when this was started from Git Bash.
      assert(
        logText.includes('backup_sibling_unwritable'),
        `The locked parent folder was writable, so this scenario tests nothing here. Start it from PowerShell.\n${privileges()}\n${logText}`
      )
      assert(
        existsSync(join(fallbackBackupDir, '.pelago-backup-ready')) &&
          existsSync(join(fallbackBackupDir, '.pelago-backup-source')) &&
          existsSync(join(fallbackBackupDir, 'Pelago.exe')),
        `Persistent fallback backup did not survive installer exit at ${fallbackBackupDir}\n${logText}`
      )
      assert(
        logText.includes(`backup_sibling_unwritable fallback=${fallbackBackupDir}`) &&
          logText.includes(`rollback_restore_failed backupPreserved=${fallbackBackupDir}`),
        `Persistent fallback log missing expected entries:\n${logText}`
      )

      rmSync(join(instDir, 'Pelago.exe'), { force: true })
      const adoptExit = runInstaller(installerExe, {
        instDir,
        extraArgs: ['/PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL'],
        env: {
          PELAGO_INSTALL_LOG: `${logPath}.adopt`,
          PELAGO_BACKUP_FALLBACK_ROOT: fallbackRoot,
          HARNESS_PAYLOAD: 'healthy'
        }
      })
      assert(
        adoptExit === 2,
        `Persistent fallback crash-recovery expected exit 2, got ${adoptExit}`
      )
      assertMatchesV1(instDir, v1Hashes, 'persistent-fallback-adopt')
      assert(
        !existsSync(fallbackBackupDir),
        'Persistent fallback backup was not cleaned up after verified crash-recovery restore'
      )

      writeFileTree(fallbackBackupDir, {
        '.pelago-backup-ready': 'pelago-backup-ready',
        '.pelago-backup-source': `${instDir}\r\n`,
        'Pelago.exe': 'STALE_FALLBACK'
      })
      const commitExit = runInstaller(installerExe, {
        instDir,
        env: {
          PELAGO_INSTALL_LOG: logPathCommit,
          PELAGO_BACKUP_FALLBACK_ROOT: fallbackRoot,
          HARNESS_PAYLOAD: 'healthy'
        }
      })
      assert(commitExit === 0, `Persistent fallback commit expected exit 0, got ${commitExit}`)
      assert(
        !existsSync(fallbackBackupDir),
        'Healthy upgrade commit did not clean source-matched persistent fallback backup'
      )
      console.log(
        '[pelago-installer-verify] PASS: Scenario K (persistent fallback backup survives Quit + adoption + commit cleanup)'
      )
    }

    await verifyFormerInstall(installerExe, workDir)
    verifyInstallerLanguage(installerExe, workDir)
    await verifyInstallerWindows(toolset, workDir)

    console.log('[pelago-installer-verify] ALL COMPILE & ROLLBACK VERIFICATION SCENARIOS PASSED!')
  } finally {
    cleanTestRegistry()
    rmSync(workDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err))
  process.exit(1)
})
