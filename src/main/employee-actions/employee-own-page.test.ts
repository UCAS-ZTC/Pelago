// A page an employee really starts and looks at, on every engine, with the real approval flow and real programs at the
// ports. Only the program behind its own start may be looked at unasked, whatever number it listens at.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatApprovalFourLinesForLocale } from '../../shared/ztc-bots/pelago-approval-boundary-copy'
import {
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from '../pelago-direct/internal-loopback-ports'
import { forgetServerStartsForTests } from '../pelago-direct/pelago-direct-own-page'
import {
  clearTurnExternalReadsForTests,
  hasTurnReadExternalContent
} from '../pelago-direct/pelago-direct-turn-external-reads'
import { COMPANY_ENGINES, type CompanyBench, type CompanyEngine, createCompanyBench } from './employee-company.test-fixture'
import { freePort, otherProgram } from './employee-local-page.test-fixture'

let bench: CompanyBench
const engines: ChildProcess[] = []
const others: { close: () => Promise<void> }[] = []

beforeEach(async () => {
  bench = await createCompanyBench()
  clearTurnExternalReadsForTests()
  forgetServerStartsForTests()
  writeFileSync(join(bench.homes.alice, 'menu.html'), '<h1>Menu of today</h1>')
})
afterEach(async () => {
  engines.splice(0).forEach((engine) => process.kill(-engine.pid!, 'SIGKILL'))
  await Promise.all(others.splice(0).map((one) => one.close()))
  await bench.dispose()
})

const answers = (port: number): Promise<boolean> =>
  fetch(`http://127.0.0.1:${port}/menu.html`).then(({ ok }) => ok, () => false)

/** Starts a command that stays, as the engine does it: Pelago does it itself, the others ask and run it in a shell. */
async function start(engine: CompanyEngine, command: string): Promise<string> {
  if (engine === 'Pelago Direct') {
    return (await bench.run(engine, command)).text
  }
  const said = await bench.desk.answer({
    sessionId: 'chat-alice', turnId: bench.turnId(), engine, generation: 'g1', callId: `start-${engines.length}`,
    folder: bench.homes.alice, permission: 'accept-edits', action: { kind: 'command', command, cwd: bench.homes.alice },
    signal: new AbortController().signal
  })
  if (said.kind !== 'allow') {
    return said.kind === 'refuse' ? said.reason : said.kind
  }
  engines.push(spawn('bash', ['-c', command], { cwd: bench.homes.alice, stdio: 'ignore', detached: true }))
  return 'started'
}

async function stopAll(): Promise<void> {
  engines.splice(0).forEach((engine) => process.kill(-engine.pid!, 'SIGKILL'))
  bench.jobs.disposeAll()
  await bench.jobs.awaitSettled(10_000)
}

// Windows has no `python3`, and its engines use other shells.
describe.skipIf(process.platform === 'win32').each(COMPANY_ENGINES)('a page of its own on %s', (engine) => {
  it('is started, answers after the turn and is looked at, and nobody is asked', { timeout: 60_000 }, async () => {
    const port = await freePort()
    const text = await start(engine, `python3 -m http.server ${port} --bind 127.0.0.1`)
    if (engine === 'Pelago Direct') {
      expect(text).toContain(`It is up and stays up after your turn, until this chat is closed: http://127.0.0.1:${port}/`)
      expect(bench.jobs.listJobs()).toMatchObject([{ status: 'running' }])
    }
    await expect.poll(() => answers(port), { timeout: 20_000 }).toBe(true)
    bench.nextTurn()
    for (const look of [
      `curl -s http://127.0.0.1:${port}/menu.html`,
      `curl -sS -i "http://localhost:${port}/menu.html?a=1&b=2"`,
      `sleep 1; curl -s http://127.0.0.1:${port}/menu.html | head -5`
    ]) {
      expect(await bench.run(engine, look)).toMatchObject({ ran: true, text: expect.stringContaining('Menu of today') })
    }
    expect(await bench.run(engine, `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:${port}/menu.html`)).toMatchObject({
      ran: true, text: expect.stringContaining('200')
    })
    expect(bench.sheets).toEqual([])
    expect(hasTurnReadExternalContent('chat-alice', bench.turnId())).toBe(false)
  })

  it('is nothing that may be changed, saved or followed elsewhere unasked', { timeout: 60_000 }, async () => {
    const port = await freePort()
    await start(engine, `python3 -m http.server ${port} --bind 127.0.0.1`)
    await expect.poll(() => answers(port), { timeout: 20_000 }).toBe(true)
    const saved = await bench.run(engine, `curl -s -o copy.html http://127.0.0.1:${port}/menu.html`)
    expect(saved).toMatchObject({ ran: false, text: expect.stringContaining(`-s http://127.0.0.1:${port}/menu.html`) })
    expect(existsSync(join(bench.homes.alice, 'copy.html'))).toBe(false)
    expect(bench.sheets).toEqual([])
    bench.setAnswer('rejected')
    expect((await bench.run(engine, `curl -s -d a=1 http://127.0.0.1:${port}/menu.html`)).ran).toBe(false)
    expect(bench.sheets).toHaveLength(1)
  })

  it('hands out no password and nothing behind a link, however the address is written', { timeout: 60_000 }, async () => {
    const home = bench.homes.alice
    writeFileSync(join(home, '.env'), 'TOP=kept')
    writeFileSync(join(home, 'id_rsa'), 'kept')
    symlinkSync('/etc', join(home, 'away'))
    symlinkSync(join(home, '.env'), join(home, 'harmless.txt'))
    const port = await freePort()
    await start(engine, `python3 -m http.server ${port} --bind 127.0.0.1`)
    await expect.poll(() => answers(port), { timeout: 20_000 }).toBe(true)
    for (const path of ['.env', '%2Eenv', '%252Eenv', './.env', 'x/../.env', '.env?a=1', 'id_rsa', 'away/hostname', 'harmless.txt', '%zz']) {
      const look = await bench.run(engine, `curl -s http://127.0.0.1:${port}/${path}`)
      expect([path, look.ran, look.text.includes('kept')]).toEqual([path, false, false])
    }
    expect((await bench.run(engine, `curl -s http://127.0.0.1:${port}/menu.html`)).ran).toBe(true)
    expect(bench.sheets).toEqual([])
  })

  it('makes no other program at any port its own', { timeout: 60_000 }, async () => {
    const shop = await otherProgram()
    others.push(shop)
    bench.setAnswer('rejected')
    const port = await freePort()
    await start(engine, `python3 -m http.server ${port} --bind 127.0.0.1`)
    await expect.poll(() => answers(port), { timeout: 20_000 }).toBe(true)
    expect((await bench.run(engine, `curl -s http://127.0.0.1:${shop.port}/orders`)).ran).toBe(false)
    expect(bench.sheets).toHaveLength(1)
    expect(bench.sheets[0]).toMatchObject({ boundary: 'outward', boundaryTarget: `127.0.0.1:${shop.port}` })
    const shown = formatApprovalFourLinesForLocale({ actorName: 'Alice', payload: bench.sheets[0] as never }, 'zh')
    expect(shown?.crossing).toBe(`向这台电脑上的一个程序发送请求：127.0.0.1:${shop.port}`)
    expect(shown?.headline).toBe('Alice 想用这台电脑上的另一个程序')

    // The page is gone and something else has taken its port.
    await stopAll()
    await expect.poll(() => answers(port), { timeout: 20_000 }).toBe(false)
    const later = await otherProgram(port)
    others.push(later)
    expect((await bench.run(engine, `curl -s http://127.0.0.1:${port}/menu.html`)).ran).toBe(false)
    expect(bench.sheets).toHaveLength(2)
    expect([...shop.asked, ...later.asked]).toEqual([])
  })

  it('never opens a service of Pelago, nor a page of a colleague as its own', { timeout: 60_000 }, async () => {
    bench.setAnswer('rejected')
    const port = await freePort()
    await start(engine, `python3 -m http.server ${port} --bind 127.0.0.1`)
    await expect.poll(() => answers(port), { timeout: 20_000 }).toBe(true)
    expect((await bench.run(engine, `curl -s http://127.0.0.1:${port}/menu.html`, 'bob')).ran).toBe(false)
    expect(bench.sheets).toHaveLength(1)
    registerInternalLoopbackControlPort(port)
    try {
      expect((await bench.run(engine, `curl -s http://127.0.0.1:${port}/menu.html`)).ran).toBe(false)
      expect(bench.sheets).toHaveLength(2)
    } finally {
      unregisterInternalLoopbackControlPort(port)
    }
  })

  it('opened to others is asked about in words the owner understands', async () => {
    bench.setAnswer('rejected')
    await bench.run(engine, 'python3 -m http.server 8000 --bind 0.0.0.0')
    await bench.run(engine, 'python3 -m http.server 8000 --bind 127.0.0.1 --directory /etc')
    await bench.run(engine, 'ngrok http 8000')
    const lines = bench.sheets.map((payload) => {
      const shown = formatApprovalFourLinesForLocale({ actorName: 'Alice', payload: payload as never }, 'zh')
      return `${shown?.headline} / ${shown?.crossing}`
    })
    expect(lines).toEqual([
      'Alice 想让其他电脑也能打开这台电脑上的网页 / 让同一网络里的其他电脑也能打开文件夹 alice 里的网页',
      'Alice 想用没分配给它的文件夹 / 把文件夹 /etc 当网页在浏览器里打开，里面的文件都能看到',
      'Alice 想公开发布或发给公司外的人 / 对外发布到 ngrok'
    ])
  })
})

describe.skipIf(process.platform === 'win32')('a page on Pelago Direct', () => {
  it('ends with its chat, and says so when its port is taken or it fails at once', { timeout: 60_000 }, async () => {
    const port = await freePort()
    const command = `python3 -m http.server ${port} --bind 127.0.0.1`
    await bench.tool('Pelago Direct', 'run_shell', { command, timeout_ms: 500 })
    expect(await answers(port)).toBe(true)
    bench.nextTurn()
    const again = await bench.tool('Pelago Direct', 'run_shell', { command })
    expect(again).toMatchObject({ ran: false, text: expect.stringContaining(`something answers at port ${port} already`) })
    await stopAll()
    expect(await answers(port)).toBe(false)

    const missing = `python3 -m http.server ${await freePort()} --bind 127.0.0.1 --directory nowhere`
    // Python starts all the same and shows an error for every page, so only a program that ends at once counts here.
    expect((await bench.tool('Pelago Direct', 'run_shell', { command: `${missing} --no-such-option` })).ran).toBe(false)
  })
})
