import { describe, expect, it } from 'vitest'
import { getToneForAutomationRunStatus } from '../../automation-last-run'
import { automationRunDot } from '../../bots/bot-activity-model'
import { buildBotAutomationRows } from '../../bots/bot-automation-rows'
import type { AutomationRun } from './automation-run'
import { wasRunStopped } from './automation-run-stopped'
import { summarizeAutomationRunUsage } from './automation-usage-summary'

const run = (errorCode?: string): AutomationRun =>
  ({
    id: 'r1',
    automationId: 'a1',
    status: 'dispatch_failed',
    createdAt: 5,
    scheduledFor: 5,
    ...(errorCode ? { errorCode } : {})
  }) as unknown as AutomationRun
const task = { id: 'a1', name: 'Daily', enabled: true, nextRunAt: 9 } as never

describe('a scheduled run its owner stopped', () => {
  it('is no failure in any list', () => {
    for (const code of ['stopped', 'runCancelled']) {
      expect(wasRunStopped(run(code))).toBe(true)
      expect(summarizeAutomationRunUsage([run(code)]).lastRunStopped).toBe(true)
      expect(automationRunDot(run(code))).toBe('idle')
      expect(buildBotAutomationRows([task], [run(code)])[0]!.failing).toBe(false)
    }
    expect(getToneForAutomationRunStatus('dispatch_failed', true)).toBe('skipped')
  })

  it('leaves a run that really failed a failure', () => {
    for (const failed of [run(), run('runTooLong')]) {
      expect(wasRunStopped(failed)).toBe(false)
      expect(summarizeAutomationRunUsage([failed])).not.toHaveProperty('lastRunStopped')
      expect(automationRunDot(failed)).toBe('failed')
      expect(buildBotAutomationRows([task], [failed])[0]!.failing).toBe(true)
    }
    expect(wasRunStopped({ status: 'completed', errorCode: 'stopped' })).toBe(false)
  })
})
