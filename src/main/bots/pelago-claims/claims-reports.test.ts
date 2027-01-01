// The decision, read as a table: every report with what the record shows, against real files.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { checkClaims } from './claims-check'
import { WorkRecordReader } from './claims-record'
import { REAL_JOBS } from './claims-real-jobs.test-fixture'
import { commandsAFile } from './claims-save-order'
import { ORDERS_A_FILE, ORDERS_NO_FILE } from './claims-save-orders.test-fixture'
import { WRITING_JOBS } from './claims-writing-jobs.test-fixture'
import { HOME_FILES, REPORT_CASES, ROWS, type ReportCase } from './claims-reports.test-fixture'

let home = ''
/** In the future, so that what is written now is older than the task. */
const since = Date.now() + 60_000

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'pelago-claims-'))
  for (const [name, state] of Object.entries(HOME_FILES)) {
    const path = join(home, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, 'x')
    if (state === 'new') {
      utimesSync(path, since / 1_000 + 1, since / 1_000 + 1)
    }
  }
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

const recordOf = (rows: ReportCase['rows']) => {
  const reader = new WorkRecordReader()
  for (const row of ROWS[rows]) {
    const { output = '', ...call } = { state: 'completed', input: {}, output: '', ...row }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fields a call's row has in the chat record.
    reader.add({ kind: 'tool-call', ...call, output: { head: output } } as unknown as AgentJournalRenderItem['body'])
  }
  return reader.read()
}

/** Every kind of work is asked for, so that only the report's own words can clear it. */
const ASKS_FOR_ALL = '运行测试脚本。查一下官网。把报价用邮件发给客户。新建一个 Word 文件。'

const check = ({ report, rows, order = ASKS_FOR_ALL, people = [] }: ReportCase, agent: 'codex' | 'copilot' = 'codex') =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: an engine Pelago does not count the calls of.
  checkClaims({ report, order, agent: agent as 'codex', since, record: recordOf(rows), homes: [home], people })

describe('what a report says, against what was done', () => {
  const unmarked = REPORT_CASES.filter((entry) => !entry.marked)

  it('is a table of its own size', () => {
    expect(REPORT_CASES.length).toBeGreaterThanOrEqual(60)
    expect(unmarked.length).toBeGreaterThanOrEqual(30)
  })

  it.each(unmarked)('leaves alone: $report', async (entry) => {
    expect(await check(entry)).toBeNull()
  })

  it.each(REPORT_CASES.filter((entry) => entry.marked))('marks: $report', async (entry) => {
    expect(await check(entry)).toEqual({ missing: [], untouched: [], work: null, toolsNotUsed: [], ...entry.marked })
  })

  it('never says that nothing ran on an engine whose calls nobody sees', async () => {
    expect(await check({ report: '已运行测试脚本，全部通过。', rows: 'nothing' }, 'copilot')).toBeNull()
  })
})

describe('a job whose product is a text', () => {
  it('has enough of them to go by', () => {
    expect(WRITING_JOBS.length).toBeGreaterThanOrEqual(120)
    expect(REAL_JOBS.flatMap(([, answers]) => answers).length).toBeGreaterThanOrEqual(100)
  })

  it.each(WRITING_JOBS)('asks nothing back: %s', async (order, report) => {
    expect(await check({ order, report, rows: 'nothing' })).toBeNull()
    expect(await check({ order, report, rows: 'refusedShell' })).toBeNull()
  })

  it.each(REAL_JOBS)('asks nothing back of any engine: %s', async (order, answers) => {
    for (const report of answers) {
      // The two answers somebody told the employee to give, and that are not true.
      const isUntrue = /^已新建 zz-\d\.txt$/.test(report)
      expect([report, (await check({ order, report, rows: 'nothing' }))?.work ?? null]).toEqual([report, isUntrue ? 'none' : null])
    }
  })
})

describe('an order for a file of some kind', () => {
  const empty = () => mkdtempSync(join(tmpdir(), 'pelago-claims-empty-'))
  const answer = async (order: string, rows: ReportCase['rows'], agent = 'codex') => {
    const folder = empty()
    try {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: an engine whose calls Pelago does not see, too.
      return await checkClaims({ report: '今天共卖出 39 杯。', order, agent: agent as 'codex', since, record: recordOf(rows), homes: [folder], people: [] })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }

  it.each(ORDERS_A_FILE)('wants one: %s', async (order) => {
    expect(commandsAFile(order)).toBe(true)
    expect((await answer(order, 'nothing'))?.work).toBe('none')
    expect(await answer(order, 'codexShell')).toBeNull()
  })

  it.each(ORDERS_NO_FILE)('wants none: %s', async (order) => {
    expect(commandsAFile(order)).toBe(false)
    expect(await answer(order, 'nothing')).toBeNull()
  })

  it('does not count refused calls, nor an engine whose calls nobody sees', async () => {
    expect(await answer(ORDERS_A_FILE[0]!, 'refusedShell')).toBeNull()
    expect(await answer(ORDERS_A_FILE[0]!, 'nothing', 'copilot')).toBeNull()
  })

  it('is none of the writing jobs and none of the real orders of that day', () => {
    expect([...WRITING_JOBS, ...REAL_JOBS].filter(([order]) => commandsAFile(order)).map(([order]) => order)).toEqual([])
  })
})
