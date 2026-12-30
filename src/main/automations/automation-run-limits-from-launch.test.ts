// The cost and time limits of a task must start where a run really starts: through the service and its launch,
// for a run on time, a trial, and a run picked up again after a restart. Until 0.2.22 they only started when a
// run was settled, so no limit ever stopped a run in the app.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

type Store = Awaited<ReturnType<typeof storeWith>>['store']

const neverDone: AutomationBotLauncher = async () => ({
  workspaceId: 'folder:f1',
  sessionKind: 'chat',
  chatSessionId: 'run-chat',
  terminalSessionId: null,
  completion: new Promise(() => {})
})

function serviceFor(store: Store) {
  const cancelled: string[] = []
  const service = new AutomationService(store, {
    botDispatcher: neverDone,
    watchdog: {
      cancelSession: async (sessionId) => {
        cancelled.push(sessionId)
      },
      markDispatchResult: (result) => service.markDispatchResult(result)
    }
  })
  return { service, cancelled }
}

const timed = () =>
  storeWith({
    bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' },
    maxRunDurationMinutes: 1
  })

describe('limits start with the launch', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-limits-'))
  })
  afterEach(async () => {
    vi.useRealTimers()
    await closeTestStores()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  const started = async (store: Store, id: string) =>
    vi.waitFor(() => expect(store.listAutomationRuns(id)[0]?.status).toBe('dispatched'))

  it.each(['run', 'trial'] as const)('stops a %s that goes on after its time', async (how) => {
    const { store, automation } = await timed()
    const { service, cancelled } = serviceFor(store)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
    const run = await (how === 'run'
      ? service.runNow(automation.id)
      : service.runTrial(automation.id))
    await started(store, automation.id)
    await vi.advanceTimersByTimeAsync(50_000)
    expect(store.listAutomationRuns(automation.id)[0]?.status).toBe('dispatched')
    await vi.advanceTimersByTimeAsync(12_000)
    await vi.waitFor(() =>
      expect(store.listAutomationRuns(automation.id)[0]).toMatchObject({
        id: run.id,
        status: 'dispatch_failed',
        errorCode: 'runDurationCapExceeded'
      })
    )
    expect(cancelled).toEqual(['run-chat'])
    service.stop()
  })

  it('watches a run that was at work when the app closed', async () => {
    const { store, automation } = await timed()
    const before = serviceFor(store)
    const run = await before.service.runNow(automation.id)
    await started(store, automation.id)
    before.service.stop()
    getActiveAutomationRunWatchdog(run.id)?.dispose()
    expect(getActiveAutomationRunWatchdog(run.id)).toBeNull()

    const after = serviceFor(store)
    after.service.start()
    expect(getActiveAutomationRunWatchdog(run.id)).not.toBeNull()
    getActiveAutomationRunWatchdog(run.id)?.dispose()
    after.service.stop()
  })
})
