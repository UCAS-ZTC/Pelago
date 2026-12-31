import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notifyImmediateModelUsage } from '../bots/pelago-model-routing/pelago-model-usage-hooks'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { bot, storeWith } from './automation-launch.test-fixture'
import { AutomationService } from './automation-service'
import type { AutomationBotLauncher } from './launch/automation-launch'
import { getActiveAutomationRunWatchdog } from './run-history/automation-run-watchdog'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

const neverDone: AutomationBotLauncher = async () => ({
  workspaceId: 'folder:f1',
  sessionKind: 'chat',
  chatSessionId: 'run-chat-stop',
  terminalSessionId: null,
  completion: new Promise(() => {})
})

describe('stopping AutomationService cleans up active run watchdogs', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-stop-watchdog-'))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await closeTestStores()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('disposes duration timers and model usage listeners when AutomationService.stop() is called', async () => {
    const { store, automation } = await storeWith({
      agentId: 'pelago-direct',
      bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' },
      maxRunDurationMinutes: 1,
      maxRunCostUsd: 0.5
    })
    const cancelSession = vi.fn(async () => {})
    const markDispatchResult = vi.fn(async (result: Parameters<AutomationService['markDispatchResult']>[0]) =>
      service.markDispatchResult(result)
    )
    const readSessionsSpendUsd = vi.fn(async () => 1.25)

    const service = new AutomationService(store, {
      botDispatcher: neverDone,
      watchdog: {
        cancelSession,
        markDispatchResult,
        readSessionsSpendUsd
      }
    })

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
    const run = await service.runNow(automation.id)
    await vi.waitFor(() => expect(store.listAutomationRuns(automation.id)[0]?.status).toBe('dispatched'))
    expect(getActiveAutomationRunWatchdog(run.id)).not.toBeNull()

    service.stop()

    expect(getActiveAutomationRunWatchdog(run.id)).toBeNull()

    notifyImmediateModelUsage({
      sessionId: 'run-chat-stop',
      botId: bot.id,
      costUsd: 1.25,
      createdAt: Date.now()
    })
    await vi.advanceTimersByTimeAsync(90_000)

    expect(readSessionsSpendUsd).not.toHaveBeenCalled()
    expect(cancelSession).not.toHaveBeenCalled()
    expect(markDispatchResult).not.toHaveBeenCalled()
  })
})
