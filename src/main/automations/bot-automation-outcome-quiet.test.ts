import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { Bot } from '../../shared/bot-types'
import {
  settleBotAutomationOutcome,
  type BotAutomationOutcomeHooks
} from './bot-automation-outcome-flow'
import { clearAutomationRunResultRegistryForTests } from './run-history/automation-run-result-registry'

const BOT = {
  id: 'bot-quiet-1',
  name: 'Watcher',
  agent: 'pelago-direct',
  folderWorkspaceId: 'fw-1'
} as unknown as Bot

const AUTOMATION = {
  id: 'auto-quiet-1',
  name: 'Quiet Monitor',
  timezone: 'UTC'
} as unknown as Automation

const RUN = {
  id: 'run-quiet-1',
  automationId: 'auto-quiet-1',
  createdAt: 1_000
} as unknown as AutomationRun

describe('settleBotAutomationOutcome skips redundant follow-up turns for quiet and invisible replies', () => {
  afterEach(() => {
    clearAutomationRunResultRegistryForTests()
  })

  it.each(['NO_REPLY', '`NO_REPLY`', '**NO_REPLY**', '\u200B\uFEFF'])(
    'does not send an outcome-followup turn when the employee replied %j',
    async (reply) => {
      const sendToSession = vi.fn()
      const watchFresh = vi.fn()
      const deliver = vi.fn(async () => ({ status: 'completed' as const }))
      const hooks: BotAutomationOutcomeHooks = { enabled: true }

      await settleBotAutomationOutcome({
        hooks,
        automation: AUTOMATION,
        run: RUN,
        bot: BOT,
        sessionId: 'chat-quiet-1',
        startedAt: 1_000,
        ended: { outcome: 'success', message: reply },
        sessions: { sendToSession },
        watchFresh,
        gateOpen: () => true,
        deliver
      })

      expect(sendToSession).not.toHaveBeenCalled()
      expect(watchFresh).not.toHaveBeenCalled()
      expect(deliver).toHaveBeenCalledTimes(1)
    }
  )
})
