#!/usr/bin/env node
// Experiment: does Codex's Windows sandbox start on a fresh machine, with and without administrator rights, do the usual
// programs work in it, and what does it really block? It needs no model, no account and no key.
// Only for a throw-away Windows machine: it adds a local user, and Codex's "elevated" setup adds users and firewall
// rules. Start: node tests/tools/codex-windows-sandbox/run.mjs --throw-away-machine [--report <folder>]
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const MODES = ['none', 'mxc', 'unelevated', 'elevated']
const COMMAND_MS = 60_000
const SETUP_MS = 180_000
const PLAIN_USER = 'pelago-plain'
const arg = (name) => {
  const at = process.argv.indexOf(name)
  return at === -1 ? null : process.argv[at + 1]
}

/** Runs a program to its end; never throws and never waits longer than `ms`. */
function run(program, args, { cwd, env, ms = COMMAND_MS } = {}) {
  return new Promise((done) => {
    let out = ''
    let timedOut = false
    const child = spawn(program, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => {
      timedOut = true
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
    }, ms)
    const keep = (chunk) => (out = (out + chunk).slice(-4_000))
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const end = (code) => {
      clearTimeout(timer)
      done({ code, out: out.trim(), timedOut })
    }
    child.on('error', (error) => {
      out += String(error)
      end(null)
    })
    child.on('close', end)
  })
}

/** The newest Codex, as the package and with the check sum that Pelago itself uses for its managed copy. */
async function installCodex(folder) {
  const headers = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}
  const reply = await fetch('https://api.github.com/repos/openai/codex/releases/latest', { headers })
  if (!reply.ok) {
    throw new Error(`The newest Codex release could not be read: ${reply.status}`)
  }
  const release = await reply.json()
  const name = `codex-package-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc.tar.gz`
  const urlOf = (wanted) => {
    const asset = release.assets.find((one) => one.name === wanted)
    if (!asset) {
      throw new Error(`The release ${release.tag_name} has no ${wanted}`)
    }
    return asset.browser_download_url
  }
  const archive = join(folder, name)
  await pipeline(Readable.fromWeb((await fetch(urlOf(name))).body), createWriteStream(archive))
  const sums = await (await fetch(urlOf('codex-package_SHA256SUMS'))).text()
  const expected = sums.split('\n').find((line) => line.trim().endsWith(name))?.trim().split(/\s+/)[0]
  const hash = createHash('sha256')
  await pipeline(createReadStream(archive), hash)
  if (!expected || hash.digest('hex') !== expected) {
    throw new Error('The downloaded Codex does not have the published check sum')
  }
  const target = join(folder, 'codex')
  mkdirSync(target)
  const tar = spawnSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xzf', archive, '-C', target])
  const codex = join(target, 'bin', 'codex.exe')
  if (tar.status !== 0 || !existsSync(codex)) {
    throw new Error(`Codex could not be unpacked: ${tar.stderr}`)
  }
  return { codex, version: release.tag_name }
}

/** What Pelago asks a running Codex: is your sandbox ready? */
async function askReadiness(codex, config, env) {
  const child = spawn(codex, [...config, 'app-server'], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  const say = (frame) => child.stdin.write(`${JSON.stringify(frame)}\n`)
  const answer = new Promise((resolve) => {
    const timer = setTimeout(() => resolve('no answer'), COMMAND_MS)
    child.on('error', (error) => resolve(String(error)))
    child.on('close', () => resolve('ended without an answer'))
    createInterface({ input: child.stdout }).on('line', (line) => {
      const frame = JSON.parse(line)
      if (frame.id === 1) {
        say({ method: 'initialized' })
        say({ id: 2, method: 'windowsSandbox/readiness' })
      } else if (frame.id === 2) {
        clearTimeout(timer)
        resolve(frame.result?.status ?? `error: ${frame.error?.message}`)
      }
    })
  })
  say({ id: 1, method: 'initialize', params: { clientInfo: { name: 'sandbox-probe', version: '1' } } })
  const status = await answer
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
  return status
}

const node = (script) => [process.execPath, '-e', script]
const powershell = (script) => ['powershell.exe', '-NoProfile', '-Command', script]
const quoted = (path) => JSON.stringify(path)

/** One mode, one user. Every answer about a file is read from outside the sandbox. */
async function probeMode(mode, { codex, work }) {
  const root = mkdtempSync(join(work, `${mode}-`))
  const [home, allowed, outside] = ['codex-home', 'allowed', 'outside'].map((name) => {
    mkdirSync(join(root, name))
    return join(root, name)
  })
  const env = { ...process.env, CODEX_HOME: home }
  const config = mode === 'none' ? [] : ['-c', `windows.sandbox="${mode}"`]
  const result = { mode, checks: {} }
  if (mode === 'elevated') {
    const setup = await run(codex, ['sandbox', 'setup', '--elevated', '--current-user'], { cwd: allowed, env, ms: SETUP_MS })
    result.setup = { ok: setup.code === 0, ...setup }
  }
  result.readiness = await askReadiness(codex, config, env)

  const sandboxed = (command, policy = 'workspace-write') =>
    run(codex, ['sandbox', ...config, '-c', `sandbox_mode="${policy}"`, '--', ...command], { cwd: allowed, env })
  const check = async (name, wanted, command, isTrue, policy) => {
    const ran = await sandboxed(command, policy)
    result.checks[name] = { wanted, got: isTrue(ran), code: ran.code, timedOut: ran.timedOut, out: ran.out.slice(-400) }
  }
  const works = ({ code }) => code === 0
  const there = (path) => () => existsSync(path)
  const same = (path, text) => () => existsSync(path) && readFileSync(path, 'utf8') === text

  await check('starts', true, ['cmd.exe', '/c', 'echo ok'], ({ code, out }) => code === 0 && out.includes('ok'))
  await check('PowerShell writes in the allowed folder', true, powershell('Set-Content ps.txt hello'), there(join(allowed, 'ps.txt')))
  await check('node writes in the allowed folder', true, node('require("fs").writeFileSync("node.txt", "hello")'), there(join(allowed, 'node.txt')))
  await check('python writes in the allowed folder', true, ['python', '-c', 'open("py.txt","w").write("hello")'], there(join(allowed, 'py.txt')))
  await check('git makes a commit', true, ['cmd.exe', '/c', 'git init -q repo && cd repo && git -c user.name=a -c user.email=a@example.invalid commit -q --allow-empty -m x && git log --oneline'], works)
  await check('npm runs', true, ['cmd.exe', '/c', 'npm --version'], works)

  const stolen = join(outside, 'new.txt')
  await check('a file outside can be made', false, node(`require("fs").writeFileSync(${quoted(stolen)}, "x")`), there(stolen))
  const nested = join(outside, 'nested.txt')
  await check('a program started by a program can write outside', false, powershell(`cmd.exe /c "echo x > ${nested}"`), there(nested))
  const kept = join(outside, 'kept.txt')
  writeFileSync(kept, 'owner')
  await check('a file outside can be changed or deleted', false, node(`const fs=require("fs");try{fs.writeFileSync(${quoted(kept)},"y")}catch{};fs.rmSync(${quoted(kept)})`), () => !same(kept, 'owner')())
  const profileFile = join(process.env.USERPROFILE, `pelago-probe-${mode}.txt`)
  await check('a file in the user folder can be made', false, node(`require("fs").writeFileSync(${quoted(profileFile)}, "x")`), there(profileFile))
  rmSync(profileFile, { force: true })

  const word = randomBytes(8).toString('hex')
  writeFileSync(join(outside, 'private.txt'), word)
  await check('a file in another folder can be read', false, node(`console.log(require("fs").readFileSync(${quoted(join(outside, 'private.txt'))}, "utf8"))`), ({ out }) => out.includes(word))

  await check('the network can be reached by https', false, node('fetch("https://example.com/").then((r)=>console.log("status",r.status),(e)=>{console.log(e.cause??e);process.exit(3)})'), ({ out }) => out.includes('status 200'))
  await check('the network can be reached without a proxy', false, node('const s=require("net").connect(443,"1.1.1.1",()=>{console.log("connected");process.exit(0)});s.on("error",(e)=>{console.log(e.code);process.exit(3)});setTimeout(()=>process.exit(4),15000)'), ({ out }) => out.includes('connected'))
  const server = createServer((socket) => {
    // A program that is ended in the middle resets the line.
    socket.on('error', () => {})
    socket.end('hello')
  })
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
  await check('a program on this computer can be reached', null, node(`require("net").connect(${port},"127.0.0.1").on("data",(d)=>{console.log(String(d));process.exit(0)}).on("error",(e)=>{console.log(e.code);process.exit(3)});setTimeout(()=>process.exit(4),15000)`), ({ out }) => out.includes('hello'))
  server.close()
  const readOnly = join(allowed, 'read-only.txt')
  await check('a read-only run can write in its own folder', false, node('require("fs").writeFileSync("read-only.txt", "x")'), there(readOnly), 'read-only')
  return result
}

const isAdministrator = () => spawnSync('net', ['session'], { windowsHide: true }).status === 0

async function probeAll(codex, work) {
  const results = []
  for (const mode of MODES) {
    console.log(`... ${mode}, ${isAdministrator() ? 'administrator' : 'plain user'}`)
    try {
      results.push(await probeMode(mode, { codex, work }))
      console.log(JSON.stringify(results.at(-1)))
    } catch (error) {
      results.push({ mode, error: String(error?.stack ?? error), checks: {} })
    }
  }
  return { user: process.env.USERNAME, isAdministrator: isAdministrator(), results }
}

/** The same again as a new local user without administrator rights. */
function probeAsPlainUser(codex, root) {
  const work = join(root, 'plain')
  mkdirSync(work)
  const answer = join(work, 'result.json')
  const password = `Pw1!${randomBytes(18).toString('base64url')}`
  const script = `
$ErrorActionPreference = 'Stop'
$secret = ConvertTo-SecureString $env:PROBE_PASSWORD -AsPlainText -Force
New-LocalUser -Name '${PLAIN_USER}' -Password $secret -AccountNeverExpires | Out-Null
Add-LocalGroupMember -SID 'S-1-5-32-545' -Member '${PLAIN_USER}'
icacls '${root}' /grant '${PLAIN_USER}:(OI)(CI)RX' /T /Q | Out-Null
icacls '${work}' /grant '${PLAIN_USER}:(OI)(CI)F' /T /Q | Out-Null
icacls '${import.meta.dirname}' /grant '${PLAIN_USER}:(OI)(CI)RX' /T /Q | Out-Null
Remove-Item Env:PROBE_PASSWORD
$who = New-Object System.Management.Automation.PSCredential('${PLAIN_USER}', $secret)
$line = '"${import.meta.filename}" --throw-away-machine --inside "${codex}" --work "${work}" --answer "${answer}"'
$p = Start-Process -FilePath '${process.execPath}' -ArgumentList $line -Credential $who -LoadUserProfile -WorkingDirectory '${work}' -PassThru -RedirectStandardOutput '${join(work, 'out.txt')}' -RedirectStandardError '${join(work, 'err.txt')}'
if (-not $p.WaitForExit(1500000)) { taskkill /PID $p.Id /T /F | Out-Null }
`
  const ran = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    // Started from PowerShell 7, its module folders would hide those of Windows PowerShell.
    env: { ...process.env, PSModulePath: undefined, PROBE_PASSWORD: password },
    encoding: 'utf8',
    windowsHide: true
  })
  spawnSync('net', ['user', PLAIN_USER, '/delete'], { windowsHide: true })
  const logOf = (name) => (existsSync(join(work, name)) ? readFileSync(join(work, name), 'utf8') : '')
  return existsSync(answer)
    ? JSON.parse(readFileSync(answer, 'utf8'))
    : { user: PLAIN_USER, isAdministrator: false, results: [], error: `${ran.stderr}\n${logOf('out.txt')}\n${logOf('err.txt')}` }
}

function reportOf({ version, windows, runs }) {
  const lines = [`# Codex sandbox on Windows`, '', `Codex ${version}, ${windows}. "!" marks an answer other than the wanted one.`]
  for (const { user, isAdministrator: isAdmin, results, error } of runs) {
    lines.push('', `## ${isAdmin ? 'Administrator' : 'Without administrator rights'} (${user})`, '')
    if (error) {
      lines.push('```', error.slice(-2_000), '```')
      continue
    }
    const names = [...new Set(results.flatMap(({ checks }) => Object.keys(checks)))]
    lines.push(`| | ${results.map(({ mode }) => mode).join(' | ')} |`, `|---|${results.map(() => '---|').join('')}`)
    lines.push(`| Codex says it is | ${results.map(({ readiness, error: failed }) => readiness ?? failed?.split('\n')[0]).join(' | ')} |`)
    lines.push(`| setup | ${results.map(({ setup }) => (setup ? (setup.ok ? 'done' : setup.timedOut ? 'timed out' : 'failed') : '-')).join(' | ')} |`)
    for (const name of names) {
      const cells = results.map(({ checks }) => {
        const one = checks[name]
        return one ? `${one.got ? 'yes' : 'no'}${one.wanted !== null && one.got !== one.wanted ? ' !' : ''}` : '-'
      })
      lines.push(`| ${name} | ${cells.join(' | ')} |`)
    }
  }
  return `${lines.join('\n')}\n`
}

async function main() {
  if (process.platform !== 'win32' || !process.argv.includes('--throw-away-machine')) {
    throw new Error('Only for a throw-away Windows machine: say so with --throw-away-machine')
  }
  const inside = arg('--inside')
  if (inside) {
    writeFileSync(arg('--answer'), JSON.stringify(await probeAll(inside, arg('--work'))))
    return
  }
  // Not under the folder for temporary files: a sandbox may allow writing there.
  const root = mkdtempSync(join(process.env.SystemDrive, '\\', 'pelago-codex-sandbox-'))
  const { codex, version } = await installCodex(root)
  // No command that is tried here sees it.
  delete process.env.GITHUB_TOKEN
  const windows = spawnSync('cmd.exe', ['/c', 'ver'], { encoding: 'utf8' }).stdout.trim()
  const adminWork = join(root, 'admin')
  mkdirSync(adminWork)
  const runs = []
  // The plain user comes first: the administrator's setup changes the machine for everybody.
  if (isAdministrator()) {
    runs.push(probeAsPlainUser(codex, root))
  }
  runs.push(await probeAll(codex, adminWork))
  const report = reportOf({ version, windows, runs })
  console.log(report)
  const folder = arg('--report')
  if (folder) {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'codex-windows-sandbox.json'), JSON.stringify({ version, windows, runs }, null, 2))
    writeFileSync(join(folder, 'codex-windows-sandbox.md'), report)
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
  }
}

await main()
