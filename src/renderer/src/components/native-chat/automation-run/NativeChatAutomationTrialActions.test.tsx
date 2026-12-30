// @vitest-environment happy-dom
// The trial's buttons in a chat stay only while its task still waits for an answer to this very trial.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeAutomationResultNote } from '../../../../../shared/bots/bot-automation-result-note'
import { NativeChatAutomationTrialActions } from './NativeChatAutomationTrialActions'

const task: { now: Record<string, unknown> | null } = { now: null }
vi.mock('../media/visuals/native-chat-visual-owner', () => ({
  useNativeChatVisualOwner: () => null
}))
vi.mock('@/components/bots/bot-workspace', () => ({ useBotForWorkspace: () => null }))
vi.mock('@/components/bots/bot-automation-open', () => ({ openBotAutomation: vi.fn() }))
vi.mock('@/components/bots/use-bot-activity', () => ({
  useBotActivityRead: () => ({
    automations: task.now ? [{ automation: task.now, trial: task.now.trial }] : []
  })
}))

const show = (now: Record<string, unknown> | null, trialKind: 'new' | 'edit' = 'new') => {
  task.now = now && { id: 'a1', ...now }
  return render(
    <NativeChatAutomationTrialActions
      note={{
        ...makeAutomationResultNote({
          automationId: 'a1',
          automationName: 'Daily sales',
          botName: 'Nora',
          runId: 'r1',
          trigger: 'schedule',
          outcome: 'finished',
          result: 'ok',
          at: 1
        }),
        trial: true,
        trialKind
      }}
    />
  ).container
}
const waiting = (lastTrialRunId: string, status = 'ready') => ({
  enabled: false,
  trial: { kind: 'new', status, lastTrialRunId, createdAt: 1, updatedAt: 1 }
})

afterEach(cleanup)

it('offers to start while the task waits for this trial', () => {
  show(waiting('r1'))
  expect(screen.getByTestId('automation-trial-ready-banner')).toBeTruthy()
})

it('says so once the owner agreed in the chat', () => {
  show({ enabled: true })
  expect(screen.getByTestId('automation-trial-accepted-banner')).toBeTruthy()
})

it.each([
  ['a newer trial ran', waiting('r2'), 'new' as const],
  ['the task is gone', null, 'new' as const],
  ['it was kept paused', { enabled: false }, 'new' as const],
  ['the edit was settled', { enabled: true }, 'edit' as const]
])('leaves nothing to press when %s', (_why, now, kind) => {
  expect(show(now, kind).textContent).toBe('')
})

it('says in the owner\'s words why a trial did not work out', () => {
  show({
    enabled: false,
    trial: {
      ...waiting('r1', 'failed').trial,
      failureKind: 'interrupted',
      failureReason: 'The app stopped before this trial finished.'
    }
  })
  expect(screen.getByTestId('automation-trial-failed-reason').textContent).toBe(
    'The app closed before the trial could finish.'
  )
})
