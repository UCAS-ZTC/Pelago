#!/usr/bin/env node
// Installs Pelago on a Windows that never had it, uses it, updates or removes it. For GitHub's machines only:
// it installs into the normal place and works with the normal user data.
//   run.mjs clean  --setup <setup.exe>
//   run.mjs update --setup <setup.exe> --from-release v0.1.39
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { startFakeUpstreamServer } from '../../e2e/pelago/pelago-cdp-harness.mjs'
import {
  locateInstalledExe,
  resolveInstaller,
  silentInstall
} from '../win-update-e2e/installer-steps.mjs'
import { runCommandSync } from '../win-update-e2e/powershell-runner.mjs'
import { startPelago } from './app-driver.mjs'
import { buildOlderCompany, checkCompanyAfterUpdate } from './company-before-update.mjs'
import { snapshotCompany, walkThroughFirstUse } from './first-use.mjs'

if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') {
  console.error('This installs and removes the real Pelago, so it only runs on a GitHub Windows machine.')
  process.exit(2)
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    setup: { type: 'string' },
    'from-release': { type: 'string' },
    out: { type: 'string', default: 'pelago-install-walkthrough' }
  }
})
const scenario = positionals[0]
const setup = path.resolve(values.setup)
const out = path.resolve(values.out)
mkdirSync(out, { recursive: true })

const upstream = await startFakeUpstreamServer()
const model = {
  baseUrl: `${upstream.baseUrl}/v1`,
  key: ['stand', 'in', 'key'].join('-'),
  replyPrefix: upstream.state.replyPrefix,
  requestCount: () => upstream.state.requests.length
}

let runs = 0
function start(exePath) {
  runs += 1
  const name = `start-${runs}`
  return startPelago({
    exePath,
    port: 9333 + runs,
    shotsDir: path.join(out, name),
    logFile: path.join(out, `${name}.log`)
  })
}

/** What Windows shows of the installed app: its shortcuts and its line in "Installed apps". */
function footprint() {
  const { stdout } = runCommandSync(
    `$links = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) | ` +
      `ForEach-Object { Get-ChildItem $_ -Filter 'Pelago.lnk' -Recurse -ErrorAction SilentlyContinue }; ` +
      `$apps = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | ` +
      `Where-Object { $_.DisplayName -like 'Pelago*' }; ` +
      `[pscustomobject]@{ shortcuts = @($links).Count; apps = @($apps | ForEach-Object { $_.DisplayName + ' ' + $_.DisplayVersion }) } | ConvertTo-Json -Compress`
  )
  const seen = JSON.parse(stdout.trim())
  return { shortcuts: seen.shortcuts, apps: [seen.apps].flat().filter(Boolean) }
}

function expect(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
  console.log(`ok: ${message}`)
}

function checkInstalled(installed) {
  const seen = footprint()
  expect(seen.shortcuts === 2, `one shortcut on the desktop and one in the Start menu (${seen.shortcuts})`)
  expect(seen.apps.length === 1, `one line in Installed apps (${seen.apps.join(', ')})`)
  console.log(`installed ${installed.version} at ${installed.exePath}`)
}

function expectNoErrors(app) {
  expect(app.errors.length === 0, `no errors in the window ${app.errors.join(' | ')}`.trim())
}

/** Removes the app with the command Windows runs from "Installed apps". */
async function removeAndCheck() {
  const folder = path.dirname(locateInstalledExe())
  const { stdout } = runCommandSync(
    `(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | ` +
      `Where-Object { $_.DisplayName -like 'Pelago*' }).QuietUninstallString`
  )
  const command = stdout.trim()
  console.log(`removing with ${command}`)
  spawnSync(command, { shell: true, stdio: 'inherit' })
  // The uninstaller goes on in a copy of itself after the command has returned.
  const deadline = Date.now() + 120_000
  while (existsSync(path.join(folder, 'Orca.exe')) || footprint().apps.length > 0) {
    if (Date.now() > deadline) {
      console.log(describeLeftovers(folder))
      throw new Error('Pelago was still installed two minutes after removing it.')
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  console.log('ok: removing Pelago deletes the program')
  const left = footprint()
  expect(left.shortcuts === 0 && left.apps.length === 0, 'no shortcut and no entry stays behind')
  expect(
    existsSync(path.join(process.env.USERPROFILE, '.orca')),
    'employees, chats and files stay on the disk after removing'
  )
}

function describeLeftovers(folder) {
  const files = existsSync(folder) ? readdirSync(folder).slice(0, 40).join(', ') : 'none'
  const { stdout } = runCommandSync(
    `Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'orca|uninst|Au_|Un_' } | ` +
      `ForEach-Object { "$($_.ProcessId) $($_.Name) $($_.CommandLine)" }`
  )
  return `files left: ${files}\nprocesses:\n${stdout.trim() || 'none'}`
}

async function clean() {
  expect(locateInstalledExe() === null, 'this Windows never had Pelago')
  const installed = silentInstall(setup)
  checkInstalled(installed)

  const first = await start(installed.exePath)
  const company = await walkThroughFirstUse(first, model)
  expectNoErrors(first)
  await first.quit()
  expect(company.tasks.length === 1, 'the first task was handed in and accepted')

  const second = await start(installed.exePath)
  await second.waitForText('直连总裁助理', 90_000)
  await second.shot('second-start')
  const kept = await snapshotCompany(second)
  expect(JSON.stringify(kept) === JSON.stringify(company), 'everything is there after a restart')
  expect(!(await second.screenText()).includes('快速上手'), 'the welcome steps do not come back')
  expectNoErrors(second)
  await second.quit()
  await removeAndCheck()
}

async function update() {
  const older = silentInstall(
    resolveInstaller({ releaseTag: values['from-release'], assetPattern: '*windows-setup.exe' })
  )
  const [olderName] = footprint().apps
  const before = await start(older.exePath)
  const company = await buildOlderCompany(before, model)
  await before.quit()

  const newer = silentInstall(setup, { updated: true })
  checkInstalled(newer)
  // Right after a release a test build has the same file version, so the full name in "Installed apps" decides.
  const [newerName] = footprint().apps
  expect(newerName !== olderName, `updated from ${olderName} to ${newerName}`)
  const after = await start(newer.exePath)
  await checkCompanyAfterUpdate(after, model, company)
  expectNoErrors(after)
  await after.quit()
  console.log('ok: employees, department, tasks, schedule, model service and chats survived the update')
}

try {
  await { clean, update }[scenario]()
  console.log(`\nPASSED: ${scenario}`)
  process.exit(0)
} catch (error) {
  console.error(`\nFAILED: ${scenario}\n${error.stack}`)
  process.exit(1)
}
