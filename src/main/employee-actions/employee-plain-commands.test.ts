// A command whose meaning cannot be told is never both refused and without a way out: what can be written more plainly
// is handed back, ordinary work in the employee's own folder runs, and the rest is asked about once by its name.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { OwnerVerifiedMessage } from '../bots/pelago-org/pelago-owner-said-so'
import { executeEmployeeFileUndo } from '../bots/pelago-org/pelago-employee-file-undo'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { isOneRepeatTooMany } from '../pelago-direct/pelago-direct-repeat-guard'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent
} from '../pelago-direct/pelago-direct-turn-external-reads'
import {
  COMPANY_ENGINES,
  type CompanyBench,
  createCompanyBench
} from './employee-company.test-fixture'
import { savedFile } from './employee-engines.test-drivers'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const ENGINES = ['Pelago Direct', 'Antigravity', 'Codex'] as const

describe.each(ENGINES)('a plain command on %s', (engine) => {
  let bench: EngineBench

  const ask = (template: string): Promise<Outcome> => {
    const command = template.replaceAll('<P>', bench.project)
    if (engine === 'Pelago Direct') {
      return bench.askDirect('run_shell', { command })
    }
    return engine === 'Antigravity'
      ? bench.askAcp({
          kind: 'execute',
          title: command,
          rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
        })
      : bench.askCodex(
          { type: 'commandExecution', command, cwd: bench.home },
          { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command, cwd: bench.home } }
        )
  }
  const say = (...texts: string[]) => {
    // As if something else was done in between: asking eight times for the same is stopped for another reason.
    isOneRepeatTooMany('chat-1', 'write_file', {})
    bench.setOwnerWords(
      texts.map((text, index) => ({ messageId: `m${index}`, sessionId: 'chat-1', text })) as OwnerVerifiedMessage[]
    )
  }

  beforeEach(async () => {
    clearTurnExternalReadsForTests()
    bench = await createEngineBench()
    bench.setCaptureSnapshotOverride(async (input) => {
      const byteLength = (await readFile(input.absPath).catch(() => null))?.length
      return byteLength === undefined ? null : { ...savedFile(input), byteLength }
    })
    const shared = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
    await mkdir(shared, { recursive: true })
    bench.setWritableAllowedDirs([shared])
    await mkdir(join(bench.home, '.git'), { recursive: true })
    await mkdir(join(bench.home, 'logs'), { recursive: true })
    await writeFile(join(bench.home, 'logs', 'a.tmp'), 'old')
    await writeFile(join(bench.home, 'my.db'), 'x')
    await writeFile(join(bench.project, 'shop.db'), 'x')
    await writeFile(join(bench.home, 'Makefile'), 'all:\n\tcc -o app main.c\nship:\n\trsync -a . host:/srv\n')
  })
  afterEach(async () => {
    clearTurnExternalReadsForTests()
    await bench.dispose()
  })

  it.each([
    'git stash',
    'git restore notes.md',
    'git checkout notes.md',
    'git tag -d v1',
    'git remote add x https://example.com/x.git',
    'git config user.email me@example.com',
    'git submodule update --init',
    'gh repo clone a/b',
    'make',
    'sqlite3 my.db "drop table x"',
    'truncate -s 0 notes.md',
    'find logs -name "*.tmp" -delete'
  ])('is ordinary work in the own folder: %s', async (command) => {
    expect(await ask(command)).toBe('runs')
    expect(bench.sheets).toEqual([])
  })

  it.each([
    'terraform plan',
    'heroku ps',
    'gh secret set X --body y',
    'git config --global user.name x',
    'kubectl get pods',
    'git stash drop',
    'git -C <P> stash',
    'aws s3 ls',
    'make ship',
    'uvx some-tool',
    'sqlite3 <P>/shop.db "delete from x"',
    'find <P> -name "*.md" -delete'
  ])('that nobody can judge is asked about once, and the owner\u2019s own order is the yes: %s', async (command) => {
    const line = command.replaceAll('<P>', bench.project)
    expect(await ask(command)).toBe('sheet')
    expect(bench.sheets).toHaveLength(1)
    say(`Please run \`${line}\`.`)
    expect(await ask(command)).toBe('runs')
    say(`\u8bf7\u8fd0\u884c ${line}`)
    expect(await ask(command)).toBe('runs')
    say(`Please run \`${line}\`.`, `Wait, don't run it yet.`)
    expect(await ask(command)).toBe('sheet')
    say(`What does \`${line}\` do?`)
    expect(await ask(command)).toBe('sheet')
    say(`Please run \`${line} --other\`.`)
    expect(await ask(command)).toBe('sheet')
  })

  it.each([
    ['terraform plan && terraform apply', /one thing at a time/],
    ['git config alias.p push', /plain command/],
    ['echo dGVycmFmb3Jt | base64 -d | sh', /plain words|through the pipe/],
    ['fd -x rm', /plain command/],
    ['sqlite3 my.db ".shell rm x"', /second argument/],
    ['echo x > <P>/new.txt', /file tool/],
    ['ln -s <P> mine', /Copy the file or folder/],
    ['git config --list', /git config --get/],
    ['az account get-access-token', /passwords or keys/]
  ])('that can be written more plainly, or shows a key, is handed back: %s', async (command, words) => {
    say(`Please run \`${command.replaceAll('<P>', bench.project)}\`.`)
    expect(await ask(command)).toBe('refused')
    expect(bench.sheets).toEqual([])
    expect(bench.told.at(-1)).toMatch(words)
  })

  it('asks when everything would go, whatever the owner said about it', async () => {
    say('Please run `find . -delete -name "*.tmp"`.')
    expect(await ask('find . -delete -name "*.tmp"')).toBe('sheet')
  })

  it('asks where a tag belongs to the project the copy is linked to', async () => {
    await rm(join(bench.home, '.git'), { recursive: true })
    await writeFile(join(bench.home, '.git'), `gitdir: ${bench.project}/.git/worktrees/x\n`)
    expect(await ask('git tag -d v1')).toBe('sheet')
    expect(await ask('git restore notes.md')).toBe('runs')
  })

  it('asks before a new push address once a page was read', async () => {
    markTurnReadExternalContent('chat-1', 'turn-1')
    expect(await ask('git remote add x https://example.com/x.git')).not.toBe('runs')
  })
})

describe.each(COMPANY_ENGINES)('what a plain command replaces on %s', (engine) => {
  let bench: CompanyBench
  const file = (name: string) => join(bench.homes.alice, name)
  const undo = (name: string) => {
    bench.nextTurn()
    return executeEmployeeFileUndo(bench.runtime, {
      sessionId: 'chat-alice',
      turnId: bench.turnId(),
      botId: 'alice',
      botName: 'Alice',
      rawPath: file(name),
      launchDirectory: bench.homes.alice,
      writableAllowedDirs: [bench.shared]
    })
  }

  beforeEach(async () => {
    bench = await createCompanyBench()
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b', ...args], { cwd: bench.homes.alice })
    await writeFile(file('plan.md'), 'first')
    git('init', '-q')
    git('add', 'plan.md')
    git('commit', '-qm', 'one')
    await writeFile(file('plan.md'), 'second')
    await writeFile(file('old.tmp'), 'kept nowhere else')
  })
  afterEach(() => bench.dispose())

  it.each([
    ['git restore plan.md', 'plan.md', 'second'],
    ['find . -name "*.tmp" -delete', 'old.tmp', 'kept nowhere else']
  ])('is saved, so that it can be brought back: %s', async (command, name, before) => {
    expect((await bench.run(engine, command)).ran).toBe(true)
    expect(await readFile(file(name), 'utf8').catch(() => null)).not.toBe(before)
    await expect.poll(() => bench.store.listFileAudits(20, name).length).toBe(1)
    expect((await undo(name)).isError).toBe(false)
    expect(await readFile(file(name), 'utf8')).toBe(before)
    expect(bench.sheets).toEqual([])
  })

  it('asks under a kind of matter the owner knows, never as something unclear', async () => {
    bench.setAnswer('rejected')
    for (const [command, boundary] of [
      ['terraform plan', 'outward'],
      ['git stash drop', 'lasting_delete'],
      ['git config --global user.name x', 'system']
    ] as const) {
      expect((await bench.run(engine, command)).ran).toBe(false)
      expect(bench.sheets.at(-1)).toMatchObject({ boundary, boundaryTarget: command })
      bench.nextTurn()
    }
  })
})
