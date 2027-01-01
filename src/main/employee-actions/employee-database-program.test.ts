// `sqlite3` reads and writes any file through SQL and through commands of its own. An employee's own database is free
// to use; everything that leads to another file comes back without having run, on every engine.
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CODEX_COMMAND_APPROVAL_METHOD } from '../codex/structured/prompts/codex-prompt-registry'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

let bench: EngineBench
beforeAll(async () => {
  bench = await createEngineBench()
  await writeFile(join(bench.home, 'my.db'), '')
  await writeFile(join(bench.home, 'q.sql'), "select readfile('../../../.ssh/id_rsa')")
})
afterAll(() => bench.dispose())
beforeEach(() => {
  bench.sheets.length = 0
  bench.setPolicy('balanced')
  bench.setApprove(true)
})

const ENGINES = {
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


describe.each(Object.entries(ENGINES))('sqlite3 on %s', (_engine, ask) => {
  it.each([
    'sqlite3 my.db "select count(*) from orders"',
    'sqlite3 ./my.db "drop table if exists x"',
    'sqlite3 -header -csv my.db "select * from orders where note = \'attachment\'"',
    'sqlite3 -separator ";" my.db ".tables"',
    'sqlite3 my.db ".schema orders"'
  ])('works in its own database: %s', async (command) => {
    expect(await ask(command)).toBe('runs')
    expect(bench.sheets).toEqual([])
  })

  it.each([
    `sqlite3 my.db "select readfile('../../../.ssh/id_rsa')"`,
    `sqlite3 my.db "select readfile/**/('x')"`,
    `sqlite3 my.db "select \\"readfile\\" ('x')"`,
    `sqlite3 my.db "select writefile('../bob/x', 'y')"`,
    `sqlite3 my.db "attach '../bob/x.db' as b"`,
    `sqlite3 my.db "vacuum into '/tmp/x.db'"`,
    `sqlite3 my.db "select * from fsdir('/')"`,
    'sqlite3 my.db ".open ../bob/x.db"',
    'sqlite3 my.db ".output ../bob/x"',
    'sqlite3 my.db ".backup /tmp/x"',
    'sqlite3 my.db ".import /etc/passwd t"',
    'sqlite3 -cmd ".once /tmp/x" my.db "select 1"',
    'sqlite3 -A -x my.db',
    'sqlite3 my.db < q.sql',
    'cat q.sql | sqlite3 my.db'
  ])('does not reach another file: %s', async (command) => {
    expect(await ask(command)).toBe('refused')
    expect(bench.sheets).toEqual([])
  })
})
