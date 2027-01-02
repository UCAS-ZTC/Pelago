// The small Pelago folder inside an employee's home and inside projects, with real folders and real Git.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PelagoDataPair } from '../../shared/app-lifecycle/pelago-data-places'
import { changeBotToolServers, readBotToolServers } from '../bots/bot-tools-file'
import { botToolsPath } from '../bots/bot-tools-path'
import {
  enqueuePendingRescuedContext,
  readPendingRescuedContext
} from '../bots/pelago-bot-rescued-context-store'
import { browserClientDownloadDirectory } from '../runtime/browser/downloads/browser-client-download-transfers'
import {
  newFolderSetupRunnerPath,
  removeFolderSetupRunnerFiles
} from '../workspace-hooks/folder-setup-runner-files'
import {
  readIssueCommand,
  readIssueCommandUnlessWslStopped,
  writeIssueCommand
} from '../workspace-hooks/issue-command-file'
import { installPelagoDataPlacesForTests } from './data-places-in-force'

let root = ''
const inForce = (pair: PelagoDataPair) =>
  installPelagoDataPlacesForTests({ pair, homeDir: root, appDataDir: null, reason: 'mark' })
const put = (name: string, text: string) => {
  const path = join(root, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const has = (name: string) => existsSync(join(root, name))
const TOOLS = JSON.stringify({
  servers: [{ id: 's1', name: 'notes', command: 'node', args: ['x.js'] }]
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-inner-'))
})
afterEach(() => {
  installPelagoDataPlacesForTests(null)
  rmSync(root, { recursive: true, force: true })
})

describe("an employee's settings", () => {
  it('lie under the name in force', () => {
    inForce('old')
    expect(botToolsPath(root)).toBe(join(root, '.orca', 'bot-tools.json'))
    inForce('new')
    expect(botToolsPath(root)).toBe(join(root, '.pelago', 'bot-tools.json'))
    put('.orca/other.json', '{}')
    put('.pelago/bot-tools.json', TOOLS)
    expect(botToolsPath(root)).toBe(join(root, '.pelago', 'bot-tools.json'))
  })

  it('no tool is lost in a home that still has the old name, and a change goes to the same file', async () => {
    put('.orca/bot-tools.json', TOOLS)
    inForce('new')
    expect((await readBotToolServers(root)).map(({ name }) => name)).toEqual(['notes'])
    await changeBotToolServers(root, (servers) =>
      servers.map((one) => ({ ...one, name: 'renamed' }))
    )
    expect(readFileSync(join(root, '.orca', 'bot-tools.json'), 'utf8')).toContain('renamed')
    expect(has('.pelago')).toBe(false)
  })

  it('excerpts waiting for the chat follow', async () => {
    inForce('new')
    await enqueuePendingRescuedContext(root, {
      id: 'e1',
      targetSessionId: 't',
      sourceSessionId: 's',
      sourceTitle: 'Old chat',
      messageCount: 1,
      chars: 5,
      text: 'hello',
      mergedAt: 1
    })
    expect(has('.pelago/pelago-rescued-context.json')).toBe(true)
    expect(has('.orca')).toBe(false)
    expect((await readPendingRescuedContext(root, 't'))?.ids).toEqual(['e1'])
  })
})

describe("a project's own command for issues", () => {
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
      cwd: root
    })
  beforeEach(() => git('init', '-q'))
  const readForLaunch = () => readIssueCommandUnlessWslStopped(root, { wakeWslDistro: true })

  it('before a move everything stays under the old name', async () => {
    inForce('old')
    put('.pelago/issue-command', 'not ours yet')
    expect(readIssueCommand(root).localContent).toBeNull()
    await writeIssueCommand(root, 'fix it')
    expect(readFileSync(join(root, '.orca', 'issue-command'), 'utf8')).toBe('fix it\n')
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe('.orca\n')
  })

  it('after a move an old one is read and trusted as before; a newer one comes first', async () => {
    put('.orca/issue-command', 'from before')
    inForce('new')
    expect(await readForLaunch()).toMatchObject({
      effectiveContent: 'from before',
      localFilePath: join(root, '.orca', 'issue-command'),
      localUntracked: true
    })
    await writeIssueCommand(root, 'newer')
    expect(await readForLaunch()).toMatchObject({
      effectiveContent: 'newer',
      localFilePath: join(root, '.pelago', 'issue-command'),
      localUntracked: true
    })
    expect(readFileSync(join(root, '.orca', 'issue-command'), 'utf8')).toBe('from before')
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe('.pelago\n')
  })

  it.each(['.orca', '.pelago'])(
    'one that came with the repository in %s is not trusted',
    async (name) => {
      put(`${name}/issue-command`, 'from a stranger')
      git('add', '-f', '.')
      git('commit', '-q', '-m', 'x')
      inForce('new')
      const read = await readForLaunch()
      expect(read.effectiveContent).toBe('from a stranger')
      expect(read.localUntracked).toBeUndefined()
    }
  )

  it('an emptied command does not bring the old one back', async () => {
    put('.orca/issue-command', 'from before')
    inForce('new')
    await writeIssueCommand(root, 'newer')
    await writeIssueCommand(root, '')
    expect(readIssueCommand(root).source).toBe('none')
  })
})

it('start scripts of a folder project: new ones under the name in force, old ones removed too', async () => {
  const id = 'folder:x'
  inForce('old')
  const old = newFolderSetupRunnerPath(root, id, 'sh')
  expect(old.startsWith(join(root, '.orca'))).toBe(true)
  put(old.slice(root.length + 1), 'x')
  inForce('new')
  const current = newFolderSetupRunnerPath(root, id, 'sh')
  expect(current.startsWith(join(root, '.pelago'))).toBe(true)
  put(current.slice(root.length + 1), 'x')
  await removeFolderSetupRunnerFiles(root, id)
  expect([existsSync(old), existsSync(current)]).toEqual([false, false])
})

it('downloads of the browser lie under the name in force', () => {
  inForce('old')
  expect(browserClientDownloadDirectory()).toBe('.orca/browser-downloads')
  inForce('new')
  expect(browserClientDownloadDirectory()).toBe('.pelago/browser-downloads')
})
