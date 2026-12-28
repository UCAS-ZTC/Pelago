import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collectApprovedSensitiveReadPaths } from './pelago-direct-background-promotion-dispatch'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { isPlainOwnHomeRead } from './pelago-direct-own-home-read'
import { resolveSandboxedReadPath, withApprovedSensitiveReadPath } from './pelago-direct-path-sandbox'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const WINDOWS_HOME = 'C:\\Users\\owner\\.orca\\bots\\bot-2'
const POSIX_HOME = '/home/owner/.orca/bots/bot-2'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function decide(path: string, launchDirectory: string, actsForOwner = true) {
  const args = { path }
  return {
    governance: classifyExecutionGovernanceGate({
      toolName: 'read_file',
      args,
      launchDirectory,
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
    expect(isPlainOwnHomeRead('.mcp.json', scope)).toBe(false)
    expect(isPlainOwnHomeRead('.claude/settings.json', scope)).toBe(false)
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
        resolveSandboxedReadPath(home, path)
      )
      expect(opened.displayPath).toBe('bot.json')
      await expect(
        withApprovedSensitiveReadPath(granted, () => resolveSandboxedReadPath(home, '.env'))
      ).rejects.toThrow(/without explicit approval/)
    }
  })
})
