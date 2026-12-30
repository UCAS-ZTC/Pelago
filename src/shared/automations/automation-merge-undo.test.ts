import { expect, it } from 'vitest'
import { AUTOMATION_MERGE_UNDO_WINDOW_MS, type Automation } from './automation-definition'
import { automationMergeUndoDaysLeft } from './automation-merge-undo'

const merged = 1_000_000
const DAY = 24 * 60 * 60 * 1000
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the end of the window is read
const task = {
  mergeHistory: { expiresAt: merged + AUTOMATION_MERGE_UNDO_WINDOW_MS }
} as unknown as Automation

it.each([
  ['read by a page whose clock is a minute behind', merged - 60_000, 30],
  ['right after the merge', merged, 30],
  ['ten days later', merged + 10 * DAY, 20],
  ['on the last day', merged + 30 * DAY - 1, 1],
  ['after the window', merged + 30 * DAY + 1, 0]
])('counts the days left to undo a merge, %s', (_when, now, days) => {
  expect(automationMergeUndoDaysLeft(task, now)).toBe(days)
})
