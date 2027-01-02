// The one thing an update from 0.2.24 must reach: exactly one Pelago, and everything in Windows leads to it.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { programsRoot } from '../win-update-e2e/installer-steps.mjs'
import { runCommandSync, runScriptFileJson } from '../win-update-e2e/powershell-runner.mjs'

export const PELAGO_APP_ID = 'com.ucasztc.pelago'
/** electron-builder's registration of com.stablyai.orca: an original Orca, and Pelago up to 0.2.24. */
export const FORMER_GUID = '2b325ec9-0ed1-575f-ad70-e08307aee879'
export const FORMER_FOLDER = path.join(programsRoot(), 'orca')
export const PELAGO_FOLDER = path.join(programsRoot(), 'Pelago')

export function expect(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
  console.log(`ok: ${message}`)
}

const same = (left, right) => String(left ?? '').toLowerCase() === String(right ?? '').toLowerCase()

export function readIdentity() {
  const seen = runScriptFileJson(path.join(import.meta.dirname, 'windows-identity.ps1'))
  for (const list of ['apps', 'links', 'types', 'startApps', 'processes']) {
    seen[list] = [seen[list]].flat().filter(Boolean)
  }
  return seen
}

/** Starts an installer with exactly these arguments; `/D=` must come last and may hold spaces. */
export function runSetup(setup, args, env = {}) {
  const result = spawnSync(setup, args, {
    env: { ...process.env, ...env },
    stdio: 'ignore',
    windowsVerbatimArguments: true,
    timeout: 300_000
  })
  if (result.error) {
    throw result.error
  }
  console.log(`installer ${path.basename(setup)} ${args.join(' ')} ended with ${result.status}`)
  return result.status
}

/** What a user of 0.2.24 may have set up around the program. */
export function addUserSettings(exePath) {
  const bin = path.join(path.dirname(exePath), 'resources', 'bin')
  const { code, stderr } = runCommandSync(
    `$ErrorActionPreference = 'Stop'; ` +
      `$shell = New-Object -ComObject WScript.Shell; ` +
      `$own = $shell.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\My own.lnk'); ` +
      `$own.TargetPath = '${exePath}'; $own.Arguments = '--my-own "a b"'; $own.Hotkey = 'CTRL+ALT+F9'; $own.Save(); ` +
      `$pins = "$env:APPDATA\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar"; ` +
      `New-Item -ItemType Directory -Force $pins | Out-Null; ` +
      `Copy-Item ([Environment]::GetFolderPath('Programs') + '\\Pelago.lnk') $pins; ` +
      `$path = (Get-Item 'HKCU:\\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames'); ` +
      `Set-ItemProperty 'HKCU:\\Environment' Path ('C:\\before;${bin};C:\\after;' + $path) -Type ExpandString; ` +
      `foreach ($key in 'Directory\\shell\\Pelago', 'Directory\\Background\\shell\\Pelago') { ` +
      `  New-Item "HKCU:\\Software\\Classes\\$key\\command" -Force | Out-Null; ` +
      `  Set-Item "HKCU:\\Software\\Classes\\$key" 'Open with Pelago'; ` +
      `  Set-Item "HKCU:\\Software\\Classes\\$key\\command" '"${exePath}" "%1\\."' }`
  )
  if (code !== 0) {
    throw new Error(`The user's own settings could not be made: ${stderr}`)
  }
}

/** Everything in Windows leads to the Pelago in `folder`, and nothing to a former one. */
export function checkOnePelago({ folder = PELAGO_FOLDER, userSettings = false, started = false }) {
  const exe = path.join(folder, 'Pelago.exe')
  const seen = readIdentity()
  const pelagos = seen.apps.filter((app) => app.name.startsWith('Pelago'))
  console.log(JSON.stringify(seen, null, 1))

  expect(existsSync(exe), `the program is ${exe}`)
  expect(!existsSync(path.join(folder, 'Orca.exe')), 'no Orca.exe beside it')
  expect(!same(folder, FORMER_FOLDER), 'the folder is not the one of an original Orca')
  expect(pelagos.length === 1 && pelagos[0].hive === 'HKCU', `one Pelago in Installed apps (${pelagos.length})`)
  expect(
    pelagos[0].uninstall.toLowerCase().startsWith(`"${folder}\\uninstall pelago.exe"`.toLowerCase()) &&
      pelagos[0].key !== FORMER_GUID,
    `it is removed with ${pelagos[0].uninstall}`
  )

  const ours = seen.links.filter((link) => link.name !== 'Orca')
  for (const place of ['desktop', 'startMenu', ...(userSettings ? ['taskbar'] : [])]) {
    const named = ours.filter((link) => link.place === place && link.name === 'Pelago')
    expect(
      named.length === 1 &&
        same(named[0].target, exe) &&
        same(named[0].folder, folder) &&
        named[0].appId === PELAGO_APP_ID,
      `${place}: one shortcut Pelago, it starts the new program and carries the new appId`
    )
  }
  expect(
    ours.every((link) => same(link.target, exe)),
    'no shortcut leads anywhere else'
  )
  const start = startEntries(seen)
  expect(start.length === 1 && start[0].name === 'Pelago', 'notifications and the Start menu say Pelago')

  const opens = (command) => command.toLowerCase().startsWith(`"${exe}"`.toLowerCase())
  expect(opens(seen.commands.pelagoMarkdown) && opens(seen.commands.pelagoTabular), 'text and table files open')
  expect(
    ['.md Pelago.Markdown', '.csv Pelago.Tabular'].every((type) => seen.types.includes(type)),
    'the file types name Pelago'
  )
  if (started || seen.commands.pelago) {
    expect(opens(seen.commands.pelago), 'pelago:// links open')
  }
  if (userSettings) {
    const own = ours.find((link) => link.name === 'My own')
    expect(own?.arguments === '--my-own "a b"', "the user's own shortcut keeps its arguments")
    expect(opens(seen.commands.explorerMenu), 'the folder menu of the Explorer opens the new program')
    expect(
      seen.path.toLowerCase().startsWith(`c:\\before;${folder}\\resources\\bin;c:\\after;`.toLowerCase()),
      'the command pelago is in PATH at the same place'
    )
  }
  const cli = spawnSync(path.join(folder, 'resources', 'bin', 'pelago.exe'), ['--help'], { encoding: 'utf8' })
  expect(cli.status === 0 && cli.stdout.includes('pelago'), 'the command pelago answers')
  return seen
}

/** Windows reads a changed shortcut into its Start menu a little later. */
function startEntries(seen) {
  for (let attempt = 0; ; attempt += 1) {
    const entries = (attempt ? readIdentity() : seen).startApps.filter((app) => app.appId === PELAGO_APP_ID)
    if (entries.length > 0 || attempt === 10) {
      return entries
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000)
  }
}

/** No trace of the former program in this user account. An Orca for all users (HKLM) has the same key. */
export function checkFormerGone(folder = FORMER_FOLDER) {
  const seen = readIdentity()
  expect(!existsSync(path.join(folder, 'Orca.exe')), `no Orca.exe in ${folder}`)
  const left = existsSync(FORMER_FOLDER) ? readdirSync(FORMER_FOLDER, { recursive: true }) : null
  expect(left === null, `its folder is gone${left ? `. Still in it: ${left.join(', ') || 'nothing'}` : ''}`)
  expect(!existsSync(`${FORMER_FOLDER}.pelago-backup`), 'no backup of it is left')
  expect(
    seen.apps.every((app) => app.hive !== 'HKCU' || app.key !== FORMER_GUID) && !registryText('HKCU').trim(),
    'its registration is gone'
  )
  expect(!seen.commands.orcaMarkdown && !seen.commands.orcaTabular, 'its file types are gone')
  expect(
    seen.types.every((type) => !type.includes('Orca.')),
    'no file type names it'
  )
  expect(!seen.path.toLowerCase().includes('\\programs\\orca\\'), 'its folder is not in PATH')
  expect(
    seen.processes.every((process) => !/\\programs\\orca\\/i.test(process.path ?? '')),
    'it is not running'
  )
}

/** The shared registration as text, to compare before and after. */
export function registryText(hive) {
  return ['Software\\', 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\']
    .map((parent) => spawnSync('reg', ['query', `${hive}\\${parent}${FORMER_GUID}`, '/s'], { encoding: 'utf8' }))
    .map((result) => (result.status === 0 ? result.stdout : ''))
    .join('\n')
}

/** Every file below `folder` with its checksum. */
export function fileList(folder) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  return files
    .map((entry) => {
      const file = path.join(entry.parentPath, entry.name)
      return `${path.relative(folder, file)} ${createHash('sha256').update(readFileSync(file)).digest('hex')}`
    })
    .toSorted()
    .join('\n')
}

/** The former Pelago with everything that leads to it, to prove that a failed update changed nothing. */
export function formerState(folder) {
  const { apps, links, commands, types, path: userPath } = readIdentity()
  return JSON.stringify({
    files: fileList(folder),
    registry: registryText('HKCU'),
    apps,
    links,
    commands,
    types,
    userPath
  })
}
