import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ownFileDeleteRedirect } from './pelago-direct-file-delete-command'
import { ownFilesOfPatternDelete } from './pelago-direct-own-pattern-delete'

let root = ''
let home = ''
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-pattern-'))).replaceAll('\\', '/')
  home = `${root}/.orca/bots/bot-1`
  for (const folder of ['memory', 'out', 'test_folder', 'many']) {
    mkdirSync(join(home, folder), { recursive: true })
  }
  for (const name of ['test_a.md', 'test_b.txt', 'Test_c.md', 'draft.md', 'SOUL.md', 'MEMORY.md', 'memory/may.md', 'out/old_1.log', '.env', 'server.pem', 'servant.md']) {
    writeFileSync(join(home, name), name)
  }
  for (let i = 0; i < 31; i += 1) {
    writeFileSync(join(home, 'many', `page${i}.txt`), 'x')
  }
  writeFileSync(join(root, 'test_outside.md'), 'x')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const files = (command: string, cwd?: string) =>
  ownFilesOfPatternDelete(command.replaceAll('HOME', home), cwd, { launchDirectory: home, actsForOwner: true })
    ?.map((path) => path.slice(home.length + 1))
    .sort()

describe('a delete command with a pattern', () => {
  it.each([
    ['rm test_?.md', ['Test_c.md', 'test_a.md']],
    ['Remove-Item -Force -ErrorAction SilentlyContinue "HOME/test_*.*"', ['Test_c.md', 'test_a.md', 'test_b.txt']],
    ['Remove-Item test_a*,test_b*', ['test_a.md', 'test_b.txt']],
    ['del out/old_*', ['out/old_1.log']],
    ['rm -f draft.md test_b*', ['draft.md', 'test_b.txt']],
    ['rm nothing_like_this*', []]
  ])('knows the files of %s', (command, expected) => {
    expect(files(command)).toEqual(expected)
  })

  it('looks in the folder the command runs in', () => {
    expect(files('rm old_*', 'out')).toEqual(['out/old_1.log'])
    expect(files('rm old_*')).toEqual([])
  })

  it.each([
    'rm draft.md',
    'rm *',
    'rm *.*',
    'rm te*',
    'rm SOU*',
    'rm ME*.md',
    'rm memory/ma*',
    'rm serv*',
    'rm -r test_*',
    'Remove-Item -Recurse test_a*',
    'Remove-Item -LiteralPath test_a*',
    'rm */old_*',
    'rm ../test_*',
    'rm "HOME/../../../test_*"',
    'rm many/page*',
    'rm [st]est_a*',
    'rm test_a*; git push',
    'rm $HOME/test_*',
    'git rm test_*',
    'ls test_*'
  ])('leaves %s to the owner', (command) => {
    expect(files(command)).toBeUndefined()
  })

  it('counts for nobody but an employee at work for the owner', () => {
    expect(ownFilesOfPatternDelete('rm test_a*', undefined, { launchDirectory: home, actsForOwner: false })).toBeNull()
    expect(ownFilesOfPatternDelete('rm test_a*', undefined, { launchDirectory: root, actsForOwner: true })).toBeNull()
  })

  it('tells an employee of Pelago Direct which files to delete with its own tool', () => {
    const tell = (command: string) => ownFileDeleteRedirect(command, undefined, { launchDirectory: home, actsForOwner: true })
    expect(tell('rm test_b*')).toContain(`These are the files: ${home}/test_b.txt`)
    expect(tell('rm nothing_like_this*')).toContain('there is nothing to delete')
    expect(tell('rm *')).toBeNull()
  })
})
