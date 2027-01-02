import { expect, it } from 'vitest'
import type { BriefingRecentResultRow } from './pelago-briefing-recent-results-helpers'
import { joinRepeatedRuns } from './pelago-briefing-repeated-runs'

const row = (id: string, schedule: string | null, outcome: 'done' | 'failed' | 'review' = 'done'): BriefingRecentResultRow =>
  ({
    id, title: id, outcome,
    unifiedRun: {
      openTarget: schedule ? { kind: 'automation_run', automationId: schedule, runId: id } : { kind: 'delegation', delegationId: id }
    }
  }) as never
const lines = (rows: BriefingRecentResultRow[]) => joinRepeatedRuns(rows).map(({ id, fineRuns }) => (fineRuns ? `${id} x${fineRuns}` : id))

it('joins the runs of one schedule that went well in a row, and nothing else', () => {
  expect(lines([row('a3', 'a'), row('t1', null), row('b2', 'b'), row('a2', 'a'), row('t2', null), row('b1', 'b'), row('a1', 'a')])).toEqual([
    'a3 x3', 't1', 'b2 x2', 't2'
  ])
})

it('keeps a run that went wrong in sight, and does not call the ones before it fine in a row', () => {
  expect(lines([row('a4', 'a'), row('a3', 'a'), row('a2', 'a', 'failed'), row('a1', 'a')])).toEqual(['a4 x2', 'a2', 'a1'])
  expect(lines([row('a2', 'a', 'failed'), row('a1', 'a')])).toEqual(['a2', 'a1'])
})

it('changes no row it was given', () => {
  const rows = [row('a2', 'a'), row('a1', 'a')]
  joinRepeatedRuns(rows)
  expect(rows.map((entry) => entry.fineRuns)).toEqual([undefined, undefined])
})
