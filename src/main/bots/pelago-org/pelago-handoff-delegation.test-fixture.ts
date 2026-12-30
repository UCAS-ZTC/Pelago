// Shared multi-department org fixture for handoff-to-delegation tests across Direct and CLI RPC.
import { vi, type Mock } from 'vitest'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { sendCollabTeammateMessage } from '../../pelago-direct/pelago-direct-collab-teammate-ops'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { createOrchestrationRpcHarness } from '../../runtime/rpc/methods/orchestration/rpc-test-harness'
import {
  caller,
  journals,
  sessionsOf,
  setupBotMail
} from '../../runtime/rpc/methods/orchestration/messaging/bot-recipient.test-fixture'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

export const TEST_UUIDS = {
  chief: '10000000-0000-4000-8000-000000000001',
  opsLead: '10000000-0000-4000-8000-000000000002',
  finLead: '10000000-0000-4000-8000-000000000003',
  opsSub: '10000000-0000-4000-8000-000000000004',
  finSub: '10000000-0000-4000-8000-000000000005',
  pausedSub: '10000000-0000-4000-8000-000000000006',
  noAuthLead: '10000000-0000-4000-8000-000000000007',
  noAuthSub: '10000000-0000-4000-8000-000000000008',
  dup1: '10000000-0000-4000-8000-000000000009',
  dup2: '10000000-0000-4000-8000-000000000010'
} as const

function makeOrgBot(
  id: string,
  name: string,
  chatSessionId: string,
  org: Bot['org'],
  options?: { agent?: BotAgent; paused?: boolean }
): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: options?.agent ?? 'pelago-direct',
    avatar: null,
    chatSessionId,
    paused: options?.paused ?? false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeDept(deptId: string, name: string, headBotId: string | null): PelagoDepartmentRecord {
  return {
    deptId,
    name,
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId,
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1
  }
}

export function createOrgHandoffFixture(
  cleanups: (() => void)[],
  options?: {
    includeDuplicateNames?: boolean
    resolveDelegationRoute?: PelagoSupervisorDeps['resolveDelegationRoute']
  }
) {
  const rpcHarness = createOrchestrationRpcHarness()
  const mail = setupBotMail(rpcHarness)
  const store = PelagoOrgStore.open(':memory:')
  const remote = inProcessPelagoOrg(() => store)

  const chief = makeOrgBot('chief', 'Chief', TEST_UUIDS.chief, { role: 'chief', managerBotId: null })
  const opsLead = makeOrgBot('ops-lead', 'OpsLead', TEST_UUIDS.opsLead, {
    role: 'lead',
    departmentId: 'dept-ops',
    managerBotId: 'chief'
  })
  const finLead = makeOrgBot('fin-lead', 'FinLead', TEST_UUIDS.finLead, {
    role: 'lead',
    departmentId: 'dept-fin',
    managerBotId: 'chief'
  })
  const opsSub = makeOrgBot('ops-sub', 'OpsSub', TEST_UUIDS.opsSub, {
    role: 'member',
    departmentId: 'dept-ops',
    managerBotId: 'ops-lead'
  })
  const finSub = makeOrgBot('fin-sub', 'FinSub', TEST_UUIDS.finSub, {
    role: 'member',
    departmentId: 'dept-fin',
    managerBotId: 'fin-lead'
  })
  const pausedSub = makeOrgBot(
    'paused-sub',
    'PausedSub',
    TEST_UUIDS.pausedSub,
    { role: 'member', departmentId: 'dept-ops', managerBotId: 'ops-lead' },
    { paused: true }
  )
  const noAuthLead = makeOrgBot('no-auth-lead', 'NoAuthLead', TEST_UUIDS.noAuthLead, {
    role: 'lead',
    managerBotId: 'chief',
    authority: { manageSubordinates: false }
  })
  const noAuthSub = makeOrgBot('no-auth-sub', 'NoAuthSub', TEST_UUIDS.noAuthSub, {
    role: 'member',
    managerBotId: 'no-auth-lead'
  })
  const extraBots = options?.includeDuplicateNames
    ? [
        makeOrgBot('dup-1', 'Analyst', TEST_UUIDS.dup1, {
          role: 'member',
          departmentId: 'dept-ops',
          managerBotId: 'ops-lead'
        }),
        makeOrgBot('dup-2', 'Analyst', TEST_UUIDS.dup2, {
          role: 'member',
          departmentId: 'dept-fin',
          managerBotId: 'fin-lead'
        })
      ]
    : []
  const bots = [
    chief,
    opsLead,
    finLead,
    opsSub,
    finSub,
    pausedSub,
    noAuthLead,
    noAuthSub,
    ...extraBots
  ]
  const departments = [
    makeDept('dept-ops', 'Operations', 'ops-lead'),
    makeDept('dept-fin', 'Finance', 'fin-lead')
  ]

  mail.bots.splice(0, mail.bots.length, ...bots)
  for (const key of Object.keys(sessionsOf)) {
    delete sessionsOf[key]
  }
  for (const bot of bots) {
    sessionsOf[bot.id] = [bot.chatSessionId!]
    mail.db.recordBotConversationActsFor(bot.chatSessionId!, { actsFor: [...OWNER_ACTS_FOR] })
    journals[bot.chatSessionId!] = []
  }

  let currentNow = 100_000
  let seq = 100
  const woken: { botId: string; sessionId: string | null; prompt: string; messageId?: string }[] = []
  const started: { botId: string; sessionId: string; prompt: string }[] = []

  const supervisor = new PelagoDelegationSupervisor({
    store: () => remote,
    listBots: () => bots,
    listDepartments: async () => departments,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
    startSubordinateSession: async (bot, prompt) => {
      const sid = `20000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`
      sessionsOf[bot.id] = [...(sessionsOf[bot.id] ?? []), sid]
      mail.db.recordBotConversationActsFor(sid, { actsFor: [...OWNER_ACTS_FOR] })
      journals[sid] = []
      started.push({ botId: bot.id, sessionId: sid, prompt })
      return sid
    },
    resolveDelegationRoute: options?.resolveDelegationRoute,
    sendToBotSession: async (bot, sessionId, prompt, routing) => {
      woken.push({ botId: bot.id, sessionId, prompt, messageId: routing?.messageId })
      return sessionId ?? bot.chatSessionId ?? 'home'
    },
    hasActiveWorkersForSession: () => false,
    hasOpenPeerRequestsForSession: (sessionId) =>
      mail.db.hasOpenBotRequestFrom([`orca_session_id:${sessionId}`], 12),
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    now: () => currentNow
  })

  const armed: Mock = vi.fn()
  Object.defineProperty(mail.runtime, 'pelagoOrg', {
    configurable: true,
    value: {
      store: () => remote,
      supervisor,
      armStallWatchdog: armed,
      listDepartments: async () => departments,
      listDepartmentsCached: () => departments,
      listProposals: async () => []
    }
  })

  const runtime = mail.runtime as OrcaRuntimeService

  const viaDirect = (
    senderBot: Bot,
    sessionId: string,
    input: {
      toBot: string
      kind: 'question' | 'handoff'
      body: string
      subject?: string
      newChat?: boolean
    }
  ) => sendCollabTeammateMessage(runtime, senderBot, { sessionId, initialBotId: senderBot.id }, input)

  const viaCliRpc = (
    sessionId: string,
    input: {
      to: string
      type: 'question' | 'handoff'
      subject: string
      body?: string
      chat?: string
    }
  ) =>
    rpcHarness.call(
      'orchestration.send',
      {
        from: `orca_session_id:${sessionId}`,
        to: input.to,
        type: input.type,
        subject: input.subject,
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.chat !== undefined ? { chat: input.chat } : {})
      },
      { runtime, orchestrationCaller: caller(sessionId) }
    )

  cleanups.push(() => {
    store.dispose()
    rpcHarness.cleanup()
  })

  return {
    db: mail.db,
    runtime,
    store,
    supervisor,
    bots,
    departments,
    chief,
    opsLead,
    finLead,
    opsSub,
    finSub,
    pausedSub,
    noAuthLead,
    noAuthSub,
    woken,
    started,
    armed,
    viaDirect,
    viaCliRpc,
    setNow: (ms: number) => {
      currentNow = ms
    }
  }
}
