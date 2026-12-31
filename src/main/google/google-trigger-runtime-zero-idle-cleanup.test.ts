// Regression test for D109:
// When all Google-triggered automations are removed or disabled (so automation-idle-schedule
// stops ticking under zero-idle), bindGoogleTriggersToAutomations must still clear saved
// google-trigger-state.json cursors so re-enabling later does not replay stale mail/events.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../shared/app-lifecycle/app-environment'
import type { Automation } from '../../shared/automations/automation-definition'
import type { Bot } from '../../shared/bot-types'
import { readGoogleTriggerState, writeGoogleTriggerState } from './google-trigger-state'
import { bindGoogleTriggersToAutomations } from './google-trigger-runtime'

let userData: string
let previousEnv: AppEnvironment | null = null

beforeEach(() => {
  previousEnv = hasAppEnvironment() ? getAppEnvironment() : null
  userData = mkdtempSync(join(tmpdir(), 'pelago-d109-'))
  const tempHome = join(userData, 'home')
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? tempHome : name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
})

afterEach(() => {
  if (previousEnv) {
    setAppEnvironment(previousEnv)
    previousEnv = null
  }
  rmSync(userData, { recursive: true, force: true })
})

describe('Google trigger idle state cleanup without periodic ticks (D109)', () => {
  it('clears stale google-trigger-state.json on bind and when the last Google automation is removed without needing onTick', async () => {
    writeGoogleTriggerState({
      accounts: {
        'alice@example.com': {
          historyId: '12345',
          calendars: { primary: { syncToken: 'tok-1' } }
        }
      },
      listeners: {
        'bot-g1 alice@example.com': 1_700_000_000_000
      }
    })

    let automations: Automation[] = []
    let bots: Bot[] = []
    const stateListeners = new Set<() => void>()
    const store = {
      listAutomations: () => automations,
      getBots: () => bots,
      onStateWritten: (listener: () => void) => {
        stateListeners.add(listener)
        return () => stateListeners.delete(listener)
      }
    }
    const service = {
      onTick: null as (() => void) | null,
      stop: vi.fn()
    }
    const runtime = {
      runAutomationForEvent: vi.fn(async () => null)
    }

    bindGoogleTriggersToAutomations(service, store as never, runtime)

    // Even with zero onTick calls (zero-idle timer stopped), stale cursors are cleared promptly.
    await vi.waitFor(() => {
      expect(readGoogleTriggerState()).toEqual({ accounts: {}, listeners: {} })
    })

    // Simulate a Google rule being enabled, saving cursors, then being removed while timer stops.
    bots = [{ id: 'bot-g1', google: true } as unknown as Bot]
    automations = [
      {
        id: 'auto-g2',
        enabled: true,
        bot: { botId: 'bot-g1', runsIn: 'new', resultsTo: 'chat' },
        on: [{ id: 'g-1', source: 'gmail', event: 'new_email' }]
      } as unknown as Automation
    ]
    for (const listener of stateListeners) {
      listener()
    }
    writeGoogleTriggerState({
      accounts: {
        'alice@example.com': {
          historyId: '99999'
        }
      },
      listeners: {
        'bot-g1 alice@example.com': 1_700_000_100_000
      }
    })

    // Remove the last Google automation -> automation timer stops, only onStateWritten fires.
    automations = []
    for (const listener of stateListeners) {
      listener()
    }

    await vi.waitFor(() => {
      expect(readGoogleTriggerState()).toEqual({ accounts: {}, listeners: {} })
    })

    service.stop()
    expect(stateListeners.size).toBe(0)
  })
})
