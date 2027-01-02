import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import YAML from 'yaml'

const repoRoot = resolve(import.meta.dirname, '../../..')
const nsisDir = resolve(repoRoot, 'config/nsis')
const workflowPath = resolve(repoRoot, '.github/workflows/pelago-installer-ci.yml')

function readNsis(filename: string): string {
  return readFileSync(resolve(nsisDir, filename), 'utf8').replaceAll('\r\n', '\n')
}

function stripNsisComments(source: string): string[] {
  return source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith(';') && !line.startsWith('#'))
}

type UpgradeInput = {
  instDirSafe: boolean
  hasExistingExe: boolean
  hasStaleBackup: boolean
  hasCrashRecoveryBackup: boolean
  backupStageSucceeds: boolean
  uninstallExitCode: number
  unpackedExeOk: boolean
  unpackedAppBundleOk: boolean
  unpackedCliEntryOk: boolean
  unpackedCliLaunchersOk: boolean
  simulateVerifyFail: boolean
  restoreSucceeds: boolean
  silentMode: boolean
}

type UpgradeOutcome = {
  exitCode: 0 | 2
  finalState:
    | 'v2-installed'
    | 'v1-untouched'
    | 'v1-restored'
    | 'corrupt-backup-preserved'
    | 'fresh-aborted'
  backupExistsAfter: boolean
  modalShown: boolean
  registryVersion: 'v1' | 'v2' | 'none'
  failureReason: string | null
}

// Reference model mirroring Pelago's NSIS transactional upgrade state machine in pelago-upgrade-rollback.nsh.
function simulatePelagoUpgradeTransaction(input: UpgradeInput): UpgradeOutcome {
  let hasBackup = false
  let backupExists = input.hasStaleBackup || input.hasCrashRecoveryBackup
  let registryVersion: 'v1' | 'v2' | 'none' = input.hasExistingExe ? 'v1' : 'none'
  const regSnapshot: 'v1' | 'none' = registryVersion

  // Phase 1: Pre-uninstall backup staging (PELAGO_BEFORE_UNINSTALL_OLD_VERSION).
  if (input.instDirSafe) {
    if (!input.hasExistingExe) {
      if (input.hasCrashRecoveryBackup) {
        hasBackup = true
        backupExists = true
      } else {
        backupExists = false
      }
    } else {
      backupExists = false
      if (!input.backupStageSucceeds) {
        return {
          exitCode: 2,
          finalState: 'v1-untouched',
          backupExistsAfter: false,
          modalShown: !input.silentMode,
          registryVersion: 'v1',
          failureReason: 'backup_staging_failed'
        }
      }
      hasBackup = true
      backupExists = true
    }
  }

  // Phase 2: uninstallOldVersion + customUnInstallCheck.
  if (input.hasExistingExe) {
    registryVersion = 'none'
  }
  if (input.uninstallExitCode !== 0) {
    return abortAndRollback(
      `previous_uninstall_failed_exit_${input.uninstallExitCode}`,
      hasBackup,
      backupExists,
      input.restoreSucceeds,
      input.silentMode,
      regSnapshot
    )
  }

  // Phase 3: Post-unpack deterministic integrity verification (PELAGO_POST_INSTALL_VERIFY).
  let failReason: string | null = null
  if (!input.unpackedExeOk) {
    failReason = 'missing_or_empty_exe'
  } else if (!input.unpackedAppBundleOk) {
    failReason = 'missing_or_empty_app_bundle'
  } else if (!input.unpackedCliEntryOk) {
    failReason = 'missing_or_empty_cli_entry'
  } else if (!input.unpackedCliLaunchersOk) {
    failReason = 'missing_or_empty_cli_launcher'
  } else if (input.simulateVerifyFail) {
    failReason = 'simulated_upgrade_verify_failure'
  }

  if (failReason !== null) {
    return abortAndRollback(
      failReason,
      hasBackup,
      backupExists,
      input.restoreSucceeds,
      input.silentMode,
      regSnapshot
    )
  }

  // Phase 4: Registry update + commit cleanup (PELAGO_POST_INSTALL_COMMIT).
  return {
    exitCode: 0,
    finalState: 'v2-installed',
    backupExistsAfter: false,
    modalShown: false,
    registryVersion: 'v2',
    failureReason: null
  }
}

function abortAndRollback(
  reason: string,
  hasBackup: boolean,
  backupExists: boolean,
  restoreSucceeds: boolean,
  silentMode: boolean,
  regSnapshot: 'v1' | 'none'
): UpgradeOutcome {
  if (!hasBackup) {
    return {
      exitCode: 2,
      finalState: 'fresh-aborted',
      backupExistsAfter: backupExists,
      modalShown: !silentMode,
      registryVersion: 'none',
      failureReason: reason
    }
  }
  if (restoreSucceeds) {
    return {
      exitCode: 2,
      finalState: 'v1-restored',
      backupExistsAfter: false,
      modalShown: !silentMode,
      registryVersion: regSnapshot,
      failureReason: reason
    }
  }
  return {
    exitCode: 2,
    finalState: 'corrupt-backup-preserved',
    backupExistsAfter: true,
    modalShown: !silentMode,
    registryVersion: 'none',
    failureReason: reason
  }
}

describe('Pelago Windows NSIS transactional upgrade rollback', () => {
  const installerNsh = readNsis('pelago-installer.nsh')
  const rollbackNsh = readNsis('pelago-upgrade-rollback.nsh')
  const progressNsh = readNsis('pelago-progress.nsh')
  const hooksNsh = readNsis('orca-installer-hooks.nsh')
  const processCheckNsh = readNsis('orca-process-check.nsh')

  it('wires pelago-installer.nsh with former-install, rollback, hooks, and progress includes in deterministic order', () => {
    const lines = stripNsisComments(installerNsh)
    expect(lines).toEqual([
      '!include "${__FILEDIR__}\\pelago-former-install.nsh"',
      '!include "${__FILEDIR__}\\pelago-upgrade-rollback.nsh"',
      '!include "${__FILEDIR__}\\orca-installer-hooks.nsh"',
      '!include "${__FILEDIR__}\\pelago-progress.nsh"'
    ])
  })

  it('preserves balanced NSIS preprocessor directives, macros, functions, and LogicLib blocks across all scripts', () => {
    const files = [
      'pelago-installer.nsh',
      'pelago-former-install.nsh',
      'pelago-upgrade-rollback.nsh',
      'pelago-progress.nsh',
      'orca-installer-hooks.nsh',
      'orca-process-check.nsh',
      'orca-other-install-check.nsh',
      'orca-user-path-cleanup.nsh',
      'pelago-explorer-context-menu.nsh',
      'pelago-installer-test-harness.nsi'
    ]

    for (const file of files) {
      const lines = stripNsisComments(readNsis(file))
      let macroDepth = 0
      let funcDepth = 0
      let ifdefDepth = 0
      let logicIfDepth = 0
      let loopDepth = 0

      for (const line of lines) {
        if (/^!macro\b/i.test(line)) {
          macroDepth += 1
        } else if (/^!macroend\b/i.test(line)) {
          macroDepth -= 1
        }
        if (/^Function\b/i.test(line)) {
          funcDepth += 1
        } else if (/^FunctionEnd\b/i.test(line)) {
          funcDepth -= 1
        }
        if (/^!(?:if|ifdef|ifndef|ifmacrodef|ifmacrondef)\b/i.test(line)) {
          ifdefDepth += 1
        } else if (/^!endif\b/i.test(line)) {
          ifdefDepth -= 1
        }
        if (/^\$\{(?:If|IfNot)\}/i.test(line)) {
          logicIfDepth += 1
        } else if (/^\$\{EndIf\}/i.test(line)) {
          logicIfDepth -= 1
        }
        if (/^\$\{(?:Do|DoWhile|DoUntil)\}/i.test(line)) {
          loopDepth += 1
        } else if (/^\$\{(?:Loop|LoopUntil)\}/i.test(line)) {
          loopDepth -= 1
        }
        expect(macroDepth, `${file}: negative macro depth at "${line}"`).toBeGreaterThanOrEqual(0)
        expect(funcDepth, `${file}: negative function depth at "${line}"`).toBeGreaterThanOrEqual(0)
        expect(ifdefDepth, `${file}: negative !if depth at "${line}"`).toBeGreaterThanOrEqual(0)
        expect(
          logicIfDepth,
          `${file}: negative LogicLib If depth at "${line}"`
        ).toBeGreaterThanOrEqual(0)
        expect(loopDepth, `${file}: negative loop depth at "${line}"`).toBeGreaterThanOrEqual(0)
      }

      expect(macroDepth, `${file}: unbalanced !macro/!macroend`).toBe(0)
      expect(funcDepth, `${file}: unbalanced Function/FunctionEnd`).toBe(0)
      expect(ifdefDepth, `${file}: unbalanced !if/!endif`).toBe(0)
      expect(logicIfDepth, `${file}: unbalanced LogicLib If/EndIf`).toBe(0)
      expect(loopDepth, `${file}: unbalanced Do/Loop`).toBe(0)
    }
  })

  it('preserves trace-installer-branches.mjs CI anchors cleanly', () => {
    const output = execFileSync(
      process.execPath,
      [resolve(repoRoot, 'tests/tools/win-update-e2e/trace-installer-branches.mjs'), '--check'],
      { encoding: 'utf8' }
    )
    expect(output).toContain('Validated installer/uninstaller branch-trace anchors')
  })

  it('hooks backup before uninstallOldVersion and verify/commit after unpacking', () => {
    expect(processCheckNsh).toContain('!ifndef BUILD_UNINSTALLER')
    expect(processCheckNsh).toContain('!insertmacro PELAGO_BEFORE_UNINSTALL_OLD_VERSION')

    expect(progressNsh).toContain('!if "${PHASE}" == "register"')
    expect(progressNsh).toContain('!insertmacro PELAGO_POST_INSTALL_VERIFY')
    expect(progressNsh).toContain('!macro PELAGO_ABORT_INSTALL_BANNER')

    expect(hooksNsh).toContain('!insertmacro PELAGO_POST_INSTALL_VERIFY')
    expect(hooksNsh).toContain('!insertmacro PELAGO_POST_INSTALL_COMMIT')
    expect(hooksNsh).toContain('!include "${__FILEDIR__}\\pelago-explorer-context-menu.nsh"')
    expect(hooksNsh).toContain('!insertmacro PELAGO_INSTALL_EXPLORER_CONTEXT_MENU')
    expect(hooksNsh).toContain('!insertmacro PELAGO_UNINSTALL_EXPLORER_CONTEXT_MENU')
  })

  it('scopes optional Explorer folder context menu strictly to HKCU Directory\\shell\\Pelago and cleans up on uninstall', () => {
    const ctxMenuNsh = readNsis('pelago-explorer-context-menu.nsh')
    expect(ctxMenuNsh).toContain("Add 'Open with ${PRODUCT_NAME}' to folder context menu")
    expect(ctxMenuNsh).toContain('在文件夹右键菜单添加「用 ${PRODUCT_NAME} 打开」')
    expect(ctxMenuNsh).toContain('WriteRegStr HKCU "Software\\Classes\\Directory\\shell\\Pelago"')
    expect(ctxMenuNsh).toContain(
      'WriteRegStr HKCU "Software\\Classes\\Directory\\Background\\shell\\Pelago"'
    )
    expect(ctxMenuNsh).toContain('\'"$appExe" "%1\\."\'')
    expect(ctxMenuNsh).toContain('\'"$appExe" "%V\\."\'')
    expect(ctxMenuNsh).not.toContain('\'"$appExe" "%V"\'')
    expect(ctxMenuNsh).not.toContain('\'"$appExe" "%1"\'')
    expect(ctxMenuNsh).toContain('DeleteRegKey HKCU "Software\\Classes\\Directory\\shell\\Pelago"')
    expect(ctxMenuNsh).toContain(
      'DeleteRegKey HKCU "Software\\Classes\\Directory\\Background\\shell\\Pelago"'
    )
    // Must NEVER touch HKLM, SHELL_CONTEXT, or hijack file associations.
    const activeLines = stripNsisComments(ctxMenuNsh).join('\n')
    expect(activeLines).not.toMatch(/\bHKLM\b/i)
    expect(activeLines).not.toMatch(/\bSHELL_CONTEXT\b/)
    expect(activeLines).not.toMatch(/OpenWithProgids|FileExts|\\\*\\shell/i)
    expect(ctxMenuNsh).toContain('${If} $installMode != "all"')
  })

  it('enforces same-volume sibling atomic backup staging, lock retries, reparse-point safety, and userData exclusion', () => {
    expect(rollbackNsh).toContain('!define PELAGO_BACKUP_SUFFIX ".pelago-backup"')
    expect(rollbackNsh).toContain('!define PELAGO_BACKUP_TMP_SUFFIX ".pelago-backup.tmp"')
    expect(rollbackNsh).toContain('!define PELAGO_BACKUP_MARKER ".pelago-backup-ready"')
    expect(rollbackNsh).toContain('PELAGO_IO_MAX_RETRIES')
    expect(rollbackNsh).toContain('PELAGO_ATTR_REPARSE_POINT 0x400')

    // Atomic promotion via same-volume MoveFileW with bounded retries.
    expect(rollbackNsh).toContain('Function PelagoRenameDirWithRetry')
    expect(rollbackNsh).toContain('kernel32::MoveFileW(w R0, w R1)')
    expect(rollbackNsh).toContain('kernel32::CopyFileW(w R0, w R1, i 0)')

    // Explicit protection against copying/deleting userData or system root folders.
    expect(rollbackNsh).toContain('$R3 != "userData"')
    expect(rollbackNsh).toContain('$R3 != "app-data"')
    expect(rollbackNsh).toContain('$R3 != ".pelago-upgrade-backup"')
    expect(rollbackNsh).toContain('$R0 == $APPDATA')
    expect(rollbackNsh).toContain('$R0 == $LOCALAPPDATA')

    // Stale leftover backup cleanup + crash-recovery adoption + registry snapshot/restore.
    expect(rollbackNsh).toContain('backup_adopted_crash_recovery')
    expect(rollbackNsh).toContain('Function PelagoSnapshotRegistry')
    expect(rollbackNsh).toContain('Function PelagoRestoreRegistry')
    expect(rollbackNsh).toContain('!macro customUnInstallCheck')
    expect(rollbackNsh).toContain('!macro customUnInstallCheckCurrentUser')

    // Best-effort rollback on locked files + persistent fallback dir (never ephemeral $PLUGINSDIR).
    expect(rollbackNsh).toContain('Var /GLOBAL pelagoCopyContinueOnError')
    expect(rollbackNsh).toContain('${OrIf} $pelagoCopyContinueOnError == "1"')
    expect(rollbackNsh).toContain('PELAGO_FALLBACK_BACKUP_SUBDIR "Pelago-Upgrade-Backup"')
    expect(rollbackNsh).toContain('Function PelagoResolvePersistentFallbackDirs')
    expect(rollbackNsh).not.toContain('$PLUGINSDIR\\pelago-upgrade-backup')
  })

  it('verifies deterministic packaged layout invariants and supports simulated failure flag and env var', () => {
    // Must check Pelago.exe, app.asar (or app/package.json), unpacked CLI entry, and Windows CLI launchers.
    expect(rollbackNsh).toContain('!insertmacro PELAGO_CHECK_NONEMPTY_FILE "$appExe"')
    expect(rollbackNsh).toContain(
      '!insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\\resources\\app.asar"'
    )
    expect(rollbackNsh).toContain(
      '!insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\\resources\\app\\package.json"'
    )
    expect(rollbackNsh).toContain(
      '!insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\\resources\\app.asar.unpacked\\out\\cli\\index.js"'
    )
    expect(rollbackNsh).toContain(
      '!insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\\resources\\app\\out\\cli\\index.js"'
    )
    expect(rollbackNsh).toContain(
      '!insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\\resources\\bin\\pelago.exe"'
    )
    expect(rollbackNsh).toContain(
      '!insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\\resources\\bin\\orca.exe"'
    )

    // Simulated verification failure hook for automated CI tests.
    expect(rollbackNsh).toContain('ReadEnvStr $R1 "PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL"')
    expect(rollbackNsh).toContain('${GetOptions} $R1 "/PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL"')
    expect(rollbackNsh).toContain('simulated_upgrade_verify_failure')
  })

  it('guarantees silent-mode (/S) safety and Pelago-only bilingual user-visible error messages', () => {
    const lines = rollbackNsh.split('\n')
    const messageBoxLineIndices = lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => /^\s*MessageBox\b/.test(line))

    // Every MessageBox in rollback logic must be guarded by ${IfNot} ${Silent}, have /SD IDOK,
    // use Pelago branding (never Orca), and provide bilingual EN + ZH guidance.
    expect(messageBoxLineIndices.length).toBe(4)
    for (const { line, index } of messageBoxLineIndices) {
      const guardWindow = lines.slice(Math.max(0, index - 8), index).join('\n')
      expect(guardWindow).toContain('${IfNot} ${Silent}')
      expect(line).toContain('/SD IDOK')
      expect(line).toContain('Pelago')
      expect(line).not.toMatch(/\bOrca\b/i)
      expect(line).toMatch(/[\u4e00-\u9fff]/)
    }

    // Must log to install log and exit non-zero (SetErrorLevel 2 + Quit).
    expect(rollbackNsh).toContain('pelago-installer.log')
    expect(rollbackNsh).toContain('SetErrorLevel 2')
    expect(rollbackNsh).toContain('Quit')

    // pelago-progress.nsh must no longer abort directly without delegating to rollback.
    expect(progressNsh).not.toContain('MessageBox')
  })

  it('verifies the transactional rollback state machine across all upgrade and recovery scenarios', () => {
    const baseHealthyUpgrade: UpgradeInput = {
      instDirSafe: true,
      hasExistingExe: true,
      hasStaleBackup: false,
      hasCrashRecoveryBackup: false,
      backupStageSucceeds: true,
      uninstallExitCode: 0,
      unpackedExeOk: true,
      unpackedAppBundleOk: true,
      unpackedCliEntryOk: true,
      unpackedCliLaunchersOk: true,
      simulateVerifyFail: false,
      restoreSucceeds: true,
      silentMode: true
    }

    // 1. Healthy upgrade succeeds, removes backup, updates registry to v2.
    expect(simulatePelagoUpgradeTransaction(baseHealthyUpgrade)).toEqual({
      exitCode: 0,
      finalState: 'v2-installed',
      backupExistsAfter: false,
      modalShown: false,
      registryVersion: 'v2',
      failureReason: null
    })

    // 2. Simulated failure in silent /S auto-update rolls back cleanly with zero modal blocking.
    expect(
      simulatePelagoUpgradeTransaction({
        ...baseHealthyUpgrade,
        simulateVerifyFail: true,
        silentMode: true
      })
    ).toEqual({
      exitCode: 2,
      finalState: 'v1-restored',
      backupExistsAfter: false,
      modalShown: false,
      registryVersion: 'v1',
      failureReason: 'simulated_upgrade_verify_failure'
    })

    // 3. Interactive failure shows bilingual error dialog after restoring v1.
    expect(
      simulatePelagoUpgradeTransaction({
        ...baseHealthyUpgrade,
        unpackedCliEntryOk: false,
        silentMode: false
      })
    ).toEqual({
      exitCode: 2,
      finalState: 'v1-restored',
      backupExistsAfter: false,
      modalShown: true,
      registryVersion: 'v1',
      failureReason: 'missing_or_empty_cli_entry'
    })

    // 4. Backup staging failure aborts fail-closed BEFORE touching v1.
    expect(
      simulatePelagoUpgradeTransaction({
        ...baseHealthyUpgrade,
        backupStageSucceeds: false,
        silentMode: true
      })
    ).toEqual({
      exitCode: 2,
      finalState: 'v1-untouched',
      backupExistsAfter: false,
      modalShown: false,
      registryVersion: 'v1',
      failureReason: 'backup_staging_failed'
    })

    // 5. Partial old-uninstaller failure rolls back from backup.
    expect(
      simulatePelagoUpgradeTransaction({
        ...baseHealthyUpgrade,
        uninstallExitCode: 5,
        silentMode: true
      })
    ).toEqual({
      exitCode: 2,
      finalState: 'v1-restored',
      backupExistsAfter: false,
      modalShown: false,
      registryVersion: 'v1',
      failureReason: 'previous_uninstall_failed_exit_5'
    })

    // 6. If restore fails mid-rollback, backup MUST be preserved on disk for manual recovery.
    expect(
      simulatePelagoUpgradeTransaction({
        ...baseHealthyUpgrade,
        unpackedAppBundleOk: false,
        restoreSucceeds: false,
        silentMode: false
      })
    ).toEqual({
      exitCode: 2,
      finalState: 'corrupt-backup-preserved',
      backupExistsAfter: true,
      modalShown: true,
      registryVersion: 'none',
      failureReason: 'missing_or_empty_app_bundle'
    })

    // 7. Crash-recovery adoption restores v1 even when $INSTDIR was previously wiped.
    expect(
      simulatePelagoUpgradeTransaction({
        ...baseHealthyUpgrade,
        hasExistingExe: false,
        hasCrashRecoveryBackup: true,
        unpackedExeOk: false,
        silentMode: true
      })
    ).toEqual({
      exitCode: 2,
      finalState: 'v1-restored',
      backupExistsAfter: false,
      modalShown: false,
      registryVersion: 'none',
      failureReason: 'missing_or_empty_exe'
    })

    // 8. Fresh install corruption aborts cleanly without claiming a rollback occurred.
    expect(
      simulatePelagoUpgradeTransaction({
        ...baseHealthyUpgrade,
        hasExistingExe: false,
        unpackedCliLaunchersOk: false,
        silentMode: true
      })
    ).toEqual({
      exitCode: 2,
      finalState: 'fresh-aborted',
      backupExistsAfter: false,
      modalShown: false,
      registryVersion: 'none',
      failureReason: 'missing_or_empty_cli_launcher'
    })
  })

  it('ships a valid lightweight Windows CI workflow compiling pelago-installer.nsh and running rollback tests', () => {
    expect(existsSync(workflowPath)).toBe(true)
    const raw = readFileSync(workflowPath, 'utf8')
    const parsed = YAML.parse(raw) as {
      on?: {
        pull_request?: { paths?: string[] }
        push?: { paths?: string[] }
        workflow_dispatch?: unknown
      }
      jobs?: Record<string, { 'runs-on'?: string; steps?: { run?: string }[] }>
    }

    expect(parsed.on?.workflow_dispatch).toBeDefined()
    for (const trigger of [parsed.on?.pull_request, parsed.on?.push]) {
      expect(trigger?.paths).toEqual(
        expect.arrayContaining([
          'config/nsis/**',
          'config/electron-builder.config.cjs',
          'config/ztc-release-overrides.cjs',
          '.github/workflows/pelago-installer-ci.yml'
        ])
      )
    }

    const job = parsed.jobs?.['verify-windows-installer']
    expect(job?.['runs-on']).toBe('windows-2022')
    const stepCommands = (job?.steps ?? []).map((step) => step.run ?? '').join('\n')
    expect(stepCommands).toContain('node config/nsis/run-rollback-verification.mjs')
    expect(stepCommands).toContain('config/scripts/ztc/pelago-installer-rollback.test.ts')
    expect(stepCommands).toContain('trace-installer-branches.mjs --check')
    expect(stepCommands).toContain('ztc-privacy-guard.mjs --all')
  })
})
