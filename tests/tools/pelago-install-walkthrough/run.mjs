#!/usr/bin/env node
// Installs Pelago on a Windows that never had it, uses it, updates or removes it. For GitHub's machines only:
// it installs into the normal place and works with the normal user data.
//   run.mjs clean --setup <setup.exe>
//   run.mjs <scenario> --setup <setup.exe> --from-release v0.2.24
// Scenarios: clean, and those at the end of identity-scenarios.mjs and data-move-scenarios.mjs.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { startFakeUpstreamServer } from '../../e2e/pelago/pelago-cdp-harness.mjs'
import { locateInstalledExe, resolveInstaller, silentInstall } from '../win-update-e2e/installer-steps.mjs'
import { runCommandSync } from '../win-update-e2e/powershell-runner.mjs'
import { appAt, launchPelago, startPelago } from './app-driver.mjs'
import { dataMoveScenarios } from './data-move-scenarios.mjs'
import { snapshotCompany, walkThroughFirstUse } from './first-use.mjs'
import { identityScenarios } from './identity-scenarios.mjs'
import { runAsOtherUser } from './other-user.mjs'
import { bearerHash, madeUpKey } from './stand-in-tool.mjs'
import { checkOnePelago } from './windows-identity.mjs'

if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') {
  console.error('This installs and removes the real Pelago, so it only runs on a GitHub Windows machine.')
  process.exit(2)
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    setup: { type: 'string' },
    'from-release': { type: 'string' },
    'former-setup': { type: 'string' },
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
  key: madeUpKey(),
  replyPrefix: upstream.state.replyPrefix,
  requestCount: () => upstream.state.requests.length,
  /** Requests that came with exactly the saved key, and those with another one. */
  keyCount: () => upstream.state.requests.filter(cameWithKey).length,
  wrongKeyCount: () => upstream.state.requests.filter((request) => !cameWithKey(request)).length
}
function cameWithKey(request) {
  return request.authHeaderHash === bearerHash(model.key)
}

let runs = 0
/** Every start has its own port, pictures and log. */
function nextStart() {
  runs += 1
  const name = `start-${runs}`
  return { port: 9333 + runs, shotsDir: path.join(out, name), logFile: path.join(out, `${name}.log`) }
}
const start = (exePath, appArguments = []) => startPelago({ exePath, appArguments, ...nextStart() })

/** A start that is not waited for, because it does something else before it shows a window. */
function launch(exePath, extraEnv) {
  const next = nextStart()
  return { ...next, pid: launchPelago({ exePath, extraEnv, ...next }) }
}
const attach = ({ port, shotsDir }) => appAt({ port, shotsDir })

let former = values['former-setup'] ? path.resolve(values['former-setup']) : null
function formerSetup() {
  former ??= resolveInstaller({ releaseTag: values['from-release'], assetPattern: '*windows-setup.exe' })
  return former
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
async function removeAndCheck(folder = path.dirname(locateInstalledExe())) {
  const data = path.join(process.env.USERPROFILE, '.orca')
  const hadData = existsSync(data)
  const { stdout } = runCommandSync(
    `(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | ` +
      `Where-Object { $_.DisplayName -like 'Pelago*' }).QuietUninstallString`
  )
  const command = stdout.trim()
  console.log(`removing with ${command}`)
  spawnSync(command, { shell: true, stdio: 'inherit' })
  // The uninstaller goes on in a copy of itself after the command has returned.
  const deadline = Date.now() + 120_000
  while (existsSync(path.join(folder, 'Pelago.exe')) || footprint().apps.length > 0) {
    if (Date.now() > deadline) {
      console.log(describeLeftovers(folder))
      throw new Error('Pelago was still installed two minutes after removing it.')
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  console.log('ok: removing Pelago deletes the program')
  const left = footprint()
  expect(left.shortcuts === 0 && left.apps.length === 0, 'no shortcut and no entry stays behind')
  expect(existsSync(data) === hadData, 'employees, chats and files stay on the disk after removing')
}

function describeLeftovers(folder) {
  const files = existsSync(folder) ? readdirSync(folder).slice(0, 40).join(', ') : 'none'
  const { stdout } = runCommandSync(
    `Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'orca|pelago|uninst|Au_|Un_' } | ` +
      `ForEach-Object { "$($_.ProcessId) $($_.Name) $($_.CommandLine)" }`
  )
  return `files left: ${files}\nprocesses:\n${stdout.trim() || 'none'}`
}

async function clean() {
  expect(locateInstalledExe() === null, 'this Windows never had Pelago')
  const installed = silentInstall(setup)
  checkInstalled(installed)
  checkOnePelago({})

  const first = await start(installed.exePath)
  const company = await walkThroughFirstUse(first, model)
  expectNoErrors(first)
  await first.quit()
  expect(company.tasks.length === 1, 'the first task was handed in and accepted')

  const second = await start(installed.exePath)
  await second.waitForText('待我处理', 90_000)
  await second.shot('second-start')
  const kept = await snapshotCompany(second)
  expect(JSON.stringify(kept) === JSON.stringify(company), 'everything is there after a restart')
  expect(!(await second.screenText()).includes('快速上手'), 'the welcome steps do not come back')
  expectNoErrors(second)
  await second.quit()
  checkOnePelago({ started: true })
  await removeAndCheck()
}

const scenarios = {
  clean,
  ...identityScenarios({
    setup,
    fromRelease: values['from-release'],
    model,
    out,
    start,
    removePelago: removeAndCheck
  }),
  ...dataMoveScenarios({ setup, formerSetup, model, out, start, launch, attach, removePelago: removeAndCheck }),
  'move-data-other-user': () =>
    runAsOtherUser({ scenario: 'move-data', setup, formerSetup: formerSetup(), out })
}

try {
  if (!scenarios[scenario]) {
    throw new Error(`Unknown scenario. Known: ${Object.keys(scenarios).join(', ')}`)
  }
  await scenarios[scenario]()
  console.log(`\nPASSED: ${scenario}`)
  process.exit(0)
} catch (error) {
  const log = path.join(tmpdir(), 'pelago-installer.log')
  console.error(`\nInstaller log:\n${existsSync(log) ? readFileSync(log, 'utf8') : 'none'}`)
  console.error(`\nFAILED: ${scenario}\n${error.stack}`)
  process.exit(1)
}
