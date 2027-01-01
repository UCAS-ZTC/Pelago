// A company whose accounts run out of quota for real: engines that are processes of their own and say so the way
// Antigravity and Codex do, and Pelago Direct on two model services. The chat host, the hooks of the app, the choice of
// the next model, the company's database and the workflow engine are the app's own. Made up is only how a chat is opened.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import type { PelagoModelPolicy } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { DELEGATION_DISPATCH_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-host-singleton'
import { ModelFabricInProcessError } from '../../model-fabric/model-fabric-inprocess-body'
import { buildStreamEndEvent } from '../../model-fabric/model-fabric-sse-usage'
import { makeTestBot } from '../bot.test-fixture'
import { runtimeBotChats } from '../bot-chat-session'
import {
  eventually,
  openFinishedJobCompany,
  type StandInAgent
} from '../bot-finished-job-chats.test-fixture'
import type { BotRunFields } from '../bot-run-message-body'
import { PelagoOrgHost } from '../pelago-org/pelago-org-host'
import type { PelagoSupervisorDeps } from '../pelago-org/pelago-delegation-supervisor-types'
import { clearStoppedTaskChatsForTests } from '../pelago-org/pelago-stopped-task-chats'
import { inProcessPelagoPipelines } from '../pelago-pipelines/pelago-pipelines-ops'
import { PelagoPipelinesHost } from '../pelago-pipelines/pelago-pipelines-host'
import { PelagoPipelinesStore } from '../pelago-pipelines/pelago-pipelines-store'
import { ZtcEventsHost } from '../ztc-events/ztc-event-runtime-wiring'
import { resetQuotaAfterTurnForTest } from './pelago-quota-after-turn'
import { resetQuotaFailoverForTest } from './pelago-quota-failover'

export { eventually }
export const ENGINES: readonly (readonly [string, StandInAgent])[] = [
  ['Antigravity', 'antigravity'],
  ['Codex', 'codex'],
  ['Pelago Direct', 'pelago-direct']
]
const NO_USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }
/** The service an employee on Pelago Direct starts with, and the one that may take over from every account. */
const FIRST: ModelFabricSelection = { providerId: 'first-service', modelId: 'model-one' }
export const NEXT: ModelFabricSelection = { providerId: 'next-service', modelId: 'model-two' }

export type ModelCall = { providerId: string; modelId: string; text: string }

async function openServices(
  empty: ReadonlySet<string>,
  services: readonly ModelFabricSelection[]
): Promise<ModelCall[]> {
  const service = getHostModelFabricService()
  const calls: ModelCall[] = []
  for (const { providerId, modelId } of services) {
    await service.store.upsertProvider({
      id: providerId, label: providerId, presetId: 'openai', protocol: 'openai-chat', baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer', enabled: true, models: [{ id: modelId, enabled: true, tier: 'balanced' }]
    })
    await service.store.addProviderKey(providerId, { label: 'k', secret: ['sk', 'stand', 'in'].join('-'), enabled: true })
  }
  vi.spyOn(service, 'streamIr').mockImplementation(async (meta, ir) => {
    const { providerId, modelId } = meta.selection ?? FIRST
    const last = ir.messages.at(-1)
    const text = last?.parts.map((part) => (part.kind === 'text' ? part.text : '')).join('\n') ?? ''
    if (text) {
      calls.push({ providerId, modelId, text })
    }
    // The command is asked for once; with its answer the order is no longer the last message.
    const command = providerId === FIRST.providerId && /\[\[runs ([^\]]+)\]\]/.exec(text)?.[1]
    if (command) {
      return answer(providerId, modelId, { command })
    }
    if (empty.has(providerId)) {
      throw new ModelFabricInProcessError('[HTTP 429] You exceeded your current quota.', 429, providerId)
    }
    return answer(providerId, modelId, {})
  })
  // A plain call, as a step without tools makes it.
  vi.spyOn(service, 'completeIrText').mockImplementation(async (meta) => {
    const { providerId, modelId } = meta.selection ?? FIRST
    if (empty.has(providerId)) {
      throw new ModelFabricInProcessError('[HTTP 429] You exceeded your current quota.', 429, providerId)
    }
    return { text: `done by ${modelId}`, providerId, modelId, usage: NO_USAGE } as never
  })
  return calls
}

function answer(providerId: string, modelId: string, { command }: { command?: string }) {
  return {
    providerId,
    modelId,
    protocol: 'openai-chat' as const,
    events: (async function* () {
      if (command) {
        yield { kind: 'block_start', blockKey: 't', blockKind: 'tool_call', callId: 'call_1', name: 'run_shell' } as const
        yield { kind: 'block_delta', blockKey: 't', deltaType: 'tool_args', text: JSON.stringify({ command }) } as never
        yield { kind: 'block_stop', blockKey: 't' } as const
        yield buildStreamEndEvent('tool_use', NO_USAGE, 0)
        return
      }
      yield { kind: 'block_start', blockKey: 'a', blockKind: 'text' } as const
      yield { kind: 'block_delta', blockKey: 'a', deltaType: 'text', text: `done by ${modelId}` } as const
      yield { kind: 'block_stop', blockKey: 'a' } as const
      yield buildStreamEndEvent('end_turn', NO_USAGE, 0)
    })(),
    getUsage: () => NO_USAGE
  }
}

export async function openQuotaCompany(
  agent: StandInAgent,
  options: {
    policy?: PelagoModelPolicy
    /** False: the employee's own account is all there is. */
    hasNext?: boolean
  } = {}
) {
  const worker = makeTestBot({
    id: 'kim',
    name: 'Kim',
    folderWorkspaceId: 'fw-kim',
    agent,
    chatSessionId: null,
    org: { role: 'member', managerBotId: 'chief' },
    // Programs that happen to be installed where the tests run are not part of this company.
    modelPolicy: { allowedAgents: ['pelago-direct', agent], ...options.policy },
    ...(agent === 'pelago-direct' ? { modelFabric: FIRST } : {})
  })
  const c = await openFinishedJobCompany({
    isRealTime: true,
    employees: [worker],
    hostHooks: (runtime) => ({
      onRequestFailure: (failure) => runtime['botSessions'].requestFailed(failure)
    })
  })
  // As the app's host is put together (`structured-agent-session-host-assembly.ts`).
  const unsubscribe = c.host.subscribeTurnCompletions({
    id: 'host-turn-context',
    emit: (event) => {
      if (event.type === 'completion' && event.completion.reason !== 'reset') {
        const { sessionId, turnId, outcome } = event.completion
        c.runtime['botSessions'].turnEnded(sessionId, turnId, { outcome })
      }
    }
  })
  const { runtime } = c
  const empty = new Set<string>()
  const calls = await openServices(empty, [
    ...(agent === 'pelago-direct' ? [FIRST] : []),
    ...(options.hasNext === false ? [] : [NEXT])
  ])
  const pipelineStore = PelagoPipelinesStore.open(join(c.folder, 'bot-pipelines.sqlite'))
  const pipelines = new PelagoPipelinesHost({
    db: { pipelines: () => inProcessPelagoPipelines(() => pipelineStore) },
    runtime: () => runtime,
    notify: () => {}
  })
  const org = new PelagoOrgHost({ db: { org: () => c.orgRemote }, runtime: () => runtime, notify: () => {} })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the event store answers from a worker thread only the built app has; what it does with an ended turn is its own code.
  const events = Object.assign(Object.create(ZtcEventsHost.prototype), {
    engine: { takeExplicitReturn: () => null },
    deps: { runtime: () => runtime },
    emitPassiveEvent: () => {}
  }) as ZtcEventsHost
  Object.defineProperties(runtime, {
    ensureStructuredAgentSessionHost: { value: async () => {} },
    resolveStructuredAgentAccountHome: {
      value: async () => ({ variable: 'PELAGO_DIRECT_HOME', path: c.folder })
    },
    pelagoPipelines: { value: pipelines },
    pelagoOrg: { configurable: true, value: org },
    ztcEvents: { value: events }
  })
  const openChat = async (): Promise<string> => c.openChat(worker)
  const send = (chat: string, text: string, run?: BotRunFields) =>
    runtimeBotChats(runtime).sendToSession(worker.id, chat, text, run)
  const chatsOfTasks: string[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only how a chat is opened is replaced; the rest is the app's own.
  const { deps } = org.supervisor as unknown as { deps: PelagoSupervisorDeps }
  deps.startSubordinateSession = async (_bot, prompt) => {
    const chat = await openChat()
    chatsOfTasks.push(chat)
    // The app writes the chat down first too: a turn can end before the hand-out returns.
    void send(chat, prompt, { memorySource: DELEGATION_DISPATCH_SOURCE })
    return chat
  }
  deps.sendToBotSession = async () => undefined
  deps.emitEvent = async () => undefined
  deps.readPolicy = async () => ({ policy: 'autonomous', defaultTimeoutMinutes: 30 })
  org.store()

  const isEmpty = (account: string) => writeFileSync(join(c.folder, `no-quota-${account}`), '')
  const asked = (service: string | undefined): string[] => [
    ...calls.flatMap((call) => (call.providerId === service ? [call.text] : [])),
    ...c.engineNotes().flatMap((note) => (note.event === 'prompt' && note.service === service ? [note.text ?? ''] : []))
  ]
  return {
    ...c,
    worker, calls, org, pipelines, openChat, send, chatsOfTasks,
    runOut: () => {
      empty.add(FIRST.providerId)
      isEmpty(agent === 'codex' ? 'app-server' : 'acp')
    },
    nextRunsOutToo: () => {
      empty.add(NEXT.providerId)
      isEmpty(NEXT.providerId)
    },
    /** What the employee was asked on the account it started with. */
    askedFirst: (): string[] => asked(agent === 'pelago-direct' ? FIRST.providerId : undefined),
    askedNext: (): string[] => asked(NEXT.providerId),
    handOut: (title: string) =>
      org.supervisor.dispatch({
        issuerBot: c.bots[0]!,
        issuerSessionId: null,
        toBot: 'kim',
        title,
        body: title
      }),
    task: (id: string) => c.orgStore.getDelegation(id)!,
    rows: async (chat: string) => {
      const page = await c.host.history({ sessionId: chat, direction: 'tail' })
      return page.ok ? page.page.items : []
    },
    notices: async (chat: string): Promise<string[]> => {
      const page = await c.host.history({ sessionId: chat, direction: 'tail' })
      return (page.ok ? page.page.items : []).flatMap(({ body, itemId }) =>
        body.kind === 'status' && itemId.includes('pelago-failover') ? [body.text ?? ''] : []
      )
    },
    atRest: (chat: string) =>
      eventually(async () => {
        expect(c.host.publishedWork(chat)?.working ?? false).toBe(false)
        expect(c.host.collaboratorsForTests().runtimeState.hasDeliveryWork(chat)).toBe(false)
      }),
    close: async () => {
      unsubscribe()
      org.dispose()
      resetQuotaFailoverForTest()
      resetQuotaAfterTurnForTest()
      clearStoppedTaskChatsForTests()
      const { store } = getHostModelFabricService()
      for (const { providerId } of [FIRST, NEXT]) {
        await store.deleteProvider(providerId).catch(() => undefined)
      }
      await c.dispose()
      pipelineStore.dispose()
      vi.restoreAllMocks()
    }
  }
}
export type QuotaCompany = Awaited<ReturnType<typeof openQuotaCompany>>
