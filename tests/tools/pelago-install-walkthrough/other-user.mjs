// Runs a scenario in a Windows account of its own, whose name has a space and Chinese letters, as many
// users have it. Only a machine of GitHub lets a script make one.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const NAME = 'Li 小明'
const FOLDER = 'C:\\pelago-other-user'
const USERS = '*S-1-5-32-545'

/** `args` of run.mjs, with every file it names; they are copied to where the account may read them. */
export async function runAsOtherUser({ scenario, setup, formerSetup, out }) {
  const ownOut = path.join(FOLDER, 'out')
  mkdirSync(ownOut, { recursive: true })
  const installers = { setup, 'former-setup': formerSetup }
  const args = [scenario, '--out', ownOut]
  for (const [name, file] of Object.entries(installers)) {
    const copy = path.join(FOLDER, `${name}-${path.basename(file)}`)
    copyFileSync(file, copy)
    args.push(`--${name}`, copy)
  }
  const script = path.join(FOLDER, 'start.mjs')
  const log = path.join(FOLDER, 'output.log')
  const runner = path.join(import.meta.dirname, 'run.mjs')
  writeFileSync(
    script,
    `import { spawnSync } from 'node:child_process'\n` +
      `import { openSync } from 'node:fs'\n` +
      `const log = openSync(${JSON.stringify(log)}, 'a')\n` +
      `const { status } = spawnSync(process.execPath, ${JSON.stringify([runner, ...args])}, { stdio: ['ignore', log, log] })\n` +
      `process.exit(status ?? 98)\n`
  )
  writeFileSync(
    path.join(FOLDER, 'start.json'),
    JSON.stringify({
      node: process.execPath,
      script,
      folder: FOLDER,
      env: { PATH: process.env.PATH, GITHUB_ACTIONS: 'true' }
    })
  )
  copyFileSync(path.join(import.meta.dirname, 'other-user.ps1'), path.join(FOLDER, 'other-user.ps1'))
  run('icacls', [FOLDER, '/grant', `${USERS}:(OI)(CI)F`, '/T', '/Q'])
  run('icacls', [path.resolve(import.meta.dirname, '../../..'), '/grant', `${USERS}:(OI)(CI)RX`, '/Q'])

  startAs(randomBytes(12).toString('base64'))
  const status = await follow(log, path.join(FOLDER, 'exit.txt'))
  cpSync(ownOut, out, { recursive: true })
  if (status !== 0) {
    throw new Error(`The scenario ended with ${status} in the account "${NAME}".`)
  }
  console.log(`ok: all of it in the account "${NAME}"`)
}

function startAs(secret) {
  const script =
    `$ErrorActionPreference = 'Stop'; ` +
    `$password = ConvertTo-SecureString $env:OTHER_USER_PASSWORD -AsPlainText -Force; ` +
    `New-LocalUser -Name $env:OTHER_USER_NAME -Password $password -PasswordNeverExpires | Out-Null; ` +
    `Add-LocalGroupMember -SID S-1-5-32-545 -Member $env:OTHER_USER_NAME; ` +
    `$login = New-Object pscredential($env:OTHER_USER_NAME, $password); ` +
    `Start-Process powershell.exe -Credential $login -LoadUserProfile -WorkingDirectory '${FOLDER}' ` +
    `-ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ${FOLDER}\\other-user.ps1'`
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    OTHER_USER_NAME: NAME,
    OTHER_USER_PASSWORD: `Aa1!${secret}`
  })
}

function run(command, args, env = {}) {
  const { status, stderr, stdout } = spawnSync(command, args, { encoding: 'utf8', env: { ...process.env, ...env } })
  if (status !== 0) {
    throw new Error(`${path.basename(command)} failed: ${stderr || stdout}`)
  }
}

/** Prints what the other account writes, until it has left its result. */
async function follow(log, exit) {
  const deadline = Date.now() + 25 * 60_000
  let shown = 0
  for (;;) {
    const ended = existsSync(exit)
    const text = existsSync(log) ? readFileSync(log) : Buffer.alloc(0)
    process.stdout.write(text.subarray(shown))
    shown = text.length
    if (ended) {
      return Number(readFileSync(exit, 'utf8'))
    }
    if (Date.now() > deadline) {
      throw new Error('The other account did not come to an end within 25 minutes.')
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
}
