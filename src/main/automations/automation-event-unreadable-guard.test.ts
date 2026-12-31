import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import type { Automation } from '../../shared/automations/automation-definition'
import { automationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import { replayPendingDeferredEvents } from './automation-deferred-events'
import { runForEvent, type AutomationTriggerRunContext } from './automation-trigger-runs'

const FIXED_NOW = Date.UTC(2026, 11, 1, 10, 0, 0)

const EVENT: AutomationRunEvent = {
  triggerId: 'pr-comment',
  key: 'gh-comment-99',
  source: 'github',
  event: 'comment',
  subject: 'acme/app#99',
  occurredAt: FIXED_NOW
}

const AUTOMATION = {
  id: 'auto-event-cost',
  name: 'PR Reviewer',
  enabled: true,
  timezone: 'UTC',
  createdAt: 0,
  maxDailyCostUsd: 2,
  on: [{ id: 'pr-comment', source: 'github', event: 'comment' }]
} as unknown as Automation

describe('event automations fail closed when guard or cost ledger state is unreadable', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(['costLedgerUnavailable', 'guardStateUnavailable'] as const)(
    'holds the event when %s occurs and replays it once state becomes readable',
    async (errorCode) => {
      const heldRows: {
        id: number
        automationId: string
        eventKey: string
        eventJson: string
        reason: string
        enqueuedAt: number
        replayedAt: number | null
      }[] = []
      const runs: Record<string, unknown>[] = []
      let runSeq = 0
      const dispatch = vi.fn(async (_auto: Automation, run: Record<string, unknown>) => run)
      let unreadable = true

      const makeCtx = (): AutomationTriggerRunContext =>
        ({
          store: {
            listAutomations: () => [AUTOMATION],
            listAutomationRuns: () => runs
          },
          runs: {
            foldEvent: async () => null,
            repeatSkip: async () => null,
            createRun: async (_auto: Automation, scheduledFor: number, trigger: string, event?: AutomationRunEvent) => {
              runSeq += 1
              const row = {
                id: `run-${runSeq}`,
                automationId: AUTOMATION.id,
                scheduledFor,
                status: 'pending',
                trigger,
                event
              }
              runs.push(row)
              return row
            },
            updateRun: async (patch: Record<string, unknown>) => {
              const target = runs.find((r) => r.id === patch.runId)!
              Object.assign(target, patch)
              return target
            }
          },
          inLane: (_id: string, op: () => Promise<unknown>) => op(),
          resolveTarget: () => ({ kind: 'bot', workspaceId: 'ws-1' }),
          describeRefusal: async () => null,
          checkScheduledGuards: async () => (unreadable ? automationRunFailure(errorCode) : null),
          enqueueDeferredEvent: async (auto: Automation, event: AutomationRunEvent, reason: string) => {
            heldRows.push({
              id: heldRows.length + 1,
              automationId: auto.id,
              eventKey: event.key,
              eventJson: JSON.stringify(event),
              reason,
              enqueuedAt: FIXED_NOW,
              replayedAt: null
            })
            return true
          },
          dispatch,
          launch: dispatch
        }) as unknown as AutomationTriggerRunContext

      const held = await runForEvent(makeCtx(), AUTOMATION.id, EVENT)
      expect(held?.status).toBe('skipped_unavailable')
      expect(held?.errorCode).toBe(errorCode)
      expect(dispatch).not.toHaveBeenCalled()
      expect(heldRows).toHaveLength(1)

      unreadable = false
      const replayed = await replayPendingDeferredEvents({
        store: { listAutomations: () => [AUTOMATION] },
        pelagoOrg: {
          automationGuards: {
            listPendingDeferredEvents: async () => heldRows.filter((r) => r.replayedAt === null),
            markDeferredEventReplayed: async (id: number) => {
              const row = heldRows.find((r) => r.id === id)
              if (!row || row.replayedAt !== null) {
                return false
              }
              row.replayedAt = FIXED_NOW + 1_000
              return true
            }
          }
        } as never,
        checkEventGuards: async () => null,
        runForEvent: (id, event, gate) => runForEvent(makeCtx(), id, event, gate)
      })

      expect(replayed).toBe(1)
      expect(dispatch).toHaveBeenCalledTimes(1)
    }
  )

  it.each(['costLedgerUnavailable', 'guardStateUnavailable'] as const)(
    'never runs fail-open when %s occurs and the deferred queue also cannot persist; records skipped_unavailable with reason',
    async (errorCode) => {
      const created = { id: 'run-fail-closed', status: 'pending', trigger: 'event' }
      const dispatch = vi.fn(async () => created)
      const ctx = {
        store: { listAutomations: () => [AUTOMATION], listAutomationRuns: () => [] },
        runs: {
          foldEvent: async () => null,
          repeatSkip: async () => null,
          createRun: async () => created,
          updateRun: async (patch: Record<string, unknown>) => ({ ...created, ...patch })
        },
        inLane: (_id: string, op: () => Promise<unknown>) => op(),
        resolveTarget: () => ({ kind: 'bot', workspaceId: 'ws-1' }),
        describeRefusal: async () => null,
        checkScheduledGuards: async () => automationRunFailure(errorCode),
        enqueueDeferredEvent: async () => false,
        dispatch,
        launch: dispatch
      } as unknown as AutomationTriggerRunContext

      const run = await runForEvent(ctx, AUTOMATION.id, EVENT)

      expect(dispatch).not.toHaveBeenCalled()
      expect(run?.status).toBe('skipped_unavailable')
      expect(run?.errorCode).toBe(errorCode)
      expect(run?.error).toBeTruthy()
    }
  )
})
