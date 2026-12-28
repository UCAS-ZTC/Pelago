// What the user sees during a normal (not silent) one-click run: exactly one window, in the right
// language, and an error message that stays visible. Runs the harness build on a Windows CI desktop.

import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { runCommandJson } from '../../tests/tools/win-update-e2e/powershell-runner.mjs'
import {
  V1_FIXTURE_FILES,
  assert,
  compileHarness,
  runInstaller,
  seedV1Registry,
  writeFileTree
} from './rollback-verification-helpers.mjs'

const ENUM_SCRIPT = join(import.meta.dirname, '../../tests/tools/win-update-e2e/window-enum.ps1')
const HELPER_PROCESS = 'PelagoSetup'

export function verifyInstallerLanguage(installerExe, workDir) {
  for (const [language, languageId] of [
    ['zh', '2052'],
    ['zh-Hant', '1028'],
    ['en', '1033']
  ]) {
    const instDir = join(workDir, `language-${language}`)
    const logPath = join(workDir, `language-${language}.log`)
    const exitCode = runInstaller(installerExe, {
      instDir,
      env: { PELAGO_INSTALL_LOG: logPath, PELAGO_SETUP_LANGUAGE: language }
    })
    assert(exitCode === 0, `Language ${language}: expected exit 0, got ${exitCode}`)
    const logText = readFileSync(logPath, 'utf8')
    assert(
      logText.includes(`language=${languageId} `),
      `Language ${language}: expected language=${languageId}, got:\n${logText}`
    )
  }
  console.log('[pelago-installer-verify] PASS: installer language follows PELAGO_SETUP_LANGUAGE')
}

function visibleWindows(installerPid) {
  // UTF-8, or the Chinese window title arrives as question marks.
  const { windows: raw } = runCommandJson(
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8; & '${ENUM_SCRIPT.replaceAll("'", "''")}'`,
    'List visible windows'
  )
  const windows = [raw ?? []].flat(2)
  return {
    helper: windows.filter((window) => window.processName === HELPER_PROCESS),
    nsis: windows.filter((window) => window.pid === installerPid)
  }
}

async function waitForWindows(installerPid, label, isExpected) {
  const start = Date.now()
  // Every different screen, because the installer is long gone when the time is up.
  const history = []
  while (Date.now() < start + 30_000) {
    const seen = visibleWindows(installerPid)
    if (isExpected(seen)) {
      return seen
    }
    const titles = JSON.stringify({
      helper: seen.helper.map((window) => window.title),
      nsis: seen.nsis.map((window) => window.title)
    })
    if (!history.at(-1)?.endsWith(titles)) {
      history.push(`${Date.now() - start} ms ${titles}`)
    }
    await delay(200)
  }
  throw new Error(`${label}: not seen within 30 s. On screen:\n${history.join('\n')}`)
}

async function runOnScreen(exePath, instDir, { extraArgs = [], language }, check) {
  writeFileTree(instDir, V1_FIXTURE_FILES)
  seedV1Registry(instDir)
  // NSIS requires /D= to be the final unquoted parameter.
  const child = spawn(exePath, ['--updated', ...extraArgs, `/D=${instDir}`], {
    env: { ...process.env, PELAGO_SETUP_LANGUAGE: language, HARNESS_PAYLOAD: 'healthy' },
    stdio: 'ignore',
    windowsVerbatimArguments: true
  })
  const exited = new Promise((done) => {
    child.once('exit', done)
    child.once('error', done)
  })
  try {
    await check(child.pid, exited)
  } finally {
    // Also closes an open error message, which waits for a click.
    spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)])
  }
}

export async function verifyInstallerWindows(toolset, workDir) {
  const visibleExe = join(workDir, 'pelago-harness-visible.exe')
  compileHarness(toolset, visibleExe, ['-DONE_CLICK', '-DHARNESS_VISIBLE'])

  await runOnScreen(
    visibleExe,
    join(workDir, 'one-window'),
    { language: 'zh' },
    async (pid, exited) => {
      await waitForWindows(
        pid,
        'Update window in Chinese',
        ({ helper }) => helper.length === 1 && helper[0].title === '\u6B63\u5728\u66F4\u65B0 Pelago'
      )
      const { helper, nsis } = visibleWindows(pid)
      assert(
        helper.length === 1 && nsis.length === 0,
        `Expected only the Pelago window, got: ${JSON.stringify({ helper, nsis })}`
      )
      assert((await exited) === 0, 'Visible update did not finish with exit code 0')
    }
  )
  console.log('[pelago-installer-verify] PASS: an update shows only the Pelago window')

  await runOnScreen(
    visibleExe,
    join(workDir, 'visible-error'),
    { language: 'zh', extraArgs: ['/PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL'] },
    async (pid) => {
      await waitForWindows(pid, 'Update window', ({ helper }) => helper.length === 1)
      await waitForWindows(
        pid,
        'Error message',
        ({ helper, nsis }) => helper.length === 0 && nsis.length === 1
      )
    }
  )
  console.log('[pelago-installer-verify] PASS: a failed update shows its error message')
}
