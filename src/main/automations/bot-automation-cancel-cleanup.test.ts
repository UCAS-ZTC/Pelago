import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { Bot } from '../../shared/bot-types'
import { createBotAutomationDispatcher, type BotAutomationSessions, type BotRunResults } from './bot-automation-launch'
import { createAutomationLaunchGate } from './launch/automation-launch-gate'
import { cancelAutomationRun } from './run-history/automation-run-cancel'
import {
  clearAutomationRunResultRegistryForTests,
  isActiveAutomationRunLive
} from './run-history/automation-run-result-registry'

const NOW = Date.parse('2026-12-01T10:00:00Z')

const BOT: Bot = {
  id: 'bot-1',
  name: 'Ops',
  hostId: 'local',
  folder: 'ops',
  folderWorkspaceId: 'fw-ops',
  agent: 'pelago-direct',
  avatar: null,
  paused: false,
  permissionMode: 'ask',
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  chatSessionId: 'home-chat-1',
  linear: null,
  github: null,
  createdAt: NOW,
  updatedAt: NOW
}

const AUTOMATION: Automation = {
  id: 'auto-1',
  name: 'Deploy Check',
  prompt: 'Check deployment',
  precheck: null,
  agentId: 'pelago-direct',
  runContext: null,
  projectId: 'proj-ops',
  executionTargetType: 'local',
  executionTargetId: 'local',
  schedulerOwner: 'local_host_service',
  workspaceMode: 'existing',
  workspaceId: 'folder:fw-ops',
  baseBranch: null,
  reuseSession: false,
  timezone: 'UTC',
  rrule: 'FREQ=DAILY;BYHOUR=10;BYMINUTE=0',
  dtstart: NOW,
  enabled: true,
  nextRunAt: NOW,
  missedRunPolicy: 'run_once_within_grace',
  missedRunGraceMinutes: 60,
  bot: { botId: BOT.id, runsIn: 'new', resultsTo: 'chat' },
  createdAt: NOW,
  updatedAt: NOW
}

const RUN: AutomationRun = {
  id: 'run-cancel-wait-1',
  automationId: AUTOMATION.id,
  title: 'Deploy Check #1',
  scheduledFor: NOW,
  status: 'dispatched',
  trigger: 'scheduled',
  workspaceId: 'folder:fw-ops',
  sessionKind: 'chat',
  chatSessionId: 'run-chat-1',
  terminalSessionId: null,
  terminalPaneKey: null,
  terminalPtyId: null,
  outputSnapshot: null,
  precheckResult: null,
  usage: null,
  error: null,
  startedAt: NOW,
  dispatchedAt: NOW,
  createdAt: NOW
}

describe('cancelling a bot automation run while waiting on tool approval cleans up watch and session', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    clearAutomationRunResultRegistryForTests()
  })

  it('unblocks endOfRunTurns, unregisters the active run, and releases its session on cancelAutomationRun', async () => {
    const release = vi.fn(async () => {})
    const deliver = vi.fn(async () => ({ status: 'completed' as const }))
    let waitingForApproval = false
    const sessions: BotAutomationSessions = {
      startConversation: async (_bot, input) => {
        const send = {
          sessionId: 'run-chat-1',
          clientMessageId: input.run?.messageId ?? 'm-1',
          fingerprint: 'fp-1'
        }
        input.run?.admitted?.(send)
        return send
      },
      sendToBotChat: async () => {
        throw new Error('unused')
      },
      sendToSession: async () => {
        throw new Error('unused')
      },
      release,
      sendToChat: async () => {
        throw new Error('unused')
      }
    }
    const results: BotRunResults = {
      watch: async () => ({
        next: async () => ({ outcome: 'success', message: 'Waiting for your approval.' }),
        dispose: () => {}
      }),
      deliver,
      couldNotStart: () => {}
    }

    const dispatcher = createBotAutomationDispatcher(sessions, results, undefined, {
      enabled: true,
      nextResultMessage: () => {
        waitingForApproval = true
        return new Promise(() => {})
      }
    })

    const gate = createAutomationLaunchGate(() => true)
    const launch = await dispatcher({
      automation: AUTOMATION,
      run: RUN,
      target: {
        kind: 'bot',
        bot: BOT,
        workspaceId: 'folder:fw-ops',
        runsIn: 'new',
        repo: null
      } as never,
      gate
    })

    const completionPromise = launch.completion!
    await vi.waitFor(() => expect(waitingForApproval).toBe(true))
    expect(isActiveAutomationRunLive(RUN.id)).toBe(true)

    await cancelAutomationRun(
      {
        markDispatchResult: async (patch) => ({ ...RUN, ...patch }) as AutomationRun
      },
      AUTOMATION.id,
      RUN.id
    )

    const settled = await completionPromise
    expect(settled.status).toBe('dispatch_failed')
    expect(isActiveAutomationRunLive(RUN.id)).toBe(false)
    expect(release).toHaveBeenCalledWith('run-chat-1')
    expect(deliver).not.toHaveBeenCalled()
  })
})
