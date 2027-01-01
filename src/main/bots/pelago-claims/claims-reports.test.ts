// The decision, read as a table: every report with what the record shows, against real files.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { checkClaims } from './claims-check'
import { WorkRecordReader } from './claims-record'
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

const check = ({ report, rows, order = '', people = [] }: ReportCase, agent: 'codex' | 'copilot' = 'codex') =>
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
