import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collectApprovedSensitiveReadPaths } from './pelago-direct-background-promotion-dispatch'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { isPlainEmployeeFile } from './pelago-direct-plain-read'
import { matterScopeForRequest } from './pelago-direct-matter-scope.test-fixture'
import {
  resolveSandboxedReadPath,
  resolveSandboxedWritePath,
  withApprovedSensitiveReadPath
} from './pelago-direct-path-sandbox'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const WINDOWS_HOME = 'C:\\Users\\owner\\.orca\\bots\\bot-2'
const POSIX_HOME = '/home/owner/.orca/bots/bot-2'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const SHARED = {
  writableAllowedDirs: ['C:\\Users\\owner\\.orca\\bots\\_departments\\ops\\deliverables'],
  readonlyAllowedDirs: [
    'C:\\Users\\owner\\.orca\\bots\\_shared\\exports',
    // A registered project: granted for reading, but its `.orca` files stay protected.
    'C:\\Users\\owner\\.orca\\bots\\bot-3'
  ]
}

function decide(
  path: string,
  launchDirectory: string,
  actsForOwner = true,
  folders: Partial<typeof SHARED> & { subordinateHomes?: string[] } = {}
) {
  const args = { path }
  return {
    governance: classifyExecutionGovernanceGate({
      toolName: 'read_file',
      args,
      launchDirectory,
      ...folders,
      governancePolicy: 'approval',
      permissionMode: 'ask',
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      actsForOwner,
      isAuthorizedSharedDeliverableWrite: false
    }).mode,
    policy: classifyDirectToolPolicy('read_file', args, {
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      launchDirectory,
      ...folders,
      isBotSession: true,
      actsForOwner
    }).decision
  }
}

describe('reads inside an employee home', () => {
  it.each([
    [`${WINDOWS_HOME}\\bot.json`, WINDOWS_HOME],
    ['c:\\users\\owner\\.orca\\bots\\bot-2\\memory\\notes.md', WINDOWS_HOME],
    [`${POSIX_HOME}/SOUL.md`, POSIX_HOME],
    ['bot.json', POSIX_HOME]
  ])('lets the employee read %s without approval, even under the strict policy', (path, home) => {
    expect(decide(path, home)).toEqual({ governance: 'pass', policy: 'allow' })
  })

  it.each([
    ['a secret file in its home', `${POSIX_HOME}/.env`, POSIX_HOME],
    ['a key in its home', `${POSIX_HOME}/tls/server.pem`, POSIX_HOME],
    ['its tool settings', `${POSIX_HOME}/.orca/bot-tools.json`, POSIX_HOME],
    ['saved tool credentials', `${POSIX_HOME}/bot-tool-credentials.json`, POSIX_HOME],
    ['another employee', '/home/owner/.orca/bots/bot-3/bot.json', POSIX_HOME],
    ['a longer folder name', '/home/owner/.orca/bots/bot-22/bot.json', POSIX_HOME],
    ['a path climbing out', `${POSIX_HOME}/../bot-3/bot.json`, POSIX_HOME],
    ['a project session', '/work/app/.orca/bots/bot-2/bot.json', '/work/app'],
    ['the folder that holds every home', `${POSIX_HOME}/bot.json`, '/home/owner/.orca/bots']
  ])('still asks for %s', (_name, path, home) => {
    expect(decide(path, home)).toEqual({ governance: 'governance_proposal', policy: 'ask' })
  })

  it('still refuses an external trigger', () => {
    expect(decide(`${POSIX_HOME}/bot.json`, POSIX_HOME, false)).toEqual({
      governance: 'deny',
      policy: 'deny'
    })
  })

  it('does not free other dot-folders, whose settings may hold tokens', () => {
    const scope = { launchDirectory: POSIX_HOME, actsForOwner: true }
    expect(isPlainEmployeeFile('.mcp.json', scope)).toBe(false)
    expect(isPlainEmployeeFile('.claude/settings.json', scope)).toBe(false)
  })

  it('opens the file through the sandbox, and only that file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-own-home-'))
    tempDirs.push(root)
    const home = join(root, '.orca', 'bots', 'bot-2')
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'bot.json'), '{"name":"Ops"}')
    writeFileSync(join(home, '.env'), 'A=1')
    const scope = { launchDirectory: home, actsForOwner: true }
    for (const path of ['bot.json', join(home, 'bot.json')]) {
      const granted = collectApprovedSensitiveReadPaths('read_file', { path }, scope)
      const opened = await withApprovedSensitiveReadPath(granted, () =>
        resolveSandboxedReadPath(home, path, scope)
      )
      expect(opened.displayPath).toBe('bot.json')
      await expect(
        withApprovedSensitiveReadPath(granted, () => resolveSandboxedReadPath(home, '.env', scope))
      ).rejects.toThrow(/without explicit approval/)
    }
  })

  it.each(['ENV~1', 'ORCA~1/bot-tools.json', 'server.pem::$DATA'])(
    'does not take the other name %s for an ordinary file',
    (path) => {
      const scope = { launchDirectory: WINDOWS_HOME, actsForOwner: true }
      expect(isPlainEmployeeFile(path, scope)).toBe(false)
      expect(isPlainEmployeeFile(`${WINDOWS_HOME}\\${path}`, scope)).toBe(false)
    }
  )

  it('counts as approved only what the owner was asked about', () => {
    const scope = { launchDirectory: POSIX_HOME, actsForOwner: true }
    const approved = (path: string) => collectApprovedSensitiveReadPaths('read_file', { path }, scope)
    expect(approved('notes.md')).toEqual([])
    expect(approved(`${POSIX_HOME}/notes.md`)).toEqual([])
    expect(approved('.env')).toEqual(['.env'])
    expect(approved(`${POSIX_HOME}/ENV~1`)).toContain(`${POSIX_HOME}/ENV~1`)
  })

  it('refuses .env by its short name', async ({ skip }) => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'pelago-short-name-')))
    tempDirs.push(root)
    const home = join(root, '.orca', 'bots', 'bot-2')
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, '.env'), 'A=1')
    if (process.platform !== 'win32') {
      symlinkSync(join(home, '.env'), join(home, 'ENV~1'))
    }
    // Windows can be set up without short names.
    skip(!existsSync(join(home, 'ENV~1')))
    const scope = { launchDirectory: home, actsForOwner: true }
    const granted = collectApprovedSensitiveReadPaths('read_file', { path: 'ENV~1' }, scope)
    await expect(
      withApprovedSensitiveReadPath(granted, () => resolveSandboxedReadPath(home, 'ENV~1', scope))
    ).rejects.toThrow('"ENV~1" is the short name of ".env". Use the full name.')
  })
})

describe('reads in shared company folders', () => {
  const [deliverables] = SHARED.writableAllowedDirs
  const bots = 'C:\\Users\\owner\\.orca\\bots'

  it.each([
    `${deliverables}\\guide.md`,
    `${deliverables.replaceAll('\\', '/')}/2026/report.docx`,
    `${bots}\\_shared\\exports\\weekly.csv`
  ])('lets a granted employee read %s without approval', (path) => {
    expect(decide(path, WINDOWS_HOME, true, SHARED)).toEqual({
      governance: 'pass',
      policy: 'allow'
    })
  })

  it.each([
    ['a secret file in the folder', `${deliverables}\\.env`],
    ['a key in the folder', `${deliverables}\\server.pem`],
    ['a path climbing out', `${deliverables}\\..\\MEMORY.md`],
    ['a department it does not belong to', `${bots}\\_departments\\hr\\deliverables\\pay.md`],
    ['another employee, even when registered as a project', `${bots}\\bot-3\\bot.json`]
  ])('still asks for %s', (_name, path) => {
    expect(decide(path, WINDOWS_HOME, true, SHARED)).toEqual({
      governance: 'governance_proposal',
      policy: 'ask'
    })
  })

  it('still refuses an external trigger', () => {
    expect(decide(`${deliverables}\\guide.md`, WINDOWS_HOME, false, SHARED)).toEqual({
      governance: 'deny',
      policy: 'deny'
    })
  })

  it('opens the file through the sandbox, and only that file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-shared-read-'))
    tempDirs.push(root)
    const home = join(root, '.orca', 'bots', 'bot-2')
    const folder = join(root, '.orca', 'bots', '_departments', 'ops', 'deliverables')
    mkdirSync(home, { recursive: true })
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'guide.md'), 'hi')
    writeFileSync(join(folder, 'server.pem'), 'k')
    const scope = { launchDirectory: home, actsForOwner: true, writableAllowedDirs: [folder] }
    const path = join(folder, 'guide.md')
    const granted = collectApprovedSensitiveReadPaths('read_file', { path }, scope)
    const opened = await withApprovedSensitiveReadPath(granted, () =>
      resolveSandboxedReadPath(home, path, scope)
    )
    expect(opened.displayPath).toBe('guide.md')
    await expect(
      withApprovedSensitiveReadPath(granted, () =>
        resolveSandboxedReadPath(home, join(folder, 'server.pem'), scope)
      )
    ).rejects.toThrow(/Refusing to read sensitive/)
  })

  it('opens for every tool when the owner acts, and for none otherwise', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-shared-tools-'))
    tempDirs.push(root)
    const home = join(root, '.orca', 'bots', 'bot-2')
    const folder = join(root, '.orca', 'bots', '_departments', 'ops', 'deliverables')
    mkdirSync(home, { recursive: true })
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(home, 'notes.md'), 'hi')
    writeFileSync(join(home, '.env'), 'A=1')
    writeFileSync(join(folder, 'guide.md'), 'hi')
    const open = (path: string, actsForOwner?: boolean) =>
      resolveSandboxedReadPath(home, path, { readonlyAllowedDirs: [folder], actsForOwner })

    expect((await open('notes.md', true)).displayPath).toBe('notes.md')
    expect((await open(join(folder, 'guide.md'), true)).displayPath).toBe('guide.md')
    await expect(open('.env', true)).rejects.toThrow(/without explicit approval/)
    for (const path of ['notes.md', join(folder, 'guide.md')]) {
      await expect(open(path, false)).rejects.toThrow(/external\/untrusted trigger/)
      await expect(open(path)).rejects.toThrow(/without explicit approval/)
    }
  })

  describe('the homes of the employees below a manager', () => {
    const below = `${bots}\\bot-4`
    const manager = { readonlyAllowedDirs: [below], subordinateHomes: [below] }

    it.each(['sum.md', 'drafts\\plan.md', 'MEMORY.md'])('lets the manager read %s without asking', (name) => {
      expect(decide(`${below}\\${name}`, WINDOWS_HOME, true, manager)).toEqual({
        governance: 'pass',
        policy: 'allow'
      })
    })

    it.each([
      ['a secret file', `${below}\\.env`],
      ['a key', `${below}\\server.pem`],
      ['settings in a dot-folder', `${below}\\.claude\\settings.json`],
      ['a path climbing out', `${below}\\..\\bot-5\\sum.md`],
      ['somebody who is not below them', `${bots}\\bot-5\\sum.md`]
    ])('still asks for %s', (_name, path) => {
      expect(decide(path, WINDOWS_HOME, true, manager)).toEqual({
        governance: 'governance_proposal',
        policy: 'ask'
      })
    })

    it('stays closed to an external trigger', () => {
      expect(decide(`${below}\\sum.md`, WINDOWS_HOME, false, manager)).toEqual({
        governance: 'deny',
        policy: 'deny'
      })
    })

    it('covers looking only: a command that changes something there is asked on its own', () => {
      const scope = { launchDirectory: WINDOWS_HOME, actsForOwner: true, ...manager }
      const matter = (command: string) =>
        matterScopeForRequest({
          toolName: 'run_shell',
          action: 'exec.shell',
          command,
          filePath: null,
          fileIrreversible: false,
          scope
        })
      expect(matter('node build.mjs --out notes.md')).toMatchObject({ kind: 'work' })
      expect(matter(`node build.mjs --out ${below}\\sum.md`)).toBeNull()
    })

    it('opens the file for real, and never for writing', async () => {
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'pelago-below-')))
      tempDirs.push(root)
      const [home, member] = ['bot-2', 'bot-4'].map((id) => join(root, '.orca', 'bots', id)) as [string, string]
      mkdirSync(home, { recursive: true })
      mkdirSync(join(member, '.orca'), { recursive: true })
      writeFileSync(join(member, 'sum.md'), '5050')
      writeFileSync(join(member, '.env'), 'A=1')
      const scope = { actsForOwner: true, readonlyAllowedDirs: [member], subordinateHomes: [member] }
      const open = (name: string) => resolveSandboxedReadPath(home, join(member, name), scope)
      expect(await open('sum.md')).toMatchObject({ displayPath: 'sum.md', isExternalReadonly: true })
      await expect(open('.env')).rejects.toThrow(/Refusing to read sensitive/)
      await expect(resolveSandboxedWritePath(home, join(member, 'sum.md'))).rejects.toThrow(/escapes/)
    })
  })

  it('opens a file through a link to the granted folder, but no secret behind it', async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'pelago-shared-link-')))
    tempDirs.push(root)
    const real = join(root, 'real', '.orca', 'bots')
    mkdirSync(join(real, 'bot-2'), { recursive: true })
    mkdirSync(join(real, '_shared', 'exports'), { recursive: true })
    writeFileSync(join(real, '_shared', 'exports', 'week.csv'), 'a')
    writeFileSync(join(real, '_shared', 'exports', 'server.pem'), 'k')
    symlinkSync(join(root, 'real'), join(root, 'user'), 'junction')
    const bots = join(root, 'user', '.orca', 'bots')
    const folder = join(bots, '_shared', 'exports')
    const scope = { actsForOwner: true, readonlyAllowedDirs: [folder] }
    const open = (name: string) =>
      resolveSandboxedReadPath(join(bots, 'bot-2'), join(folder, name), scope)
    expect((await open('week.csv')).displayPath).toBe('week.csv')
    await expect(open('server.pem')).rejects.toThrow(/Refusing to read sensitive/)

    // The shared folder itself can be a link too; it must not open up what it points to.
    for (const [index, target] of ['.ssh', '.orca/bots/bot-3', 'data'].entries()) {
      const behind = join(root, 'real', ...target.split('/'))
      mkdirSync(behind, { recursive: true })
      writeFileSync(join(behind, 'config.md'), 'k')
      const linked = join(real, '_shared', 'skills', `set-${index}`)
      mkdirSync(join(real, '_shared', 'skills'), { recursive: true })
      symlinkSync(behind, linked, 'junction')
      const granted = join(bots, '_shared', 'skills', `set-${index}`)
      const read = resolveSandboxedReadPath(join(bots, 'bot-2'), join(granted, 'config.md'), {
        actsForOwner: true,
        readonlyAllowedDirs: [granted]
      })
      await (target === 'data'
        ? expect(read).resolves.toMatchObject({ displayPath: 'config.md' })
        : expect(read, target).rejects.toThrow(/Refusing to read sensitive/))
    }
  })
})
