// The move of the company data from .orca and Orca to .pelago and Pelago, in the installed app on Windows:
// the whole way, cut off twice, and back to the published version. The app answers its own questions
// (PELAGO_DATA_MOVE_ANY_START=auto) and writes what its window would have shown into move.jsonl.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isRunning } from './app-driver.mjs'
import { buildOlderCompany, checkCompanyAfterUpdate, waitUntil } from './company-before-update.mjs'
import {
  checkFilledCompany,
  expectNoKeyIn,
  fillCompany,
  putOtherProgramsInPath,
  workAfterMove
} from './data-move-company.mjs'
import {
  contentsOf,
  expectConfirmed,
  expectNotMoved,
  expectUntouched,
  inPair,
  namesBeside,
  NEW,
  OLD,
  readReport
} from './data-move-folders.mjs'
import { snapshotCompany } from './first-use.mjs'
import { startStandInTools } from './stand-in-tool.mjs'
import { expect, FORMER_FOLDER, PELAGO_FOLDER, runSetup } from './windows-identity.mjs'

const FORMER_EXE = path.join(FORMER_FOLDER, 'Orca.exe')
const PELAGO_EXE = path.join(PELAGO_FOLDER, 'Pelago.exe')
const MOVED = /The company data has moved|公司数据迁移完成/
const PUT_OFF = /postponed|已推迟/
const READY_FOR_FORMER = /Ready for the earlier version|可以安装旧版了/
const STAGE = { home: `${NEW.home}.moving`, data: `${NEW.data}.moving` }
const BIG_FILE_MB = 1536

/** `tools`: { setup, formerSetup, model, out, start, launch, attach, removePelago } of run.mjs. */
export function dataMoveScenarios({ setup, formerSetup, model, out, start, launch, attach, removePelago }) {
  const log = path.join(out, 'move.jsonl')

  /** 0.2.24 in its own places with a company, closed; then the new version is installed over it. */
  async function companyBeforeMove({ bigFile = false } = {}) {
    console.log(`user folder ${process.env.USERPROFILE}, temporary files in ${process.env.TEMP}`)
    putOtherProgramsInPath(path.join(out, 'other-programs'))
    const tools = await startStandInTools(['company', 'own'])
    expect(runSetup(formerSetup(), ['/S']) === 0 && existsSync(FORMER_EXE), 'the published version is installed')
    const app = await start(FORMER_EXE)
    await buildOlderCompany(app, model)
    const facts = await fillCompany(app, model, tools)
    facts.company = await snapshotCompany(app)
    await app.quit()
    if (bigFile) {
      writeBigFile(path.join(facts.folder, 'video.bin'))
    }
    expect(runSetup(setup, ['/S']) === 0 && existsSync(PELAGO_EXE), 'the new version is installed')
    facts.before = contentsOf(OLD)
    expectNotMoved('before the move')
    return facts
  }

  /** Starts the app with the move turned on. It moves, then starts itself anew. */
  const launchMove = (more = {}) =>
    launch(PELAGO_EXE, {
      PELAGO_DATA_MOVE: '1',
      PELAGO_DATA_MOVE_ANY_START: 'auto',
      PELAGO_DATA_MOVE_LOG: log,
      ...more
    })

  const told = () => (existsSync(log) ? readFileSync(log, 'utf8') : '')

  async function waitForMove(end, what) {
    await waitUntil(
      what,
      () => {
        if (PUT_OFF.test(told())) {
          throw new Error(`The move was put off:\n${told().slice(-2000)}`)
        }
        return end.test(told())
      },
      8 * 60_000
    ).catch((error) => {
      throw new Error(`${error.message}\nBeside each other: ${namesBeside()}\nTold last:\n${told().slice(-1500)}`)
    })
  }

  /** The move to its end, and the start that follows it by itself. */
  async function moveToTheEnd() {
    const begun = Date.now()
    const running = launchMove()
    await waitForMove(MOVED, 'the move to end')
    console.log(`ok: moved in ${Math.round((Date.now() - begun) / 1000)} seconds`)
    const app = await attach(running)
    await app.waitForText('小林', 90_000)
    await app.shot('first-screen-after-the-move')
    expect(app.errors.length === 0, `no errors in the window ${app.errors.join(' | ')}`.trim())
    await app.quit()
    expectConfirmed()
  }

  function checkReport(facts) {
    const report = readReport()
    const { toolKeys } = report.texts
    console.log(JSON.stringify({ ...report, databases: report.databases.length, kinds: undefined }, null, 1))
    expect(toolKeys.sealed >= 2 && toolKeys.unopened === 0, `tool keys sealed anew: ${toolKeys.sealed}`)
    expect(report.employees.length >= 2, `${report.employees.length} employees moved`)
    expect(report.transcripts.files >= 1, 'the transcript of Claude got its second name')
    for (const part of ['damagedDatabases', 'unknownTables', 'notCopied', 'linksNotMade']) {
      expect(report.remarks[part].length === 0, `the report names nothing under ${part}`)
    }
    expect(
      report.remarks.longPaths.includes(path.join(inPair(NEW, facts.folder), facts.files[2].path)),
      'the path that became too long for old programs is named'
    )
    expect(facts.before.size > 0, `${facts.before.size} files before, ${report.files} moved`)
  }

  /** An ordinary start, without any of the variables: the folders stay the ones in force. */
  async function checkMovedCompany(facts) {
    const app = await start(PELAGO_EXE)
    await checkCompanyAfterUpdate(app, model, facts.company)
    await checkFilledCompany(app, model, facts, NEW)
    expect(app.errors.length === 0, `no errors in the window ${app.errors.join(' | ')}`.trim())
    return app
  }

  /** Journal, list and report of the mover go with the pictures. */
  function copyRecords(dataFolder) {
    const folder = path.join(dataFolder, 'data-move')
    for (const name of existsSync(folder) ? readdirSync(folder) : []) {
      if (statSync(path.join(folder, name)).isFile()) {
        copyFileSync(path.join(folder, name), path.join(out, `data-move-${name}`))
      }
    }
  }

  function keepRecords(facts) {
    copyRecords(NEW.data)
    const kept = readdirSync(out, { recursive: true })
      .map((name) => path.join(out, name))
      .filter((file) => /\.(?:log|jsonl?|txt)$/.test(file) && statSync(file).isFile())
    expectNoKeyIn(kept, model, facts.tools)
  }

  async function moveData() {
    const facts = await companyBeforeMove()
    await moveToTheEnd()
    checkReport(facts)
    expectUntouched(OLD, facts.before, 'after the move')
    const app = await checkMovedCompany(facts)
    await app.quit()
    expectConfirmed()
    expectUntouched(OLD, facts.before, 'after a day of work')
    keepRecords(facts)
  }

  /** Ended hard while the big file is copied, then once more between the two renames. */
  async function moveInterrupted() {
    const facts = await companyBeforeMove({ bigFile: true })
    const first = launchMove()
    const copy = path.join(inPair(STAGE, facts.folder), 'video.bin')
    await waitUntilFast('the big file to be under way', () => sizeOf(copy) > 50 * 1024 * 1024)
    spawnSync('taskkill', ['/F', '/T', '/PID', String(first.pid)], { stdio: 'ignore' })
    await waitUntil('the app to be gone', () => !isRunning(first.pid))
    const copied = sizeOf(copy)
    expect(copied < BIG_FILE_MB * 1024 * 1024, `ended while copying, ${Math.round(copied / 1e6)} MB of the big file`)
    expectNotMoved('ended while copying')
    expectUntouched(OLD, facts.before, 'ended while copying')

    const second = launchMove({ PELAGO_DATA_MOVE_STOP_AT: 'rename-1' })
    await waitUntil('the app to end between the renames', () => !isRunning(second.pid), 8 * 60_000)
    expect(
      existsSync(NEW.home) && !existsSync(NEW.data) && existsSync(`${NEW.data}.moving`),
      `ended between the renames: ${namesBeside()}`
    )
    expectUntouched(OLD, facts.before, 'ended between the renames')

    await moveToTheEnd()
    checkReport(facts)
    const app = await checkMovedCompany(facts)
    await app.quit()
    expectConfirmed()
    expectUntouched(OLD, facts.before, 'at the end')
    keepRecords(facts)
  }

  /** Back to the published version with everything that was made after the move. */
  async function moveBack() {
    const facts = await companyBeforeMove()
    await moveToTheEnd()
    const app = await checkMovedCompany(facts)
    await workAfterMove(app, facts)
    facts.company = await snapshotCompany(app)
    await app.call('pelago.dataMove.prepareEarlier')
    await app.quit()
    keepRecords(facts)

    const back = launchMove()
    await waitForMove(READY_FOR_FORMER, 'the way back to end')
    await waitUntil('the app to end by itself', () => !isRunning(back.pid))
    console.log(`after the way back: ${namesBeside()}`)
    expectNotMoved('after the way back')
    expect(existsSync(OLD.home) && existsSync(OLD.data), 'the old folders are in force')

    await removePelago(PELAGO_FOLDER)
    expect(runSetup(formerSetup(), ['/S']) === 0 && existsSync(FORMER_EXE), 'the published version is back')
    const former = await start(FORMER_EXE)
    await checkCompanyAfterUpdate(former, model, facts.company)
    await checkFilledCompany(former, model, facts, OLD)
    expect(former.errors.length === 0, `no errors in the window ${former.errors.join(' | ')}`.trim())
    await former.quit()
    expectNotMoved('after a day with the published version')
  }

  /** A run that fails leaves what the mover wrote, wherever it stopped. */
  const withRecords = (scenario) => async () => {
    try {
      await scenario()
    } catch (error) {
      for (const folder of [STAGE.data, NEW.data]) {
        copyRecords(folder)
      }
      throw error
    }
  }
  return {
    'move-data': withRecords(moveData),
    'move-interrupted': withRecords(moveInterrupted),
    'move-back': withRecords(moveBack)
  }
}

const sizeOf = (file) => statSync(file, { throwIfNoEntry: false })?.size ?? 0

function writeBigFile(file) {
  const block = Buffer.alloc(32 * 1024 * 1024)
  for (let at = 0; at < block.length; at += 8) {
    block.writeDoubleLE(Math.random(), at)
  }
  writeFileSync(file, '')
  for (let written = 0; written < BIG_FILE_MB; written += 32) {
    block.writeUInt32LE(written, 0)
    writeFileSync(file, block, { flag: 'a' })
  }
}

/** The copy of a big file takes only seconds. */
async function waitUntilFast(what, check) {
  const deadline = Date.now() + 5 * 60_000
  while (!check()) {
    if (Date.now() > deadline) {
      throw new Error(`Gave up waiting for ${what}. Beside each other: ${namesBeside()}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
