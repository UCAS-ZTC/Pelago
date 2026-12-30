// The card of a run that a limit or somebody ended says which: its history knows before the chat is told to stop.
import { expect, it } from 'vitest'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { makeAutomationResultNote } from '../../shared/bots/bot-automation-result-note'
import { withEndReason } from './bot-run-result-note'

const note = makeAutomationResultNote({
  automationId: 'a1',
  automationName: 'Daily sales',
  botName: 'Nora',
  runId: 'r1',
  trigger: 'schedule',
  outcome: 'couldNotFinish',
  result: 'It was stopped before it finished.',
  stopped: true,
  at: 1
})
const history = (run: Partial<AutomationRun>) => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read
  listAutomationRuns: () => [{ id: 'r1', status: 'dispatch_failed', ...run } as AutomationRun]
})

it('names the limit that ended it', () => {
  const run = {
    error: 'Stopped because this run reached its 5-minute duration limit.',
    errorCode: 'runDurationCapExceeded' as const,
    errorParams: { minutes: '5' }
  }
  expect(withEndReason(history(run), note)).toMatchObject({
    result: run.error,
    endedBy: { code: run.errorCode, params: run.errorParams }
  })
})

it('keeps saying that it was stopped, with the reason somebody gave', () => {
  const run = { error: 'The shop is closed', errorCode: 'stopped' as const }
  expect(withEndReason(history(run), note).result).toBe(
    'It was stopped before it finished. (The shop is closed)'
  )
})

it('leaves a result of the employee alone', () => {
  const { stopped: _stopped, ...finished } = note
  expect(withEndReason(history({ error: 'x', errorCode: 'stopped' }), finished)).toBe(finished)
})
