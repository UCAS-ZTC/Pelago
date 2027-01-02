// Every way from a Pelago that was Orca.exe (up to 0.2.24) to Pelago.exe, and what must be true afterwards.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { holdReadShareLock } from '../../../config/nsis/rollback-verification-helpers.mjs'
import { resolveInstaller } from '../win-update-e2e/installer-steps.mjs'
import { buildOlderCompany, checkCompanyAfterUpdate } from './company-before-update.mjs'
import { installOrcaStandIn } from './orca-stand-in.mjs'
import { startUpdateFeed, updateThroughTheApp } from './update-feed.mjs'
import {
  addUserSettings,
  checkFormerGone,
  checkOnePelago,
  expect,
  fileList,
  FORMER_FOLDER,
  FORMER_GUID,
  formerState,
  PELAGO_FOLDER,
  readIdentity,
  registryText,
  runSetup
} from './windows-identity.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const FORMER_EXE = path.join(FORMER_FOLDER, 'Orca.exe')
const PELAGO_EXE = path.join(PELAGO_FOLDER, 'Pelago.exe')

/** `tools`: { setup, fromRelease, model, out, start, removePelago } of run.mjs. */
export function identityScenarios(tools) {
  const { setup, model, out, start } = tools
  let former = null
  const formerSetup = () => {
    former ??= resolveInstaller({ releaseTag: tools.fromRelease, assetPattern: '*windows-setup.exe' })
    return former
  }
  /** The published version with a small company and the user's own shortcuts, PATH entry and folder menu. */
  async function formerWithCompany() {
    expect(runSetup(formerSetup(), ['/S']) === 0 && existsSync(FORMER_EXE), `${tools.fromRelease} is installed`)
    const before = await start(FORMER_EXE)
    const company = await buildOlderCompany(before, model)
    await before.quit()
    addUserSettings(FORMER_EXE)
    return company
  }
  async function checkCompany(exe, company) {
    const app = await start(exe)
    await checkCompanyAfterUpdate(app, model, company)
    expect(app.errors.length === 0, `no errors in the window ${app.errors.join(' | ')}`.trim())
    await app.quit()
    console.log('ok: the company is complete and works on')
  }

  /** The user downloads the installer and runs it. */
  async function update() {
    const company = await formerWithCompany()
    expect(runSetup(setup, ['/S']) === 0, 'the installer ends well')
    checkOnePelago({ userSettings: true })
    checkFormerGone()
    await checkCompany(PELAGO_EXE, company)
    checkOnePelago({ userSettings: true, started: true })
  }

  /** The published app finds, downloads and installs the new version; then the new one does the same. */
  async function updateByUpdater() {
    const company = await formerWithCompany()
    for (const [exe, version] of [
      [FORMER_EXE, '98.0.0'],
      [PELAGO_EXE, '99.0.0']
    ]) {
      const feed = await startUpdateFeed({ setup, version, workDir: out })
      const app = await start(exe, feed.appArguments)
      await updateThroughTheApp(app, feed)
      const started = await waitForStart(app.pid)
      feed.close()
      expect(started.path.toLowerCase() === PELAGO_EXE.toLowerCase(), `the update starts ${started.path}`)
      // The installer was started in the former folder, so the new program removes that folder.
      await waitUntilGone(FORMER_FOLDER)
      checkOnePelago({ userSettings: true, started: true })
      checkFormerGone()
      await endPelago()
    }
    await checkCompany(PELAGO_EXE, company)
  }

  /** An update that fails or is cut off leaves the published version exactly as it was. */
  async function rollback() {
    const company = await formerWithCompany()
    const before = formerState(FORMER_FOLDER)
    const unchanged = (when) => {
      expect(formerState(FORMER_FOLDER) === before, `${when}: program, entries, shortcuts and PATH are as before`)
      expect(!existsSync(PELAGO_EXE), `${when}: nothing of the new program is left`)
    }

    expect(
      runSetup(setup, ['--updated', '/S'], { PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL: '1' }) === 2,
      'an update whose files are damaged ends with an error'
    )
    unchanged('damaged files')

    const release = await holdReadShareLock(FORMER_EXE)
    try {
      expect(runSetup(setup, ['--updated', '/S']) === 2, 'an update that cannot remove Orca.exe ends with an error')
    } finally {
      await release()
    }
    unchanged('Orca.exe in use')

    await cutOff()
    expect(formerState(FORMER_FOLDER) === before, 'cut off: program, entries, shortcuts and PATH are as before')
    await checkCompany(FORMER_EXE, company)

    expect(runSetup(setup, ['--updated', '/S']) === 0, 'the next try works')
    checkOnePelago({ userSettings: true })
    checkFormerGone()
  }

  /** Ends the installer while it is unpacking, as a power cut would. */
  async function cutOff() {
    const installer = spawn(setup, ['--updated', '/S'], { stdio: 'ignore' })
    const deadline = Date.now() + 120_000
    while (!existsSync(path.join(PELAGO_FOLDER, 'resources'))) {
      if (installer.exitCode !== null || Date.now() > deadline) {
        throw new Error('The installer could not be cut off: it was never seen unpacking.')
      }
      await sleep(50)
    }
    const gone = new Promise((resolve) => installer.once('exit', resolve))
    installer.kill()
    await gone
    console.log('ok: the installer was ended while it was unpacking')
  }

  /** The user had put Pelago into a folder of their own, with a space in its name. */
  async function ownFolder() {
    const folder = 'C:\\My tools\\Our Pelago'
    expect(runSetup(formerSetup(), ['/S', `/D=${folder}`]) === 0, `${tools.fromRelease} is installed in ${folder}`)
    writeFileSync(path.join(folder, 'notes.txt'), 'mine')
    addUserSettings(path.join(folder, 'Orca.exe'))
    const before = formerState(folder)
    expect(
      runSetup(setup, ['--updated', '/S'], { PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL: '1' }) === 2,
      'an update whose files are damaged ends with an error'
    )
    expect(formerState(folder) === before, 'damaged files: program, entries, shortcuts and PATH are as before')
    expect(!existsSync(`${folder}.pelago-backup`), 'the backup is gone')

    expect(runSetup(setup, ['--updated', '/S']) === 0, 'the update works')
    checkOnePelago({ folder, userSettings: true })
    checkFormerGone(folder)
    expect(existsSync(path.join(folder, 'notes.txt')), "the user's own file in that folder is still there")
    expect(!existsSync(PELAGO_FOLDER), 'nothing was put into the default folder')
    const app = await start(path.join(folder, 'Pelago.exe'))
    await app.waitForText('Pelago', 60_000)
    await app.quit()
  }

  /** An Orca for all users of the computer stands beside a published Pelago. */
  async function besideOrca() {
    const orca = installOrcaStandIn(out)
    expect(runSetup(formerSetup(), ['/S']) === 0, `${tools.fromRelease} is installed beside Orca`)
    addUserSettings(FORMER_EXE)
    orca.checkUntouched('after installing the former Pelago')
    expect(runSetup(setup, ['--updated', '/S']) === 0, 'the update works')
    checkOnePelago({ userSettings: true })
    checkFormerGone()
    orca.checkUntouched('after the update')
    expect(runSetup(setup, ['/S', `/D=${orca.folder}`]) === 0, "the installer is told to use Orca's folder")
    checkOnePelago({ userSettings: true })
    orca.checkUntouched('and did not use it')
    await tools.removePelago(PELAGO_FOLDER)
    orca.checkUntouched('after removing Pelago')
    orca.remove()
  }

  /** The real, current Orca in the same user account, in both orders. */
  async function realOrca() {
    const orcaSetup = resolveInstaller({
      repo: 'stablyai/orca',
      releaseTag: null,
      assetPattern: 'orca-windows-setup.exe'
    })
    const orcaState = () => {
      const seen = readIdentity()
      return JSON.stringify({
        files: fileList(FORMER_FOLDER),
        registry: registryText('HKCU'),
        apps: seen.apps.filter((app) => app.key === FORMER_GUID),
        shortcuts: seen.links.filter((link) => link.name === 'Orca'),
        markdown: seen.commands.orcaMarkdown,
        links: seen.commands.orca
      })
    }
    expect(runSetup(orcaSetup, ['/S']) === 0 && existsSync(FORMER_EXE), 'Orca is installed')
    // What Orca writes at its first start.
    const links = `"${FORMER_EXE}" "%1"`
    setOrcaLinks(links)
    const before = orcaState()
    expect(runSetup(setup, ['/S']) === 0, 'Pelago is installed beside it')
    checkOnePelago({})
    expect(orcaState() === before, 'Orca is untouched by installing Pelago')

    const app = await start(PELAGO_EXE)
    await app.waitForText('Pelago', 60_000)
    await app.quit()
    expect(runSetup(setup, ['--updated', '/S']) === 0, 'Pelago is updated beside it')
    checkOnePelago({ started: true })
    expect(orcaState() === before, 'Orca is untouched by starting and updating Pelago')

    const files = fileList(PELAGO_FOLDER)
    expect(runSetup(orcaSetup, ['--updated', '/S']) === 0, 'Orca is updated beside Pelago')
    expect(fileList(PELAGO_FOLDER) === files, 'Pelago is untouched by updating Orca')
    checkOnePelago({ started: true })

    await tools.removePelago(PELAGO_FOLDER)
    expect(existsSync(FORMER_EXE) && readIdentity().links.some((link) => link.name === 'Orca'), 'Orca stays')
  }

  /** From the new version back to the published one: the clean way, and the old installer simply run over it. */
  async function goingBack() {
    const company = await formerWithCompany()
    expect(runSetup(setup, ['/S']) === 0, 'the new version is installed')
    await tools.removePelago(PELAGO_FOLDER)
    expect(runSetup(formerSetup(), ['/S']) === 0 && existsSync(FORMER_EXE), 'the published version is back')
    await checkCompany(FORMER_EXE, company)

    expect(runSetup(setup, ['/S']) === 0, 'the new version is installed again')
    checkFormerGone()
    expect(runSetup(formerSetup(), ['/S']) === 0, 'the old installer is run over it')
    const seen = readIdentity()
    const both = seen.apps.filter((app) => app.name === 'Pelago').map((app) => app.version)
    console.log(`SEEN: two entries after running the old installer: ${both.join(' and ')}`)
    expect(both.length === 2 && existsSync(FORMER_EXE) && existsSync(PELAGO_EXE), 'both programs are there')
    expect(
      seen.links.filter((link) => link.name === 'Pelago' && link.place !== 'taskbar')
        .every((link) => link.target.toLowerCase() === FORMER_EXE.toLowerCase()),
      'the shortcuts start the published version'
    )
    expect(runSetup(setup, ['--updated', '/S', `/D=${FORMER_FOLDER}`]) === 0, 'its next update')
    checkOnePelago({})
    checkFormerGone()
  }

  return {
    update,
    'update-by-updater': updateByUpdater,
    rollback,
    'own-folder': ownFolder,
    'beside-orca': besideOrca,
    'real-orca': realOrca,
    'going-back': goingBack
  }
}

function setOrcaLinks(command) {
  const key = 'HKCU\\Software\\Classes\\orca'
  for (const args of [
    [key, '/v', 'URL Protocol', '/d', ''],
    [`${key}\\shell\\open\\command`, '/ve', '/d', command]
  ]) {
    execFileSync('reg', ['add', ...args, '/f'], { stdio: 'ignore' })
  }
}

/** The main process that the installer starts; the one that asked for the update must be gone. */
async function waitForStart(formerPid) {
  const deadline = Date.now() + 240_000
  while (Date.now() < deadline) {
    const main = readIdentity().processes.find(
      (process) => process.pid !== formerPid && /--updated/.test(process.command ?? '') && !/--type=/.test(process.command)
    )
    if (main) {
      return main
    }
    await sleep(3000)
  }
  throw new Error(`The updated app was not started. Running: ${JSON.stringify(readIdentity().processes)}`)
}

async function waitUntilGone(folder) {
  const deadline = Date.now() + 90_000
  await sleep(15_000)
  while (existsSync(folder) && Date.now() < deadline) {
    await sleep(2000)
  }
}

async function endPelago() {
  for (const { pid, command } of readIdentity().processes) {
    if (!/--type=/.test(command ?? '')) {
      try {
        process.kill(pid)
      } catch {
        // Ended by itself.
      }
    }
  }
  await sleep(5000)
}
