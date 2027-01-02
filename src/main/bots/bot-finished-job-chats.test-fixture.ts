// A company on the real parts: org and mail databases, chat record, chat host, delegation supervisor and engine adapters.
// Only the engines are stand-ins, and those are real processes with command servers of their own.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import { nativeChatIdleStopMs } from '../../shared/native-chat/settings/native-chat-idle-stop'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { closeTestJournalHostDatabase } from '../native-chat/agent-session-journal/store-lifecycle/journal-host-database-test-support'
import { createStructuredAgentSessionLogger } from '../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionHostDeps } from '../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  hostTestAttachParams,
  resetHostTestOperationIds
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { AgentSessionRecoveryCapsule } from '../runtime/agent-session/records/agent-session-recovery-capsule'
import {
  closeTestAgentSessionRecordStores,
  openTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../runtime/agent-session/records/agent-session-record-store-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { makeTestBot } from './bot.test-fixture'
import { botChatSessions } from './bot-chat-session'
import { openStandInEngines } from './bot-finished-job-engines.test-fixture'
import { BotItemsStore } from './bot-items-store'
import { PelagoDelegationSupervisor } from './pelago-org/pelago-delegation-supervisor'
import { inProcessPelagoOrg } from './pelago-org/pelago-org-ops'
import { PelagoOrgStore } from './pelago-org/pelago-org-store'
import { sessionWaitsForColleague, sessionWaitsForOwnWork } from './pelago-org/pelago-session-open-work'

const MINUTE = 60_000
/** The same for one name, and an id the app would give a chat. */
const homeIds = new Map<string, string>()
const homeChatId = (name: string): string => {
  homeIds.set(name, homeIds.get(name) ?? randomUUID())
  return homeIds.get(name)!
}
export type StandInAgent = 'codex' | 'antigravity' | 'pelago-direct'

export async function eventually(check: () => void | Promise<void>, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (Date.now() > end) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
}

export async function openFinishedJobCompany(
  options: {
    /** False is the company as it was before: only the owner's idle time ends an engine. */
    endsFinished?: boolean
    /** How often the host looks by itself; otherwise the test calls `sweep`. */
    looksEveryMs?: number
    /** More employees, after the chief and the two there always are. */
    employees?: readonly Bot[]
    /** The chat host keeps the real time, as the ids of stops and messages do. */
    isRealTime?: boolean
    /** The app's own hooks on the chat host in place of the supervisor's simple one here. */
    hostHooks?: (
      runtime: OrcaRuntimeService
    ) => Pick<StructuredAgentSessionHostDeps, 'onRequestFailure'>
  } = {}
) {
  resetHostTestOperationIds()
  const folder = await mkdtemp(join(tmpdir(), 'pelago-engines-'))
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : folder),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  const settings = { nativeChatIdleStopMinutes: 30 }
  const org = (chatSessionId: string | null, managerBotId: string | null): Partial<Bot> => ({
    chatSessionId,
    org: { role: managerBotId ? 'member' : 'chief', managerBotId }
  })
  const bots: Bot[] = [
    makeTestBot({ id: 'chief', name: 'Chief', folderWorkspaceId: 'fw-chief', agent: 'codex', ...org(homeChatId('chief-home'), null) }),
    makeTestBot({ id: 'agy', name: 'Agy', folderWorkspaceId: 'fw-agy', agent: 'antigravity', ...org(homeChatId('agy-home'), 'chief') }),
    makeTestBot({ id: 'dex', name: 'Dex', folderWorkspaceId: 'fw-dex', agent: 'codex', ...org(homeChatId('dex-home'), 'chief') }),
    ...(options.employees ?? [])
  ]
  const botOfRecord = (sessionId: string): Bot =>
    bots.find((bot) => folderWorkspaceKey(bot.folderWorkspaceId) === store.getRecord(sessionId)?.location.workspaceId)!
  const homeOf = (bot: Bot): string => {
    const path = join(folder, bot.id)
    mkdirSync(path, { recursive: true })
    return path
  }

  const automationRuns = new Map<string, unknown[]>()
  const automations: unknown[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the runtime reads only these of its store here.
  const runtimeStore = {
    getBots: () => bots,
    getSettings: () => settings,
    listAutomationsForScope: () => ({ automations }),
    listAutomationRunsByAutomation: () => automationRuns
  } as never
  const runtime = new OrcaRuntimeService(runtimeStore)
  const mail = new OrchestrationDb(join(folder, 'orchestration.db'))
  runtime.setOrchestrationDb(mail)
  const orgStore = PelagoOrgStore.open(join(folder, 'pelago-org.sqlite'))
  const orgRemote = inProcessPelagoOrg(() => orgStore)
  const itemsStore = BotItemsStore.open(join(folder, 'bot-items.sqlite'))
  // In the app these answer from a worker thread; here the same stores answer in this one.
  Object.defineProperty(runtime, 'pelagoOrg', {
    configurable: true,
    value: {
      store: () => orgRemote,
      readBotDelegationChatStates: async (id: string) => orgStore.readBotDelegationChatStates(id)
    }
  })
  Object.defineProperty(runtime, 'botItems', {
    value: { openedStore: () => ({ needsYouChatIds: async (id: string) => itemsStore.needsYouChatIds(id) }) }
  })

  let now = 1_800_000_000_000
  const store = await openTestAgentSessionRecordStore(folder)
  const journalDatabase = await openTestAgentSessionDatabase(folder)
  const engines = openStandInEngines({
    folder,
    store,
    botIdOf: (sessionId) => botOfRecord(sessionId).id,
    homeOf: (sessionId) => homeOf(botOfRecord(sessionId)),
    serversPerEngine: 2,
    host: () => host,
    DirectAdapter: (await import('../pelago-direct/pelago-direct-session-adapter')).PelagoDirectSessionAdapter
  })
  const botDeps = runtime['botStructuredSessionHostDeps'](() => runtimeStore)
  const openHost = (): StructuredAgentSessionHost => new StructuredAgentSessionHost({
    agents: engines.agents,
    adapter: engines.router,
    logger: createStructuredAgentSessionLogger(),
    store,
    journalDatabase,
    recoveryCapsule: new AgentSessionRecoveryCapsule(folder),
    cutWorkState: botDeps.cutWorkState,
    claimKeyId: 'key-1',
    now: () => (options.isRealTime ? Date.now() : now),
    ...options.hostHooks?.(runtime),
    // The clock is the test's: it calls the sweeps itself.
    idleSweep: {
      intervalMs: 60 * MINUTE,
      finishedIntervalMs: options.looksEveryMs ?? 60 * MINUTE,
      idleMs: () => nativeChatIdleStopMs(settings),
      ...(options.endsFinished === false
        ? {}
        : // As the app wires it.
          { finishedChats: botDeps.finishedChats })
    }
  })
  let host = openHost()
  setStructuredAgentSessionHost(host)
  /** The app ends, and with it every engine; what they were doing is written down for the next start. */
  const quit = async (): Promise<void> => {
    // Nobody of a company that is not there any more hears that a turn ended.
    unsubscribe()
    await host.flushAllStreamedEvents({ trigger: 'quit' })
    setStructuredAgentSessionHost(null)
  }
  /** The app starts again on the same records. `host` of this company stays the first one. */
  const startAgain = async (): Promise<StructuredAgentSessionHost> => {
    host = openHost()
    setStructuredAgentSessionHost(host)
    unsubscribe = listen()
    await host.reconcileRestartLeases()
    return host
  }

  const chats = botChatSessions({
    bots: { list: () => bots, setChatSession: async (id) => bots.find((bot) => bot.id === id)! },
    host: async () => host,
    createChat: async () => {},
    showTab: async () => {},
    closeChat: async () => ({ stopped: true }),
    dropUnreadMail: async () => {}
  })
  /** `memorySource`: how Pelago marks an order that no person typed. */
  const say = (bot: Bot, sessionId: string, text: string, memorySource?: string) =>
    chats.sendToSession(bot.id, sessionId, text, { ...(memorySource ? { memorySource } : {}), messageId: mintAgentSessionOperationId(options.isRealTime ? Date.now() : now) })
  const openChat = async (bot: Bot, sessionId: string = randomUUID()): Promise<string> => {
    const params = hostTestAttachParams(null, {
      envelope: { sessionId, clientOperationId: mintAgentSessionOperationId(options.isRealTime ? Date.now() : now), expectedRuntimeFence: null, payloadFingerprint: '' },
      location: { executionHostId: 'local', wslDistro: null, workspaceId: folderWorkspaceKey(bot.folderWorkspaceId), workspaceKind: 'folder' },
      provider: bot.agent as StandInAgent,
      agent: bot.agent as StandInAgent,
      providerHandle: undefined,
      accountHome: { variable: bot.agent === 'codex' ? 'CODEX_HOME' : bot.agent === 'pelago-direct' ? 'PELAGO_DIRECT_HOME' : 'GEMINI_HOME', path: folder }
    })
    expect(await host.attach({ callerKey: 'test' }, params)).toMatchObject({ ok: true })
    return sessionId
  }
  const wakes: string[] = []
  const taskChats = new Set<string>()
  const supervisor = new PelagoDelegationSupervisor({
    store: () => orgRemote,
    listBots: () => bots,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    startSubordinateSession: async (bot, prompt) => {
      const sessionId = await openChat(bot)
      taskChats.add(sessionId)
      await say(bot, sessionId, prompt)
      return sessionId
    },
    sendToBotSession: async (bot, sessionId, prompt) => {
      // A wake of the superior is only noted: its own chat is not what these tests look at.
      if (bot.id === 'chief' || !sessionId) {
        wakes.push(prompt)
        return
      }
      await say(bot, sessionId, prompt)
      return sessionId
    },
    hasActiveWorkersForSession: (sessionId) => sessionWaitsForOwnWork(runtime, sessionId),
    hasOpenPeerRequestsForSession: (sessionId) => sessionWaitsForColleague(runtime, sessionId),
    emitEvent: async () => undefined,
    notifyChanged: () => {},
    now: () => now
  })
  // As in the app: a turn that ends without a report is handed in by the host.
  const listen = () => host.subscribeTurnCompletions({
    id: 'supervisor',
    emit: (event) => {
      if (event.type === 'completion' && !options.hostHooks) {
        const { sessionId, outcome } = event.completion
        // A stand-in can answer before the hand-out has written down which chat took the task.
        void eventually(() => {
          expect(!taskChats.has(sessionId) || orgStore.findLatestDelegationBySession(sessionId)).toBeTruthy()
        })
          .then(() =>
            supervisor.onSubordinateTurnFinished({
              botId: botOfRecord(sessionId).id, sessionId, outcome, assistantText: 'Done.'
            })
          )
          .catch(() => undefined)
      }
    }
  })

  let unsubscribe = listen()

  const sweep = async (): Promise<void> => {
    const { idleSweep } = host.collaboratorsForTests().lifetime
    await idleSweep.tickFinished()
    await idleSweep.tick()
  }
  return {
    bots, runtime, host, quit, startAgain, store, orgRemote, mail, orgStore, itemsStore, supervisor, settings, automations, automationRuns, wakes, folder,
    openChat, say, engineNotes: engines.notes, processes: engines.processes, writers: engines.writers, waiters: engines.waiters, sweep,
    now: () => now,
    pass: (ms: number) => { now += ms },
    botOf: (sessionId: string) => botOfRecord(sessionId),
    running: (sessionId: string) => host.agentRunning(sessionId),
    dispatch: (bot: Bot, title: string) =>
      supervisor.dispatch({ issuerBot: bots[0]!, issuerSessionId: bots[0]!.chatSessionId, toBot: bot.id, title, body: title }),
    settled: (sessionId: string, turns: number) =>
      eventually(async () => {
        const page = await host.history({ sessionId, direction: 'tail' })
        const ended = page.ok ? page.page.items.filter((item) => item.body.kind === 'turn' && item.body.state !== 'running') : []
        expect(ended.length).toBe(turns)
        // What the host still writes about the turn counts as activity, so the clock moves only after it.
        expect(host.collaboratorsForTests().runtimeState.hasDeliveryWork(sessionId)).toBe(false)
        expect(engines.router.holdsDispatch?.(sessionId) ?? false).toBe(false)
      }).then(() => host.flushStreamedEvents(sessionId)),
    texts: async (sessionId: string): Promise<string[]> => {
      const page = await host.history({ sessionId, direction: 'tail' })
      return (page.ok ? page.page.items : []).flatMap(({ body }) =>
        body.kind === 'message' ? body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])) : []
      )
    },
    dispose: async () => {
      unsubscribe()
      setStructuredAgentSessionHost(null)
      await host.flushAllStreamedEvents()
      await engines.router.closeAll()
      mail.close()
      orgStore.dispose()
      itemsStore.dispose()
      await closeTestJournalHostDatabase(folder)
      await closeTestAgentSessionRecordStores()
      await rm(folder, { recursive: true, force: true })
    }
  }
}
export type FinishedJobCompany = Awaited<ReturnType<typeof openFinishedJobCompany>>
