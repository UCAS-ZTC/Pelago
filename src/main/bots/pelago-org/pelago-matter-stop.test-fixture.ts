// A company whose matters are stopped for real: the company's database, mail, workflow store and chat record, the chat
// host, the org host with its own supervisor, and engines that are real processes with commands of their own.
// Made up are only the calendar of reminders, and how a chat is opened in a bot's home.
import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { MatterStopResult } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { DELEGATION_DISPATCH_SOURCE, pipelineStepSource } from '../../../shared/ztc-bots/pelago-work-notice'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-host-singleton'
import { buildStreamEndEvent } from '../../model-fabric/model-fabric-sse-usage'
import { makeTestBot } from '../bot.test-fixture'
import { runtimeBotChats } from '../bot-chat-session'
import {
  eventually,
  openFinishedJobCompany,
  type StandInAgent
} from '../bot-finished-job-chats.test-fixture'
import { inProcessPelagoPipelines } from '../pelago-pipelines/pelago-pipelines-ops'
import type { StepDriverOutcome } from '../pelago-pipelines/pelago-pipeline-step-driver'
import { PelagoPipelinesHost } from '../pelago-pipelines/pelago-pipelines-host'
import { PelagoPipelinesStore } from '../pelago-pipelines/pelago-pipelines-store'
import { clearExecutionApprovalWaitersForTests } from './pelago-exec-approval-registry'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { clearMatterRequestGrantsForTests } from './pelago-matter-request-grants'
import { PelagoOrgHost } from './pelago-org-host'
import { emitBotTurnEndedToZtcEvents } from '../ztc-events/ztc-event-producers'
import { clearStoppedTaskChatsForTests } from './pelago-stopped-task-chats'

export { eventually }
export const ENGINES: readonly (readonly [string, StandInAgent])[] = [
  ['Pelago Direct', 'pelago-direct'],
  ['Antigravity', 'antigravity'],
  ['Codex', 'codex']
]
const ENGINE = join(__dirname, '..', '__fixtures__', 'stand-in-engine.mjs')
const NO_USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }

/** The stand-in model of Pelago Direct reads the same orders as the stand-in engines, and runs them as commands. */
async function openStandInModel(folder: string): Promise<void> {
  const service = getHostModelFabricService()
  await service.store.upsertProvider({
    id: 'stand-in', label: 'Stand-in', presetId: 'openai', protocol: 'openai-chat', baseUrl: 'https://api.openai.com/v1',
    authHeaderMode: 'bearer', enabled: true, models: [{ id: 'gpt-4.1', enabled: true }]
  })
  await service.store.addProviderKey('stand-in', { label: 'k', secret: ['sk', 'stand', 'in'].join('-'), enabled: true })
  vi.spyOn(service, 'streamIr').mockImplementation(async (_meta, ir) => {
    const last = ir.messages.at(-1)
    const told = last?.parts.map((part) => (part.kind === 'text' ? part.text : '')).join('\n') ?? ''
    // Below it a task repeats the orders it came from, which are for others to carry out.
    const order = told.split('\nWhat your part is for, word for word')[0]!
    const file = /\[\[writes ([\w.-]+)\]\]/.exec(order)?.[1]
    const page = /\[\[shows (\d+)\]\]/.exec(order)?.[1]
    // `[[slow cups]]` is waited for only a moment.
    const [, how, waits] = /\[\[(runs|slow) ([\w.-]+)\]\]/.exec(order) ?? []
    // `[[steps]]`: talk before each of two commands, then the result, as the stand-in engines do it.
    const parts = ir.messages.flatMap((message) => message.parts)
    const steps = parts.some((part) => part.kind === 'text' && part.text.includes('[[steps]]'))
      ? parts.filter((part) => part.kind === 'tool_result').length
      : null
    const words = /\[\[says ([^\]]+)\]\]/.exec(order)?.[1]
    const talk = steps === null ? decodeURIComponent(words ?? 'answer') : ['Let me create the page.', 'The file is empty, I write it again.'][steps] ?? 'The page is done.\n\nIt has one title.\nNothing else was changed.'
    const command = steps !== null
      ? steps < 2 ? `echo step-${steps}` : undefined
      : page
      ? `python3 -m http.server ${page} --bind 127.0.0.1`
      : waits
        ? `"${process.execPath}" "${ENGINE}" waiter "${folder}" ${waits}`
        : file && `"${process.execPath}" "${ENGINE}" writer "${folder}" ${file}`
    return {
      providerId: 'stand-in',
      modelId: 'gpt-4.1',
      protocol: 'openai-chat',
      events: (async function* () {
        if (command) {
          if (steps !== null) {
            yield { kind: 'block_start', blockKey: 'a', blockKind: 'text' } as const
            yield { kind: 'block_delta', blockKey: 'a', deltaType: 'text', text: talk } as const
            yield { kind: 'block_stop', blockKey: 'a' } as const
          }
          const callId = `call_${randomUUID().slice(0, 8)}`
          yield { kind: 'block_start', blockKey: 't', blockKind: 'tool_call', callId, name: 'run_shell' } as const
          yield { kind: 'block_delta', blockKey: 't', deltaType: 'tool_args', text: JSON.stringify({ command, ...(how === 'slow' ? { timeout_ms: 500 } : how ? { timeout_ms: 300_000 } : {}) }) } as never
          yield { kind: 'block_stop', blockKey: 't' } as const
          yield buildStreamEndEvent('tool_use', NO_USAGE, 0)
          return
        }
        yield { kind: 'block_start', blockKey: 'a', blockKind: 'text' } as const
        yield { kind: 'block_delta', blockKey: 'a', deltaType: 'text', text: talk } as const
        yield { kind: 'block_stop', blockKey: 'a' } as const
        yield buildStreamEndEvent('end_turn', NO_USAGE, 0)
      })(),
      getUsage: () => NO_USAGE
    }
  })
}

/** `endsAsInApp`: the app itself tells of the end of a turn, with what its own chat record says, and of its failure. */
export async function openMatterCompany(agent: StandInAgent, { endsAsInApp = false }: { endsAsInApp?: boolean } = {}) {
  const employee = (id: string, name: string, managerBotId: string, role: 'lead' | 'member'): Bot =>
    makeTestBot({ id, name, folderWorkspaceId: `fw-${id}`, agent, chatSessionId: randomUUID(), org: { role, managerBotId } })
  const c = await openFinishedJobCompany({
    isRealTime: true,
    // The end of a turn is told once, by the org host below and not by the simpler supervisor of this fixture as well.
    hostHooks: (ofRuntime) =>
      endsAsInApp ? { onRequestFailure: (failure) => ofRuntime['botSessions'].requestFailed(failure) } : {},
    employees: [
      employee('nora', 'Nora', 'chief', 'lead'),
      employee('ben', 'Ben', 'nora', 'lead'),
      employee('kim', 'Kim', 'ben', 'member')
    ]
  })
  if (agent === 'pelago-direct') {
    await openStandInModel(c.folder)
  }
  const { runtime } = c
  const pipelineStore = PelagoPipelinesStore.open(join(c.folder, 'bot-pipelines.sqlite'))
  const reminders: { id: string; name: string; enabled: boolean; once?: object; bot: object }[] = []
  let orgHost!: PelagoOrgHost
  const pipelines = new PelagoPipelinesHost({
    db: { pipelines: () => inProcessPelagoPipelines(() => pipelineStore) },
    runtime: () => runtime,
    notify: () => {}
  })
  await pipelines.store().listRuns({ limit: 1 })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the event store answers from a worker thread only the built app has.
  const engineDeps = (pipelines.engine as unknown as { deps: { emitEvent: () => Promise<void> } }).deps
  engineDeps.emitEvent = async () => {}
  Object.defineProperties(runtime, {
    ensureStructuredAgentSessionHost: { value: async () => {} },
    pelagoPipelines: { value: pipelines },
    pelagoOrg: { configurable: true, get: () => orgHost },
    listAutomations: { configurable: true, value: () => reminders },
    listAutomationRuns: { configurable: true, value: () => [] },
    deleteAutomation: {
      value: async (id: string) => void reminders.splice(reminders.findIndex((entry) => entry.id === id), 1)
    },
    updateAutomation: {
      value: async (id: string, patch: object) => void Object.assign(reminders.find((entry) => entry.id === id)!, patch)
    }
  })
  const events: { type: string; payload?: Record<string, unknown> }[] = []
  /** Runs just before a new chat of a task is opened. */
  const hooks: { beforeStart?: () => Promise<void> } = {}

  const settings: { nativeChatIdleStopMinutes: number; uiLanguage?: string } = c.settings
  /** The org host as the app makes it; a second one on the same records is the app started again. */
  const startApp = (): PelagoOrgHost => {
    const host = new PelagoOrgHost({ db: { org: () => c.orgRemote }, runtime: () => runtime, notify: () => {}, readUiLanguage: () => settings.uiLanguage })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only how a chat is opened is replaced; the rest is the app's own.
    const { deps } = host.supervisor as unknown as { deps: PelagoSupervisorDeps }
    deps.startSubordinateSession = async (bot, prompt) => {
      await hooks.beforeStart?.()
      const sessionId = await c.openChat(bot)
      await c.say(bot, sessionId, prompt, DELEGATION_DISPATCH_SOURCE)
      return sessionId
    }
    deps.emitEvent = async (event) => void events.push(event)
    deps.readPolicy = async () => ({ policy: 'autonomous', defaultTimeoutMinutes: 30 })
    deps.resolveDelegationRoute = undefined
    host.store()
    orgHost = host
    return host
  }
  startApp()
  const listen = (host: typeof c.host) => host.subscribeTurnCompletions({
    id: 'org',
    emit: (event) => {
      if (event.type === 'completion') {
        const { sessionId, turnId, outcome } = event.completion
        void eventually(() => expect(c.orgStore.findLatestDelegationBySession(sessionId)).toBeTruthy(), 2_000)
          .then(() => endsAsInApp ? emitBotTurnEndedToZtcEvents(runtime, sessionId, turnId, { outcome }) : orgHost.onBotTurnFinished({ botId: c.botOf(sessionId).id, sessionId, outcome, assistantText: 'Done.' }))
          .catch(() => undefined)
      }
    }
  })
  let unsubscribe = listen(c.host)
  const bot = (id: string): Bot => c.bots.find((entry) => entry.id === id)!
  const inMatter = new Set<string>()
  const handOut = async (from: string | null, to: string, title: string, body = title, fromChat?: string) => {
    const task = await orgHost.supervisor.dispatch({
      issuerBot: from ? bot(from) : null,
      issuerSessionId: fromChat ?? null,
      toBot: to,
      title,
      body
    })
    inMatter.add(task.assigneeSessionId!)
    return { ...task, chat: task.assigneeSessionId! }
  }
  const works = (file: string): string => `[[works]] [[writes ${file}]]`
  const isThere = (file: string): boolean => existsSync(join(c.folder, file))
  /** Every command still alive is told to write now; one outside the matter shows when all would have. */
  const letCommandsWrite = async (): Promise<void> => {
    writeFileSync(join(c.folder, 'go'), '')
    await eventually(() => expect(isThere('control.txt')).toBe(true))
  }
  return {
    ...c,
    get org() { return orgHost },
    startApp, pipelines, pipelineStore, reminders, events, hooks, bot, handOut, works, isThere, letCommandsWrite,
    /** A command that belongs to nobody's task. */
    async startControl() {
      const chat = await c.openChat(bot('dex'))
      await c.say(bot('dex'), chat, works('control.txt'))
      return chat
    },
    working: (chat: string) => eventually(() => expect(c.host.publishedWork(chat)?.working).toBe(true)),
    async commandsRun(count: number) {
      await eventually(async () => expect(await c.writers()).toBe(count))
    },
    stop: (delegationId: string, by: string | null = null) => {
      let result: MatterStopResult | undefined
      return orgHost.supervisor
        .actOnDelegation({ callerBot: by ? bot(by) : null, delegationId, action: 'cancel', onStopped: (stop) => { result = stop } })
        .then(() => result!)
    },
    quit: () => {
      unsubscribe()
      return c.quit()
    },
    startAgain: async () => {
      const host = await c.startAgain()
      unsubscribe = listen(host)
      return host
    },
    status: (id: string) => c.orgStore.getDelegation(id)?.status,
    ask: (chat: string, prompt: string) => runtimeBotChats(runtime).sendToSession(c.botOf(chat).id, chat, prompt),
    close: async () => {
      unsubscribe()
      orgHost.dispose()
      clearExecutionApprovalWaitersForTests()
      clearMatterRequestGrantsForTests()
      clearStoppedTaskChatsForTests()
      await c.dispose()
      pipelineStore.dispose()
    }
  }
}
export type MatterCompany = Awaited<ReturnType<typeof openMatterCompany>>

/** One step by Kim, whose command writes a file; the run is started from `chat`. */
export async function startWorkflow(
  c: MatterCompany,
  chat: string | undefined,
  file: string,
  triggerKind: 'bot' | 'schedule' = 'bot'
) {
  const now = Date.now()
  c.pipelineStore.upsertDefinition({
    pipelineId: 'flyers', name: 'Flyers', description: '', version: 1, enabled: true, ownerBotId: null, schedule: null,
    defaultState: {}, maxTotalSteps: 10, maxTotalCostUsd: null, maxDurationMs: 3_600_000, maxConcurrentRuns: 3, cooldownMs: 0,
    requiresWorkspace: false, defaultWorktreeId: null, createdAt: now, updatedAt: now,
    rootNode: { kind: 'agent_step', id: 'draw', title: 'Draw', botTarget: 'kim', promptTemplate: 'Draw' }
  } as never)
  const started = Promise.withResolvers<string>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only how a step's chat is opened is replaced.
  const { deps } = c.pipelines.engine as unknown as { deps: { executeAgentStep: (...args: never[]) => Promise<StepDriverOutcome> } }
  deps.executeAgentStep = async (ctx: { signal: AbortSignal }, _node: unknown, stepExecId: string) => {
    const session = await c.openChat(c.bot('kim'))
    await c.pipelines.store().updateStepExecutionStatus(stepExecId, ['submitted', 'working'], { sessionId: session, botId: 'kim' })
    await c.say(c.bot('kim'), session, c.works(file), pipelineStepSource('Flyers'))
    started.resolve(session)
    return new Promise((_, reject) =>
      ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    )
  }
  const run = await c.pipelines.engine.startRun({
    pipelineId: 'flyers', triggerKind, provenance: 'owner', actsForOwner: true, initiatedByBotId: 'nora',
    ...(chat ? { originSessionId: chat } : {})
  })
  const endedFirst = c.pipelines.engine.waitForRun(run.runId).then((ended) => {
    throw new Error(`The run ended before its step began: ${ended?.status} ${ended?.errorMessage}`)
  })
  return { run, stepChat: await Promise.race([started.promise, endedFirst]) }
}
