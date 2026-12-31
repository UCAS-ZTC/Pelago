// Regression test for D009:
// When a scheduled run pauses for approval and its post-approval continuation turn becomes
// unavailable (removed, edited, unattributed, unread), the run must NOT fall back to the first
// turn's "waiting for approval" text and be marked completed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { Bot } from '../../shared/bot-types'
import { deliverBotRunResult, type BotRunDeliveryDependencies } from '../bots/bot-run-results'
import type { BotRunSend, BotTurnEnd, BotTurnWatch } from '../bots/bot-run-turn-watch'
import {
  createBotAutomationDispatcher,
  type BotAutomationSessions,
  type BotRunResults
} from './bot-automation-launch'
import { createAutomationLaunchGate } from './launch/automation-launch-gate'
import { clearAutomationRunResultRegistryForTests } from './run-history/automation-run-result-registry'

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
  id: 'auto-d009',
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
  id: 'run-d009-1',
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

afterEach(() => {
  clearAutomationRunResultRegistryForTests()
})

describe('scheduled run post-approval continuation unavailability (D009)', () => {
  it('marks the run failed instead of completed when the continuation turn after approval is unavailable', async () => {
    const sentToChat = vi.fn(async () => {})
    const deliveryDeps: BotRunDeliveryDependencies = {
      sendToChat: sentToChat,
      postAsBot: async () => null,
      cloudSignedOut: () => false,
      noteToChat: vi.fn(async () => {}),
      noteToRun: async () => {},
      replyInThread: async () => null,
      turnForOf: async () => ({ kind: 'owner' }),
      notify: vi.fn(),
      leaveRunNote: async () => ({ ok: true })
    } as unknown as BotRunDeliveryDependencies

    const sessions: BotAutomationSessions = {
      startConversation: async (_bot, input) => {
        const send: BotRunSend = {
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
      release: async () => {},
      sendToChat: async () => {
        throw new Error('unused')
      }
    }

    const turnOutcomes: BotTurnEnd[] = [
      { outcome: 'success', message: 'Waiting for owner approval before deploying.' },
      { unavailable: 'removed' }
    ]
    const results: BotRunResults = {
      watch: async (): Promise<BotTurnWatch> => ({
        next: async () => turnOutcomes.shift()!,
        dispose: () => {}
      }),
      deliver: (res) => deliverBotRunResult(deliveryDeps, res),
      couldNotStart: () => {}
    }

    let servedContinuation = false
    const dispatcher = createBotAutomationDispatcher(sessions, results, undefined, {
      enabled: true,
      nextResultMessage: async () => {
        if (servedContinuation) {
          return null
        }
        servedContinuation = true
        return {
          sessionId: 'run-chat-1',
          clientMessageId: 'continuation-msg-1',
          fingerprint: 'fp-cont-1'
        }
      }
    })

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
      gate: createAutomationLaunchGate(() => true)
    })

    const completion = await launch.completion!
    expect(completion.status).toBe('dispatch_failed')
    expect(completion.error).toContain('removed')
    expect(sentToChat).not.toHaveBeenCalled()
  })
})
