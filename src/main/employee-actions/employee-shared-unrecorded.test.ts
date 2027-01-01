// Files in the shared folder nobody is on record for, as an employee left them before 0.2.23 with a plain command, and
// reports of an employee's own that the owner changed since.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { executeEmployeeFileUndo } from '../bots/pelago-org/pelago-employee-file-undo'
import { namesFileToWrite } from '../bots/pelago-org/pelago-shared-file-standing-order'
import {
  closeStepSession,
  openStepSession
} from '../bots/pelago-pipelines/pelago-pipeline-tool-record'
import {
  COMPANY_ENGINES,
  type CompanyBench,
  createCompanyBench
} from './employee-company.test-fixture'

let bench: CompanyBench
let S: string
const read = (name = 'daily.csv') => readFile(join(S, name), 'utf8')
const undo = (name = 'daily.csv') => {
  bench.nextTurn()
  return executeEmployeeFileUndo(bench.runtime, {
    sessionId: 'chat-alice',
    turnId: bench.turnId(),
    botId: 'alice',
    botName: 'Alice',
    rawPath: join(S, name),
    launchDirectory: bench.homes.alice,
    writableAllowedDirs: [S]
  })
}
const recorded = (count: number, name = 'daily.csv') =>
  expect.poll(() => bench.store.listFileAudits(20, name).length).toBe(count)

beforeEach(async () => {
  bench = await createCompanyBench()
  S = bench.shared
  await writeFile(join(S, 'daily.csv'), 'yesterday')
  await writeFile(join(bench.homes.alice, 'daily.csv'), 'today')
})
afterEach(async () => {
  closeStepSession('chat-alice')
  await bench.dispose()
})

describe.each(COMPANY_ENGINES)('a shared file without a record on %s', (engine) => {
  it.each([
    'cp daily.csv "S/daily.csv"',
    'cat daily.csv > "S/daily.csv"',
    'mv daily.csv "S/daily.csv"',
    'cat daily.csv | tee "S/daily.csv"'
  ])('is written again, saved for undo and known as the employee\u2019s from then on: %s', async (command) => {
    expect((await bench.run(engine, command.replace('S/', `${S}/`))).ran).toBe(true)
    expect(await read()).toBe('today')
    await recorded(1)
    bench.nextTurn()
    await writeFile(join(bench.homes.alice, 'daily.csv'), 'tomorrow')
    expect((await bench.run(engine, command.replace('S/', `${S}/`))).ran).toBe(true)
    await recorded(2)
    expect((await undo()).isError).toBe(false)
    expect(await read()).toBe('today')
    expect(bench.sheets).toEqual([])
  })

  it('is written by the file tool, in every mode as before', async () => {
    for (const policy of ['balanced', 'autonomous', 'approval'] as const) {
      await writeFile(join(S, `${policy}.csv`), 'yesterday')
      bench.setPolicy(policy)
      const { ran } = await bench.tool(engine, 'write_file', {
        path: join(S, `${policy}.csv`),
        content: 'today'
      })
      expect(ran, policy).toBe(true)
      expect(await read(`${policy}.csv`)).toBe('today')
      expect((await undo(`${policy}.csv`)).isError, policy).toBe(false)
      expect(await read(`${policy}.csv`)).toBe('yesterday')
    }
    // Strict mode asks before every write, as it always did.
    expect(bench.sheets).toHaveLength(1)
  })

  it('may be written by a script that names it, and is still asked about before it is deleted', async () => {
    await writeFile(join(bench.homes.alice, 'make.py'), `open('${S}/daily.csv','w').write('today')`)
    expect((await bench.run(engine, 'python3 make.py')).ran).toBe(true)
    await recorded(1)
    await writeFile(join(S, 'other.csv'), 'whose')
    bench.setAnswer('rejected')
    expect((await bench.run(engine, `rm "${S}/other.csv"`)).ran).toBe(false)
    expect(bench.sheets).toMatchObject([{ boundary: 'lasting_delete', boundaryTarget: 'other.csv' }])
  })
})

describe.each(COMPANY_ENGINES)('a report of its own that somebody changed since, on %s', (engine) => {
  const write = () => bench.run(engine, `cp daily.csv "${S}/daily.csv"`)
  beforeEach(async () => {
    await write()
    await recorded(1)
    bench.nextTurn()
    await writeFile(join(S, 'daily.csv'), 'today, with a note of the owner')
  })

  it('is not replaced silently: the employee is told that it was changed, and gets a free name', async () => {
    const { ran, text } = await write()
    expect(ran).toBe(false)
    expect(text).toContain('your owner or somebody else changed it after you wrote it')
    expect(text).toContain('daily-2.csv')
    const byTool = await bench.tool(engine, 'write_file', {
      path: join(S, 'daily.csv'),
      content: 'x'
    })
    expect(byTool).toMatchObject({ ran: false, text: expect.stringContaining('changed it after') })
    expect(await read()).toBe('today, with a note of the owner')
  })

  it.each([
    ['\u6bcf\u5929\u65e9\u4e0a\u628a\u6628\u5929\u7684\u9500\u91cf\u5199\u5230 daily.csv\u3002', true],
    ['Every morning update daily.csv with the new numbers.', true],
    ['Every morning read daily.csv and tell me what changed.', false],
    ['Update the numbers. Do not overwrite daily.csv.', false]
  ])('is written again where the scheduled task orders it: %s', async (words, isOrdered) => {
    bench.setTask(words)
    expect((await write()).ran).toBe(isOrdered)
    if (isOrdered) {
      expect(await read()).toBe('today')
      await recorded(2)
      expect((await undo()).isError).toBe(false)
    }
    expect(await read()).toBe('today, with a note of the owner')
  })

  it('is written again where the workflow step orders it', async () => {
    openStepSession('chat-alice', { stepExecId: 'e', runId: 'r', nodeId: 'n2', botId: 'alice' })
    Object.assign(bench.runtime, {
      pelagoPipelines: {
        store: () => ({
          getDefinitionForRun: async () => ({
            rootNode: {
              id: 'root',
              kind: 'sequence',
              steps: [
                { id: 'n1', kind: 'agent_step', promptTemplate: 'Collect the numbers.' },
                { id: 'n2', kind: 'agent_step', promptTemplate: 'Save them as daily.csv.' }
              ]
            }
          })
        })
      }
    })
    expect((await write()).ran).toBe(true)
    expect(await read()).toBe('today')
  })

  it('stays a colleague\u2019s where the colleague is on record, whatever the task says', async () => {
    bench.setTask('Every morning update bobs.csv.')
    await bench.tool('Pelago Direct', 'write_file', { path: join(S, 'bobs.csv'), content: 'b' }, 'bob')
    const { ran, text } = await bench.run(engine, `cp daily.csv "${S}/bobs.csv"`)
    expect(ran).toBe(false)
    expect(text).toContain('written by Bob')
  })
})

describe('what counts as an order to write the file', () => {
  it.each([
    ['Save the result as report.xlsx', true],
    ['Export the table to "D:\\out\\report.xlsx".', true],
    ['\u6bcf\u5468\u4e00\u751f\u6210 report.xlsx \u5e76\u53d1\u7ed9\u6211', true],
    ['\u628a report.xlsx \u66f4\u65b0\u4e00\u4e0b', true],
    ['Write a summary of report.xlsx', false],
    ['\u6839\u636e report.xlsx \u5199\u4e00\u4efd\u6458\u8981', false],
    ['\u8bfb report.xlsx\uff0c\u7136\u540e\u66f4\u65b0 daily.csv', false],
    ['\u4e0d\u8981\u66f4\u65b0 report.xlsx', false],
    ['Update my-report.xlsx', false]
  ])('%s', (text, isOrder) => expect(namesFileToWrite(text, '/s/report.xlsx')).toBe(isOrder))
})
