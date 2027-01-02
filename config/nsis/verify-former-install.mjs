// Taking over from a Pelago up to 0.2.24 (Orca.exe, registered like an original Orca) and leaving a real
// Orca alone. Runs the harness build; its registrations are test keys, see pelago-installer-test-harness.nsi.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  TEST_FORMER_INSTALL_KEY,
  TEST_FORMER_UNINSTALL_KEY,
  TEST_INSTALL_KEY,
  V1_FIXTURE_FILES,
  assert,
  assertMatchesV1,
  hashDirectory,
  holdReadShareLock,
  readRegValue,
  runInstaller,
  seedFormerRegistry,
  writeFileTree
} from './rollback-verification-helpers.mjs'

const { 'Pelago.exe': program, 'Uninstall Pelago.exe': uninstaller, ...shared } = V1_FIXTURE_FILES
const FORMER_FILES = { 'Orca.exe': program, 'Uninstall Orca.exe': uninstaller, ...shared }
const { 'resources/bin/pelago.exe': _cli, 'resources/bin/pelago.cmd': _shim, ...withoutCli } = FORMER_FILES
/** Up to 0.1.16 no pelago.exe was shipped; the update source in the package tells it from an Orca. */
const OLDEST_FILES = { ...withoutCli, 'resources/app-update.yml': 'owner: UCAS-ZTC\nrepo: Pelago\n' }
const ORCA_FILES = { ...withoutCli, 'resources/app-update.yml': 'owner: stablyai\nrepo: orca\n' }

const registeredFormer = () => readRegValue(TEST_FORMER_INSTALL_KEY, 'InstallLocation')

export async function verifyFormerInstall(installerExe, workDir) {
  const run = (name, instDir, env = {}) => {
    const logPath = join(workDir, `${name}.log`)
    const exitCode = runInstaller(installerExe, { instDir, env: { PELAGO_INSTALL_LOG: logPath, ...env } })
    return { exitCode, log: readFileSync(logPath, 'utf8') }
  }
  const prepare = (name, files, registeredAs) => {
    const former = join(workDir, `${name} former`)
    writeFileTree(former, files)
    seedFormerRegistry(former, { name: registeredAs })
    return { former, target: join(workDir, `${name}-new`), hashes: hashDirectory(former) }
  }
  const pass = (text) => console.log(`[pelago-installer-verify] PASS: former Pelago, ${text}`)

  for (const [name, files, registeredAs] of [
    ['takeover', FORMER_FILES, 'Pelago'],
    ['takeover-oldest', OLDEST_FILES, 'Orca']
  ]) {
    const { former, target } = prepare(name, files, registeredAs)
    writeFileSync(join(former, 'notes.txt'), 'mine')
    const { exitCode, log } = run(name, target)
    assert(exitCode === 0, `${name}: expected exit 0, got ${exitCode}\n${log}`)
    assert(existsSync(join(target, 'Pelago.exe')), `${name}: no Pelago.exe`)
    assert(
      [...hashDirectory(former).keys()].join() === 'notes.txt',
      `${name}: expected only the user's file, got ${[...hashDirectory(former).keys()].join()}`
    )
    assert(
      registeredFormer() === null && readRegValue(TEST_FORMER_UNINSTALL_KEY, 'DisplayName') === null,
      `${name}: the former registration is still there`
    )
    assert(readRegValue(TEST_INSTALL_KEY, 'InstallLocation') === target, `${name}: not registered`)
    pass(`${name}: new folder, former program and entry gone, the user's file kept`)
  }

  {
    const { former, target, hashes } = prepare('damaged', FORMER_FILES)
    const { exitCode, log } = run('damaged', target, { HARNESS_PAYLOAD: 'corrupt_asar' })
    assert(exitCode === 2, `damaged: expected exit 2, got ${exitCode}`)
    assertMatchesV1(former, hashes, 'damaged')
    assert(!existsSync(target), 'damaged: the new files are still there')
    assert(registeredFormer() === former, 'damaged: the former registration is gone')
    assert(log.includes('rollback_former_install_kept'), `damaged: unexpected log\n${log}`)
    pass('damaged new files: former one untouched')
  }

  {
    const { former, target, hashes } = prepare('locked', FORMER_FILES)
    const release = await holdReadShareLock(join(former, 'Orca.exe'))
    let result
    try {
      result = run('locked', target)
    } finally {
      await release()
    }
    assert(result.exitCode === 2, `locked: expected exit 2, got ${result.exitCode}`)
    assert(result.log.includes('reason=former_program_in_use'), `locked: unexpected log\n${result.log}`)
    assertMatchesV1(former, hashes, 'locked')
    assert(!existsSync(target) && registeredFormer() === former, 'locked: not rolled back')
    pass('Orca.exe in use: former one untouched')
  }

  {
    const { former, hashes } = prepare('same-folder', FORMER_FILES)
    const failed = run('same-folder-failed', former, { HARNESS_PAYLOAD: 'corrupt_exe' })
    assert(failed.exitCode === 2, `same folder: expected exit 2, got ${failed.exitCode}`)
    assertMatchesV1(former, hashes, 'same folder')
    assert(
      !existsSync(join(former, 'Pelago.exe')) && registeredFormer() === former,
      'same folder: not rolled back'
    )
    const updated = run('same-folder', former)
    assert(updated.exitCode === 0, `same folder: expected exit 0, got ${updated.exitCode}\n${updated.log}`)
    assert(
      existsSync(join(former, 'Pelago.exe')) && !existsSync(join(former, 'Orca.exe')),
      'same folder: not exactly the new program'
    )
    assert(registeredFormer() === null, 'same folder: the former registration is still there')
    pass('same folder: restored after a failure, then replaced')
  }

  {
    const { former, target, hashes } = prepare('real-orca', ORCA_FILES, 'Orca')
    const { exitCode, log } = run('real-orca', target)
    assert(exitCode === 0, `real Orca: expected exit 0, got ${exitCode}`)
    assertMatchesV1(former, hashes, 'real Orca')
    assert(
      registeredFormer() === former && readRegValue(TEST_FORMER_UNINSTALL_KEY, 'DisplayName') === 'Orca',
      'real Orca: its registration was changed'
    )
    assert(log.includes('other_program_kept'), `real Orca: unexpected log\n${log}`)
    pass('an original Orca keeps its files and its registration')
  }
}
