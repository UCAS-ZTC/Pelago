import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { bot, storeWith } from './automation-launch.test-fixture'
import { AutomationService } from './automation-service'
import type { AutomationBotLauncher } from './launch/automation-launch'
import { AutomationOverlapError } from './run-history/automation-run-liveness'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

describe('concurrent manual runNow calls respect overlap protection', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-run-now-race-'))
  })

  afterEach(async () => {
    await closeTestStores()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('serializes parallel runNow invocations inside the automation lane so only one run starts', async () => {
    const { store, automation } = await storeWith({
      bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' }
    })
    const originalFlush = store.flushPendingOrThrowAsync.bind(store)
    let releaseFlush!: () => void
    let flushCount = 0
    const flushGate = new Promise<void>((resolve) => {
      releaseFlush = resolve
    })
    vi.spyOn(store, 'flushPendingOrThrowAsync').mockImplementation(async (options) => {
      flushCount += 1
      if (flushCount === 1) {
        await flushGate
      }
      return await originalFlush(options)
    })

    const botDispatcher: AutomationBotLauncher = async () => ({
      workspaceId: 'folder:f1',
      sessionKind: 'chat',
      chatSessionId: 'chat-concurrent-1',
      terminalSessionId: null,
      completion: new Promise(() => {})
    })

    const service = new AutomationService(store, { botDispatcher })
    try {
      const first = service.runNow(automation.id)
      const second = service.runNow(automation.id)
      await vi.waitFor(() => expect(flushCount).toBe(1))
      releaseFlush()
      const results = await Promise.allSettled([first, second])

      const fulfilled = results.filter((r) => r.status === 'fulfilled')
      const rejected = results.filter((r) => r.status === 'rejected')

      expect(fulfilled).toHaveLength(1)
      expect(rejected).toHaveLength(1)
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(AutomationOverlapError)
      expect(store.listAutomationRuns(automation.id)).toHaveLength(1)
    } finally {
      service.stop()
    }
  })

  it('rejects overlapping runNow immediately without blocking behind an in-flight slow launch', async () => {
    const { store, automation } = await storeWith({
      bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' }
    })
    const botDispatcher: AutomationBotLauncher = () => new Promise(() => {})
    const service = new AutomationService(store, { botDispatcher })
    try {
      const first = await service.runNow(automation.id)
      await expect(service.runNow(automation.id)).rejects.toBeInstanceOf(AutomationOverlapError)
      const queued = await service.runNow(automation.id, { allowOverlap: true })
      expect(queued.id).not.toBe(first.id)
      expect(queued.status).toBe('pending')
    } finally {
      service.stop()
    }
  })
})
