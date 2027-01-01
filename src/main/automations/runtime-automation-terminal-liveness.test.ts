import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { storeWith } from './automation-launch.test-fixture'
import { createRuntimeAutomationService } from './runtime-automation-service'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

const PANE_1 = 'tab-1:11111111-1111-4111-8111-111111111111'
const PANE_2 = 'tab-2:22222222-2222-4222-8222-222222222222'

let launchCounter = 0
vi.mock('./launch/automation-terminal-launch', () => ({
  launchAutomationTerminalAgent: vi.fn(async () => {
    launchCounter += 1
    return {
      workspaceId: 'r1::wt1',
      sessionKind: 'terminal' as const,
      terminalSessionId: `term-sess-${launchCounter}`,
      terminalPaneKey: launchCounter === 1 ? PANE_1 : PANE_2,
      terminalPtyId: `pty-${launchCounter}`,
      terminalHandle: `handle-term-${launchCounter}`
    }
  })
}))

vi.mock('./launch/automation-run-setup-skip', () => ({
  automationRunSetupSkip: vi.fn(async () => ({}))
}))

vi.mock('./bot-automation-service-wiring', () => ({
  bindBotAutomations: vi.fn(),
  botAutomationServiceOptions: () => ({})
}))

vi.mock('../bots/ztc-events/ztc-event-producers', () => ({
  attachZtcAutomationRunHook: vi.fn()
}))

vi.mock('./terminal-retention/runtime-run-terminal-retention', () => ({
  createRuntimeRunTerminalRetention: () => null
}))

describe('terminal automation overlap lock self-heals after the run terminal closes', () => {
  beforeEach(() => {
    launchCounter = 0
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-term-liveness-'))
  })

  afterEach(async () => {
    await closeTestStores()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('heals a dispatched terminal run whose terminal closed even though launchedHandles remembers its launch handle', async () => {
    const { store, automation } = await storeWith({
      workspaceMode: 'existing',
      workspaceId: 'r1::wt1'
    })

    const liveHandles = new Map<string, string>([[PANE_1, 'handle-term-1']])

    const runtime = {
      canOpenRunTerminals: () => true,
      getTerminalHandleForPaneKey: (paneKey: string) => liveHandles.get(paneKey) ?? null,
      waitForTerminal: () => new Promise(() => {}),
      readTerminal: async () => ({ tail: [] }),
      getAgentStatusRowsForPane: () => [],
      getAcceptedAgentReply: () => null,
      subscribeAgentStatusRowChanges: () => () => {},
      openedAgentSessionRecordStore: () => null,
      notifyAutomationsChanged: () => {},
      setAutomationService: () => {},
      bots: { list: () => [] },
      pelagoOrg: undefined,
      publishNotification: () => {}
    } as unknown as OrcaRuntimeService

    const service = createRuntimeAutomationService({
      store,
      runtime,
      allowRemoteHostScheduling: false
    })

    try {
      const firstRun = await service.runNow(automation.id)
      await vi.waitFor(() => {
        const current = store.listAutomationRuns(automation.id).find((r) => r.id === firstRun.id)
        expect(current?.status).toBe('dispatched')
        expect(current?.terminalPaneKey).toBe(PANE_1)
      })

      // The terminal is closed without reporting completion; only launchedHandles still holds the stale handle.
      liveHandles.delete(PANE_1)
      liveHandles.set(PANE_2, 'handle-term-2')

      const secondRun = await service.runNow(automation.id)
      expect(secondRun.id).not.toBe(firstRun.id)

      const healedFirst = store.listAutomationRuns(automation.id).find((r) => r.id === firstRun.id)
      expect(healedFirst?.status).toBe('dispatch_failed')
      expect(healedFirst?.error).toContain('terminal closed')
    } finally {
      service.stop()
    }
  })
})
