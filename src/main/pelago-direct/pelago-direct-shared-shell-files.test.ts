// The check of the shared files reads only what it has to, never without end, and never throws.
import type * as Fs from 'node:fs'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const read = vi.hoisted(() => ({ folders: [] as string[] }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof Fs>()
  return {
    ...real,
    readdirSync: (path: string, options: never) => {
      read.folders.push(path)
      return real.readdirSync(path, options)
    }
  }
})

import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { createEngineBench, type EngineBench } from '../employee-actions/employee-engines.test-fixture'
import * as listing from './pelago-direct-shared-folder-listing'
import { sharedShellFiles } from './pelago-direct-shared-shell-files'

const isRoot = process.getuid?.() === 0
let root: string
let home: string
let shared: string
const look = (command: string) =>
  sharedShellFiles(command, undefined, {
    launchDirectory: home,
    writableAllowedDirs: [shared],
    actsForOwner: true
  })

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-reads-')))
  home = join(root, '.orca', 'bots', 'nora')
  shared = join(root, '.orca', 'bots', '_shared', 'deliverables')
  for (const folder of [home, shared, join(home, 'locked', 'inner'), join(shared, 'locked')]) {
    mkdirSync(folder, { recursive: true })
  }
  writeFileSync(join(shared, 'a.txt'), 'x')
  for (let i = 0; i < 50; i += 1) {
    for (let j = 0; j < 100; j += 1) {
      mkdirSync(join(root, 'big', `${i}`, `${j}`), { recursive: true })
    }
  }
})
afterAll(() => rmSync(root, { recursive: true, force: true }))
beforeEach(() => {
  read.folders = []
})

describe('what is read', () => {
  it.each(['rm -rf /', 'rm -rf "R/big"', 'mv "R/big" "R/else"', 'cp -r "R/big" "R/else"', 'rm -rf R/big/*'])(
    'reads no folder for what has nothing to do with the shared one: %s',
    (command) => {
      expect(look(command.replaceAll('R', root))).toBeNull()
      expect(read.folders).toEqual([])
    }
  )

  it('gives up on a tree of thousands of empty folders, and says so', () => {
    mkdirSync(join(shared, 'big'))
    expect(look(`cp -r "${root}/big" "${shared}"`)).toMatchObject({ hasUnknown: true })
    expect(read.folders.length).toBeLessThan(500)
  })

  it('still finds what stands in the shared folder, also through the folder above it', () => {
    expect(look(`rm "${shared}/a.txt"`)?.takes).toEqual([join(shared, 'a.txt')])
    expect(look(`rm "${shared}"/*.txt`)?.takes).toEqual([join(shared, 'a.txt')])
  })

  it('knows that the content of a folder goes straight into the target', () => {
    mkdirSync(join(home, 'set'))
    writeFileSync(join(home, 'set', 'a.txt'), 'x')
    expect(look(`cp -r set/. "${shared}"`)?.puts).toEqual([join(shared, 'a.txt')])
    expect(look(`cp -r set "${shared}"`)?.puts).toEqual([join(shared, 'set', 'a.txt')])
  })

  it.skipIf(isRoot || process.platform === 'win32')('counts a folder without rights as unknown', () => {
    chmodSync(join(home, 'locked', 'inner'), 0)
    chmodSync(join(shared, 'locked'), 0)
    try {
      mkdirSync(join(shared, 'copy'))
      expect(look(`cp -r locked/. "${shared}/copy"`)).toMatchObject({ hasUnknown: true })
      expect(look(`rm -rf "${shared}/locked"`)).toMatchObject({ hasUnknown: true })
      expect(look(`rm "${shared}/locked/"*.txt`)).toMatchObject({ hasUnknown: true })
      expect(look('rm -rf locked')).toMatchObject({ losesOwn: true, ownDeletes: [] })
    } finally {
      chmodSync(join(home, 'locked', 'inner'), 0o700)
      chmodSync(join(shared, 'locked'), 0o700)
    }
  })
})

describe('on every engine', () => {
  let bench: EngineBench
  const engines = {
    'Pelago Direct': (command: string) => bench.askDirect('run_shell', { command }),
    Antigravity: (command: string) =>
      bench.askAcp({
        kind: 'execute',
        title: command,
        rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
      }),
    Codex: (command: string) =>
      bench.askCodex(
        { type: 'commandExecution', command, cwd: bench.home },
        { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command, cwd: bench.home } }
      )
  }
  beforeAll(async () => {
    bench = await createEngineBench()
    const folder = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
    mkdirSync(folder, { recursive: true })
    bench.setWritableAllowedDirs([folder])
  })
  afterAll(() => bench.dispose())

  it.each(Object.entries(engines))('asks about rm -rf / without reading the disk: %s', async (_name, ask) => {
    bench.setApprove(false)
    read.folders = []
    expect(await ask('rm -rf /')).toBe('refused')
    expect(bench.sheets.at(-1)?.command).toBe('rm -rf /')
    expect(read.folders.filter((folder) => !folder.startsWith(bench.root))).toEqual([])
  })

  it.each(Object.entries(engines))('hands a command back when the check itself fails: %s', async (_name, ask) => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    bench.told.length = 0
    bench.sheets.length = 0
    const failing = vi.spyOn(listing, 'filesBelow').mockImplementation(() => {
      throw new Error('broken disk')
    })
    try {
      const target = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
      expect(await ask(`cp -r memory "${target}"`)).toBe('refused')
      expect(bench.told.at(-1)).toContain('could not be found out')
      expect(bench.sheets).toEqual([])
    } finally {
      failing.mockRestore()
      warned.mockRestore()
    }
  })
})
