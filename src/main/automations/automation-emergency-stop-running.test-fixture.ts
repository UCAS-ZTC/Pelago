// The company of the matter tests with schedules of its own: the real store of automations and runs, the service that
// starts them, the dispatcher that sends their prompts, and the switch that stops everything.
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { EMERGENCY_STOP_RESUME_MODES } from '../../shared/automations/automation-emergency-stop'
import { automationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { StandInAgent } from '../bots/bot-finished-job-chats.test-fixture'
import { botAutomationSessions } from '../bots/bot-automation-sessions'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { watchBotTurnEnds } from '../bots/bot-run-turn-watch'
import { eventually, openMatterCompany } from '../bots/pelago-org/pelago-matter-stop.test-fixture'
import { closeTestStores, createSqliteTestStore } from '../persistence/persistence-test-harness'
import { Store } from '../persistence/loading-store/store'
import { AutomationService } from './automation-service'
import { createBotAutomationDispatcher } from './bot-automation-launch'
import { executeAutomationEmergencyStop } from './emergency-stop/automation-emergency-stop-service'

const TRIGGER = { id: 'push', source: 'github', event: 'comment' } as const

export async function openScheduledCompany(agent: StandInAgent) {
  const c = await openMatterCompany(agent)
  const { runtime } = c
  const store = createSqliteTestStore(Store, { dataFile: join(c.folder, 'orca-data.json') })
  vi.spyOn(store, 'getBots').mockReturnValue(c.bots)
  vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a run reads only where the folder is.
    c.bots.map((bot) => ({ id: bot.folderWorkspaceId, folderPath: c.folder, name: bot.name })) as unknown as FolderWorkspace[]
  )
  const chats = runtimeBotChats(runtime)
  const sessions = {
    ...botAutomationSessions({
      chats,
      chatTakingMail: async () => null,
      startSession: async (bot, _title, message, _actsFor, sessionId) => {
        const chat = await c.openChat(bot, sessionId)
        await chats.sendToSession(bot.id, chat, message.text, { ...message.run, messageId: message.clientMessageId })
        return chat
      },
      sendToGroupRoom: async () => {
        throw new Error('no rooms here')
      }
    }),
    release: async () => {}
  }
  let hasQuit = false
  const service = new AutomationService(store, {
    botDispatcher: createBotAutomationDispatcher(sessions, {
      watch: async () => watchBotTurnEnds(c.host),
      // An app that has ended writes no results any more.
      deliver: () => (hasQuit ? new Promise(() => {}) : Promise.resolve({ status: 'completed' })),
      couldNotStart: () => {}
    }),
    limitsGuard: {
      get pelagoOrg() { return c.org },
      findBot: (id) => c.bots.find((bot) => bot.id === id) ?? null
    } as never
  })
  Object.defineProperties(runtime, {
    requireStore: { value: () => store },
    listAutomations: { value: () => [...store.listAutomations(), ...c.reminders] },
    listAutomationRuns: { value: (id?: string) => store.listAutomationRuns(id) },
    markAutomationDispatchResult: { value: (result: never) => service.markDispatchResult(result) }
  })
  let events = 0
  const runOf = (id: string): AutomationRun => store.listAutomationRuns().find((run) => run.id === id)!
  /** An event, or the owner's "Run now", starts a run of this employee's, in a chat of its own or in the employee's main chat. */
  const startRun = async (botId: string, name: string, prompt: string, runsIn: 'new' | 'chat' = 'new', isRunNow = false) => {
    const bot = c.bot(botId)
    const automation = store.createAutomation({
      name, prompt, agentId: bot.agent, bot: { botId, runsIn, resultsTo: 'none' }, on: [TRIGGER], projectId: '',
      workspaceMode: 'existing', timezone: 'UTC', rrule: '0 9 * * *', dtstart: Date.now()
    })
    if (isRunNow) {
      return { automation, id: (await service.runNow(automation.id)).id }
    }
    const run = await service.runForEvent(automation.id, {
      triggerId: TRIGGER.id, source: TRIGGER.source, event: TRIGGER.event, key: `event-${(events += 1)}`, occurredAt: Date.now()
    })
    return { automation, id: run!.id }
  }
  return {
    ...c,
    get org() { return c.org },
    quit: () => {
      hasQuit = true
      return c.quit()
    },
    /** As the app starts: a run whose turn the end of the app cut off is written down as one that did not finish. */
    startAgain: async () => {
      const host = await c.startAgain()
      hasQuit = false
      const cut = store.listAutomationRuns().filter(({ status }) => status === 'dispatched')
      await Promise.all(
        cut.map(({ id }) => service.markDispatchResult({ runId: id, status: 'dispatch_failed', ...automationRunFailure('stopped') }))
      )
      return host
    },
    automationStore: store, service, runOf, startRun,
    /** The chat a run went to, once its agent has the prompt. */
    chatOfRun: async (id: string): Promise<string> => {
      await eventually(() => expect(runOf(id).status).toBe('dispatched'))
      return runOf(id).chatSessionId!
    },
    stopAll: (stopRunning = true) => executeAutomationEmergencyStop(runtime, { actorKind: 'owner' }, { stopped: true, stopRunning }),
    resume: () =>
      executeAutomationEmergencyStop(
        runtime,
        { actorKind: 'owner' },
        { stopped: false, resumeHeldMode: EMERGENCY_STOP_RESUME_MODES[0], awaitSequentialReplay: true }
      ),
    close: async () => {
      service.stop()
      await closeTestStores()
      await c.close()
    }
  }
}
export type ScheduledCompany = Awaited<ReturnType<typeof openScheduledCompany>>
