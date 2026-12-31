// Events that wait for a paused task: dropped with a task switched off, never lost because nothing could be read.
import { describe, expect, it, vi } from 'vitest'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import type { Automation } from '../../shared/automations/automation-definition'
import { replayPendingDeferredEvents } from './automation-deferred-events'
import { runForEvent, type AutomationTriggerRunContext } from './automation-trigger-runs'

const EVENT: AutomationRunEvent = {
  triggerId: 'mail',
  key: 'mail-1',
  source: 'github',
  event: 'comment',
  subject: 'acme/repo#1',
  occurredAt: Date.now()
}
const task = (enabled: boolean): Automation =>
  ({
    id: 'task',
    name: 'Answer mail',
    enabled,
    timezone: 'UTC',
    createdAt: 0,
    on: [{ id: 'mail', source: 'github', event: 'comment' }]
  }) as unknown as Automation

describe('events held back', () => {
  it('are dropped with a task the owner switched off, not run when it is switched on again', async () => {
    const markDeferredEventReplayed = vi.fn(async () => true)
    const run = vi.fn(async () => null)
    const replayed = await replayPendingDeferredEvents({
      store: { listAutomations: () => [task(false)] },
      pelagoOrg: {
        automationGuards: {
          listPendingDeferredEvents: async () => [
            { id: 7, automationId: 'task', eventKey: 'mail-1', eventJson: JSON.stringify(EVENT), reason: 'x', enqueuedAt: 0, replayedAt: null }
          ],
          markDeferredEventReplayed
        }
      } as never,
      checkEventGuards: async () => null,
      runForEvent: run
    })
    expect(replayed).toBe(0)
    expect(run).not.toHaveBeenCalled()
    expect(markDeferredEventReplayed).toHaveBeenCalledWith(7)
  })

  it.each([
    ['guardStateUnavailable', false, 'waits'],
    ['costLedgerUnavailable', false, 'waits'],
    ['guardStateUnavailable', true, 'waits'],
    ['needsOwnerPausedToday', false, 'waits']
  ] as const)('%s, kept for later: %s, so it %s', async (code, kept, outcome) => {
    const created = { id: 'run', status: 'pending', trigger: 'event' }
    const launch = vi.fn(async () => created)
    const ctx = {
      store: { listAutomations: () => [task(true)], listAutomationRuns: () => [] },
      runs: {
        foldEvent: async () => null,
        repeatSkip: async () => null,
        createRun: async () => created,
        updateRun: async (patch: object) => ({ ...created, ...patch })
      },
      inLane: (_id: string, operation: () => Promise<unknown>) => operation(),
      resolveTarget: () => ({}),
      describeRefusal: async () => null,
      checkScheduledGuards: async () => ({ error: 'held', errorCode: code }),
      enqueueDeferredEvent: async () => kept,
      launch,
      dispatch: launch
    } as unknown as AutomationTriggerRunContext
    const run = await runForEvent(ctx, 'task', EVENT)
    expect(run?.status).toBe(outcome === 'waits' ? 'skipped_unavailable' : 'pending')
    expect(launch).toHaveBeenCalledTimes(outcome === 'waits' ? 0 : 1)
  })
})
