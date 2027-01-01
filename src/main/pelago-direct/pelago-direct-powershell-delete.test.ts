// A delete that PowerShell cannot run is handed back with the form that runs, and nobody is asked about it.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { createEngineBench, type EngineBench } from '../employee-actions/employee-engines.test-fixture'
import { othersFilesWords } from './pelago-direct-hand-back-words'
import { unrunnableDeleteReason } from './pelago-direct-powershell-delete'

const form = (command: string) => unrunnableDeleteReason(command, 'win32')?.split('Write it like this: ')[1] ?? null

describe('which deletes cannot run', () => {
  it.each([
    ['rm "D:\\s\\a 1.txt" "D:\\s\\b.txt" "D:\\s\\c.txt"', 'Remove-Item -LiteralPath "D:\\s\\a 1.txt","D:\\s\\b.txt","D:\\s\\c.txt"'],
    ['rm -rf "D:\\s\\old"', 'Remove-Item -LiteralPath "D:\\s\\old" -Recurse -Force'],
    ['rm -f a.txt', 'Remove-Item -LiteralPath "a.txt"'],
    ['Remove-Item a.txt b.txt', 'Remove-Item -LiteralPath "a.txt","b.txt"'],
    ['rmdir /s /q old', 'Remove-Item -LiteralPath "old" -Recurse -Force'],
    ['rm *.tmp *.log', 'Remove-Item -Path "*.tmp","*.log"']
  ])('%s', (command, right) => {
    expect(form(command)).toBe(right)
    // What is told to be written is not handed back again.
    expect(form(right)).toBeNull()
  })

  it.each([
    'rm a.txt', 'rm -r old', "Remove-Item 'a.txt','b.txt'", 'Remove-Item -LiteralPath "a.txt", "b.txt" -Force',
    'Remove-Item -Path old -Recurse -Force -ErrorAction SilentlyContinue', 'Remove-Item old -Exclude *.md -Recurse',
    'bash -c "rm -rf old"', 'wsl rm -rf old', 'Get-ChildItem a b', 'echo rm a b'
  ])('leaves alone: %s', (command) => expect(form(command)).toBeNull())

  it('says nothing where the shell is bash', () => expect(unrunnableDeleteReason('rm -rf a b', 'linux')).toBeNull())
})

describe('on every engine', () => {
  let bench: EngineBench
  let shared: string
  beforeAll(async () => {
    bench = await createEngineBench()
    shared = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
    await mkdir(shared, { recursive: true })
    for (const name of ['1.txt', '2.txt']) {
      await writeFile(join(shared, name), 'bobs')
    }
    bench.setWritableAllowedDirs([shared])
  })
  afterAll(() => bench.dispose())
  beforeEach(() => {
    bench.sheets.length = 0
    bench.told.length = 0
  })

  const engines = {
    'Pelago Direct': (command: string) => bench.askDirect('run_shell', { command }),
    Antigravity: (command: string) =>
      bench.askAcp({ kind: 'execute', title: command, rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 } }),
    Codex: (command: string) =>
      bench.askCodex(
        { type: 'commandExecution', command, cwd: bench.home },
        { method: CODEX_COMMAND_APPROVAL_METHOD, params: { command, cwd: bench.home } }
      )
  }

  it.each(Object.entries(engines))('asks once, about the form that runs: %s', async (_name, ask) => {
    const names = [join(shared, '1.txt'), join(shared, '2.txt')]
    bench.setPlatform('win32')
    expect(await ask(`rm "${names.join('" "')}"`)).toBe('refused')
    expect(bench.sheets).toEqual([])
    expect(bench.told.at(-1)).toContain(`Remove-Item -LiteralPath "${names.join('","')}"`)
    expect(await ask(`Remove-Item -LiteralPath "${names.join('","')}"`)).toBe('sheet')
    expect(bench.sheets).toHaveLength(1)
  })

  it('teaches the form of the system it runs on', () => {
    expect(othersFilesWords('D:\\s\\a.txt')).toContain('Remove-Item -LiteralPath "D:\\s\\a.txt","<the next one>"')
    expect(othersFilesWords('/s/a.txt')).toContain('rm "/s/a.txt" "<the next one>"')
  })
})
