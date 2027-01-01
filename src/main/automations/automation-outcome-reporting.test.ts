// Covers scheduled/event run outcome reporting across all 3 engines (Direct, Antigravity, Codex),
// single internal follow-up when omitted, fallback to `not_said`, work-notice masking, and session/employee verification.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import {
  AUTOMATION_OUTCOME_FOLLOWUP_SOURCE,
  pelagoWorkNotice
} from '../../shared/ztc-bots/pelago-work-notice'
import { PELAGO_NATIVE_TOOL_COMMANDS } from '../../shared/ztc-bots/pelago-native-tool-commands'
import { PELAGO_CLI_COMMAND_TIERS } from '../pelago-direct/pelago-cli-command-tiers'
import { PELAGO_DIRECT_COLLAB_TOOLS } from '../pelago-direct/pelago-direct-collab-tool-defs'
import {
  executeDirectAutomationCollabTool,
  selectDirectCollabTools
} from '../pelago-direct/pelago-direct-collab-tool-defs-automation'
import { createBotAutomationDispatcher, type BotAutomationSessions } from './bot-automation-launch'
import {
  clearAutomationRunResultRegistryForTests,
  recordVerifiedAutomationRunResult,
  registerActiveAutomationRun,
  unregisterActiveAutomationRun
} from './run-history/automation-run-result-registry'
import type { Store } from '../persistence/loading-store/store'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { AGENT_HOME, storeWith } from './automation-launch.test-fixture'
import { AutomationService } from './automation-service'
import type { BotTurnEnd } from '../bots/bot-run-turn-watch'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

const ENGINES: readonly Bot['agent'][] = ['pelago-direct', 'antigravity', 'codex']

function makeEmployee(agent: Bot['agent'], id = `bot-${agent}`): Bot {
  return {
    id,
    name: `Employee ${agent}`,
    folderWorkspaceId: `ws-${id}`,
    chatSessionId: `home-${id}`,
    agent,
    paused: false,
    notifications: { couldNotFinish: true },
    createdAt: 1,
    updatedAt: 1
  } as unknown as Bot
}

function makeFakeRuntime(activeAutomations: Pick<Store, 'listAutomations' | 'listAutomationRuns'>) {
  return {
    listAutomations: () => activeAutomations.listAutomations(),
    listAutomationRuns: () => activeAutomations.listAutomationRuns()
  }
}

describe('scheduled run outcome reporting across all 3 engines', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-outcome-'))
    clearAutomationRunResultRegistryForTests()
  })

  afterEach(async () => {
    clearAutomationRunResultRegistryForTests()
    await closeTestStores()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('registers run_result in native tool parity map and host CLI tiers, and exposes it ONLY during active scheduled runs', () => {
    expect(PELAGO_NATIVE_TOOL_COMMANDS.run_result).toBe('bot run-result')
    expect(PELAGO_CLI_COMMAND_TIERS['bot run-result']).toBe('host')

    const directBot = makeEmployee('pelago-direct')
    const normalChatTools = selectDirectCollabTools(PELAGO_DIRECT_COLLAB_TOOLS, {
      bot: directBot,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default',
      isAutomationRunSession: false
    })
    expect(normalChatTools.some((tool) => tool.name === 'run_result')).toBe(false)

    const scheduledRunTools = selectDirectCollabTools(PELAGO_DIRECT_COLLAB_TOOLS, {
      bot: directBot,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default',
      isAutomationRunSession: true
    })
    expect(scheduledRunTools.some((tool) => tool.name === 'run_result')).toBe(true)

    // External-trigger automation runs still expose ONLY `run_result` so the employee can report its outcome.
    const externalTriggerTools = selectDirectCollabTools(PELAGO_DIRECT_COLLAB_TOOLS, {
      bot: directBot,
      isBotHomeSession: true,
      actsForOwner: false,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default',
      isAutomationRunSession: true
    })
    expect(externalTriggerTools.map((tool) => tool.name)).toEqual(['run_result'])

    const externalNormalChatTools = selectDirectCollabTools(PELAGO_DIRECT_COLLAB_TOOLS, {
      bot: directBot,
      isBotHomeSession: true,
      actsForOwner: false,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default',
      isAutomationRunSession: false
    })
    expect(externalNormalChatTools).toHaveLength(0)
  })

  it.each(ENGINES)(
    'records all 3 explicit outcomes + deliverables cleanly for %s and injects engine-matched opening instructions',
    async (agent) => {
      const employee = makeEmployee(agent)
      const cases = [
        { input: 'done' as const, expected: 'achieved' as const, needs: undefined },
        { input: 'nothing' as const, expected: 'nothing_to_do' as const, needs: undefined },
        {
          input: 'needs-owner' as const,
          expected: 'needs_owner' as const,
          needs: 'Please approve invoice #42'
        }
      ]

      for (const tc of cases) {
        const { store, automation } = await storeWith({
          name: `Task ${agent} ${tc.input}`,
          prompt: 'Check daily backlog',
          agentId: agent === 'pelago-direct' ? 'claude' : agent,
          bot: { botId: employee.id, runsIn: 'chat', resultsTo: 'chat' }
        })
        vi.spyOn(store, 'getBots').mockReturnValue([employee])
        vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([
          { ...AGENT_HOME, id: employee.folderWorkspaceId }
        ])
        const sent: { text: string; memorySource?: string }[] = []
        const needsOwnerCalls: { needs: string; summary: string }[] = []
        let activeSessionId = ''
        const runtime = makeFakeRuntime(store)

        const sessions: BotAutomationSessions = {
          startConversation: async (_bot, input) => {
            activeSessionId = `chat-${agent}-${tc.input}`
            sent.push({ text: input.text })
            return { sessionId: activeSessionId, clientMessageId: 'm1', fingerprint: 'fp1' }
          },
          sendToBotChat: async (_bot, _chatId, text) => {
            activeSessionId = `chat-${agent}-${tc.input}`
            sent.push({ text })
            return { sessionId: activeSessionId, clientMessageId: 'm1', fingerprint: 'fp1' }
          },
          sendToSession: async (_bot, sessionId, text, opts) => {
            sent.push({ text, memorySource: opts?.memorySource })
            return { sessionId, clientMessageId: 'm-follow', fingerprint: 'fp-follow' }
          },
          release: async () => {},
          sendToChat: async (_bot, text) => {
            activeSessionId = employee.chatSessionId!
            sent.push({ text })
            return { sessionId: activeSessionId, clientMessageId: 'm1', fingerprint: 'fp1' }
          }
        }

        const dispatcher = createBotAutomationDispatcher(
          sessions,
          {
            watch: async () => ({
              next: async (): Promise<BotTurnEnd> => {
                // Simulate employee calling native run_result (Direct) or CLI bot run-result (Antigravity/Codex).
                if (agent === 'pelago-direct') {
                  await executeDirectAutomationCollabTool(
                    'run_result',
                    {
                      result: tc.input,
                      summary: `Summary for ${tc.input}`,
                      ...(tc.needs ? { needs: tc.needs } : {}),
                      deliverables: ['reports/daily.md']
                    },
                    { initialBotId: employee.id, sessionId: activeSessionId },
                    {
                      recordAutomationRunResult: async (caller, input) =>
                        recordVerifiedAutomationRunResult(runtime, {
                          callerSessionId: caller.sessionId,
                          callerBotId: caller.initialBotId,
                          ...input
                        })
                    } as never
                  )
                } else {
                  recordVerifiedAutomationRunResult(runtime, {
                    callerSessionId: activeSessionId,
                    callerBotId: employee.id,
                    result: tc.input,
                    summary: `Summary for ${tc.input}`,
                    ...(tc.needs ? { needs: tc.needs } : {}),
                    deliverables: ['reports/daily.md']
                  })
                }
                return { outcome: 'success', message: `Finished ${tc.input}` }
              },
              dispose: () => {}
            }),
            deliver: async () => ({ status: 'completed' }),
            couldNotStart: () => {}
          },
          undefined,
          {
            enabled: true,
            onNeedsOwner: async (ev) => {
              needsOwnerCalls.push({ needs: ev.needs, summary: ev.summary })
            }
          }
        )

        const service = new AutomationService(store, {
          botDispatcher: dispatcher
        })
        const run = await service.runNow(automation.id)
        await vi.waitFor(() => {
          const latest = store.listAutomationRuns(automation.id).find((r) => r.id === run.id)
          expect(latest?.status).toBe('completed')
        })

        // Opening prompt tells Direct to use `run_result` and CLI engines to use `pelago bot run-result`.
        expect(sent).toHaveLength(1)
        if (agent === 'pelago-direct') {
          expect(sent[0]!.text).toContain('run_result')
        } else {
          expect(sent[0]!.text).toContain('pelago bot run-result')
        }

        const savedRun = store.listAutomationRuns(automation.id).find((r) => r.id === run.id)!
        expect(savedRun.outcome).toBe(tc.expected)
        expect(savedRun.outcomeSummary).toBe(`Summary for ${tc.input}`)
        expect(savedRun.deliverables).toEqual([{ name: 'daily.md', path: 'reports/daily.md' }])
        expect(savedRun.outcomeFollowupSent).toBeUndefined()
        if (tc.expected === 'needs_owner') {
          expect(savedRun.outcomeNeeds).toBe(tc.needs)
          expect(needsOwnerCalls).toEqual([{ needs: tc.needs, summary: `Summary for ${tc.input}` }])
        } else {
          expect(needsOwnerCalls).toHaveLength(0)
        }
      }
    }
  )

  it('sends ONE internal follow-up when outcome was omitted, masks it from owner-typed display, and falls back to not_said (never achieved)', async () => {
    const employee = makeEmployee('codex')
    const { store, automation } = await storeWith({
      name: 'Silent completion task',
      prompt: 'Audit inbox',
      agentId: 'codex',
      bot: { botId: employee.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    vi.spyOn(store, 'getBots').mockReturnValue([employee])
    vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([
      { ...AGENT_HOME, id: employee.folderWorkspaceId }
    ])
    const sent: { text: string; memorySource?: string }[] = []
    let turnCount = 0

    const sessions: BotAutomationSessions = {
      startConversation: async (_bot, input) => {
        sent.push({ text: input.text })
        return { sessionId: 'chat-silent', clientMessageId: 'm1', fingerprint: 'fp1' }
      },
      sendToBotChat: async (_bot, _chatId, text) => {
        sent.push({ text })
        return { sessionId: 'chat-silent', clientMessageId: 'm1', fingerprint: 'fp1' }
      },
      sendToSession: async (_bot, sessionId, text, opts) => {
        sent.push({ text, memorySource: opts?.memorySource })
        return { sessionId, clientMessageId: 'm-follow', fingerprint: 'fp-follow' }
      },
      release: async () => {},
      sendToChat: async (_bot, text) => {
        sent.push({ text })
        return { sessionId: 'chat-silent', clientMessageId: 'm1', fingerprint: 'fp1' }
      }
    }

    const dispatcher = createBotAutomationDispatcher(
      sessions,
      {
        watch: async () => ({
          next: async (): Promise<BotTurnEnd> => {
            turnCount += 1
            return { outcome: 'success', message: `Turn ${turnCount} reply without calling run-result` }
          },
          dispose: () => {}
        }),
        deliver: async () => ({ status: 'completed' }),
        couldNotStart: () => {}
      },
      undefined,
      { enabled: true }
    )

    const service = new AutomationService(store, {
      botDispatcher: dispatcher
    })
    const run = await service.runNow(automation.id)
    await vi.waitFor(() => {
      const latest = store.listAutomationRuns(automation.id).find((r) => r.id === run.id)
      expect(latest?.status).toBe('completed')
    })

    // Exactly 1 opening prompt + 1 internal follow-up.
    expect(sent).toHaveLength(2)
    expect(sent[1]!.memorySource).toBe(AUTOMATION_OUTCOME_FOLLOWUP_SOURCE)

    // Work-notice classification ensures UI never displays this follow-up as typed by the owner.
    const workMark = pelagoWorkNotice({
      blocks: [{ type: 'text', text: sent[1]!.text }],
      memorySource: sent[1]!.memorySource
    })
    expect(workMark).toBeDefined()
    expect(workMark?.mark.origin).toBe('outcome')

    const savedRun = store.listAutomationRuns(automation.id).find((r) => r.id === run.id)!
    expect(savedRun.outcome).toBe('not_said')
    expect(savedRun.outcome).not.toBe('achieved')
    expect(savedRun.outcomeFollowupSent).toBe(true)
  })

  it.each([
    ['with its result', true],
    ['when the request is stopped', false]
  ])('a run whose request waits for a yes is not over; it ends %s', async (_how, hasResult) => {
    const employee = makeEmployee('codex')
    const { store, automation } = await storeWith({
      name: 'Waits for a yes',
      prompt: 'Restart the server',
      agentId: 'codex',
      bot: { botId: employee.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    vi.spyOn(store, 'getBots').mockReturnValue([employee])
    vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([
      { ...AGENT_HOME, id: employee.folderWorkspaceId }
    ])
    const send = { sessionId: 'chat-yes', clientMessageId: 'm1', fingerprint: 'fp1' }
    const sessions: BotAutomationSessions = {
      startConversation: async () => send,
      sendToBotChat: async () => send,
      sendToSession: async () => send,
      release: async () => {},
      sendToChat: async () => send
    }
    let answer: (message: typeof send | null) => void = () => {}
    const asked = [new Promise<typeof send | null>((resolve) => (answer = resolve)), Promise.resolve(null)]
    const watched: string[] = []
    const delivered: string[] = []
    const dispatcher = createBotAutomationDispatcher(
      sessions,
      {
        watch: async () => ({
          next: async ({ clientMessageId }): Promise<BotTurnEnd> => {
            watched.push(clientMessageId)
            return { outcome: 'success', message: clientMessageId === 'm1' ? 'I wait for a yes' : 'Restarted' }
          },
          dispose: () => {}
        }),
        deliver: async ({ ended }) => {
          delivered.push('message' in ended ? ended.message : '')
          return { status: 'completed' }
        },
        couldNotStart: () => {}
      },
      undefined,
      { enabled: true, nextResultMessage: async () => (await asked.shift()) ?? null }
    )
    const service = new AutomationService(store, { botDispatcher: dispatcher })
    const run = await service.runNow(automation.id)
    const latest = () => store.listAutomationRuns(automation.id).find((r) => r.id === run.id)
    await vi.waitFor(() => expect(watched).toEqual(['m1']))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(latest()?.status).toBe('dispatched')
    expect(delivered).toEqual([])

    answer(hasResult ? { ...send, clientMessageId: 'm-result' } : null)
    await vi.waitFor(() => expect(latest()?.status).toBe('completed'))
    expect(delivered).toEqual([hasResult ? 'Restarted' : 'I wait for a yes'])
  })

  it('captures outcome reported during the single internal follow-up', async () => {
    const employee = makeEmployee('antigravity')
    const { store, automation } = await storeWith({
      name: 'Followup rescued task',
      prompt: 'Check status',
      agentId: 'antigravity',
      bot: { botId: employee.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    vi.spyOn(store, 'getBots').mockReturnValue([employee])
    vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([
      { ...AGENT_HOME, id: employee.folderWorkspaceId }
    ])
    const runtime = makeFakeRuntime(store)
    let turn = 0

    const sessions: BotAutomationSessions = {
      startConversation: async () => ({ sessionId: 'chat-rescue', clientMessageId: 'm1', fingerprint: 'fp1' }),
      sendToBotChat: async () => ({ sessionId: 'chat-rescue', clientMessageId: 'm1', fingerprint: 'fp1' }),
      sendToSession: async (_bot, sessionId) => ({ sessionId, clientMessageId: 'm2', fingerprint: 'fp2' }),
      release: async () => {},
      sendToChat: async () => ({ sessionId: 'chat-rescue', clientMessageId: 'm1', fingerprint: 'fp1' })
    }

    const dispatcher = createBotAutomationDispatcher(
      sessions,
      {
        watch: async () => ({
          next: async (): Promise<BotTurnEnd> => {
            turn += 1
            if (turn === 2) {
              recordVerifiedAutomationRunResult(runtime, {
                callerSessionId: 'chat-rescue',
                callerBotId: employee.id,
                result: 'nothing',
                summary: 'Queue is empty.'
              })
            }
            return { outcome: 'success', message: 'Checked queue.' }
          },
          dispose: () => {}
        }),
        deliver: async () => ({ status: 'completed' }),
        couldNotStart: () => {}
      },
      undefined,
      { enabled: true }
    )

    const service = new AutomationService(store, {
      botDispatcher: dispatcher
    })
    const run = await service.runNow(automation.id)
    await vi.waitFor(() => {
      const latest = store.listAutomationRuns(automation.id).find((r) => r.id === run.id)
      expect(latest?.status).toBe('completed')
    })

    const savedRun = store.listAutomationRuns(automation.id).find((r) => r.id === run.id)!
    expect(turn).toBe(2)
    expect(savedRun.outcome).toBe('nothing_to_do')
    expect(savedRun.outcomeSummary).toBe('Queue is empty.')
    expect(savedRun.outcomeFollowupSent).toBe(true)
  })

  it('rejects run-result outside an active run or for another employee/session', async () => {
    const { store } = await storeWith({
      name: 'Owned task',
      prompt: 'Run',
      bot: { botId: 'bot-a', runsIn: 'chat', resultsTo: 'chat' }
    })
    const runtime = makeFakeRuntime(store)

    expect(() =>
      recordVerifiedAutomationRunResult(runtime, {
        callerSessionId: 'normal-chat',
        callerBotId: 'bot-a',
        result: 'done',
        summary: 'No active run'
      })
    ).toThrow(/active scheduled/i)

    registerActiveAutomationRun({
      runId: 'run-live',
      automationId: 'auto-1',
      automationName: 'Owned task',
      botId: 'bot-a',
      sessionId: 'sess-live',
      startedAt: Date.now()
    })
    try {
      expect(() =>
        recordVerifiedAutomationRunResult(runtime, {
          callerSessionId: 'sess-live',
          callerBotId: 'bot-b',
          result: 'done',
          summary: 'Wrong employee'
        })
      ).toThrow(/another employee/i)

      const ok = recordVerifiedAutomationRunResult(runtime, {
        callerSessionId: 'sess-live',
        callerBotId: 'bot-a',
        result: 'done',
        summary: 'Matched employee & session'
      })
      expect(ok).toMatchObject({
        ok: true,
        runId: 'run-live',
        automationId: 'auto-1',
        result: 'done',
        outcome: 'achieved',
        summary: 'Matched employee & session'
      })
    } finally {
      unregisterActiveAutomationRun('run-live')
    }
  })
})
