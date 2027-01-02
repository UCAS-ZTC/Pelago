// Real-SQLite, real-supervisor, real-filesystem test fixture for whole-job teamwork verification.
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { AgentSessionAttentionEdge } from '../../../shared/agent-session/view/agent-session-attention'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  isCoordinatorOnlyChatNews,
  isSuperiorDelegationPrompt
} from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { pelagoPromptWords } from '../../../shared/ztc-bots/pelago-prompt-words'
import {
  type DELEGATION_DISPATCH_SOURCE,
  DELEGATION_UPDATE_SOURCE,
  pelagoWorkNotice,
  pelagoWorkNoticeText,
  pelagoWorkReportLine
} from '../../../shared/ztc-bots/pelago-work-notice'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const BASE_COMPLETION = {
  scope: {
    executionHostId: 'local' as const,
    wslDistro: null,
    workspaceId: 'ws-whole-job',
    workspaceKind: 'folder' as const
  },
  sessionId: 'sess-whole-job',
  turnId: 'turn-1',
  outcome: 'success' as const,
  completedAt: 1_000
}

export const DONE_EDGE: AgentSessionAttentionEdge = {
  type: 'completion',
  completion: BASE_COMPLETION
}

export const AWAITING_USER_EDGE: AgentSessionAttentionEdge = {
  type: 'completion',
  completion: { ...BASE_COMPLETION, awaitingUser: true }
}

export const HOST_OP_ID_RE = /^\d{13}-[0-9a-f]{32}$/

export type RecordedWake = {
  botId: string
  sessionId: string | null
  prompt: string
  messageId?: string
  countsAsOwnerNews: boolean
}

export type RecordedDispatchStart = {
  botId: string
  sessionId: string
  prompt: string
  countsAsOwnerNews: boolean
}

export type RecordedOwnerNote = {
  sessionId: string | null
  delegationId: string
  text: string
  unavailable: boolean
}

export function makeTeamBot(
  id: string,
  name: string,
  org: Bot['org'],
  options?: { agent?: BotAgent; paused?: boolean; folder?: string }
): Bot {
  return {
    id,
    name,
    hostId: 'local',
    description: name,
    agent: options?.agent ?? 'pelago-direct',
    folder: options?.folder ?? id,
    folderWorkspaceId: `fw-${id}`,
    avatar: null,
    chatSessionId: `home-${id}`,
    paused: options?.paused ?? false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1_000,
    updatedAt: 1_000
  }
}

export function makeTeamDept(
  deptId: string,
  name: string,
  headBotId: string | null
): PelagoDepartmentRecord {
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
    createdAt: 1_000,
    updatedAt: 1_000
  }
}

export function inspectWakeUiState(
  prompt: string,
  source: typeof DELEGATION_UPDATE_SOURCE | typeof DELEGATION_DISPATCH_SOURCE = DELEGATION_UPDATE_SOURCE
) {
  const body = { blocks: [{ type: 'text' as const, text: prompt }], memorySource: source }
  const notice = pelagoWorkNotice(body)
  return {
    kind: notice?.mark.kind ?? null,
    senders: notice?.senders.map((s) => s.name ?? '') ?? [],
    openedText: notice ? pelagoWorkNoticeText(body.blocks, notice.mark) : undefined,
    reportLine: pelagoWorkReportLine(body),
    isSuperiorPrompt: isSuperiorDelegationPrompt(prompt),
    countsAsOwnerNews: !isCoordinatorOnlyChatNews(DONE_EDGE, 'done', () => undefined, prompt),
    countsAsOwnerNewsWhenAsking: !isCoordinatorOnlyChatNews(
      AWAITING_USER_EDGE,
      'done',
      () => undefined,
      prompt
    ),
    promptWords: pelagoPromptWords(prompt.replace(/\s+/g, ' '))
  }
}

export async function createWholeJobHarness(options?: {
  bots?: Bot[]
  departments?: PelagoDepartmentRecord[]
  initialNow?: number
  agent?: BotAgent
  deps?: Partial<PelagoSupervisorDeps>
}) {
  const root = await mkdtemp(join(tmpdir(), 'pelago-whole-job-'))
  const botsRoot = join(root, '.orca', 'bots')
  const agent = options?.agent ?? 'pelago-direct'

  const bots: Bot[] = options?.bots
    ? [...options.bots]
    : [
        makeTeamBot('chief', '幕僚长', { role: 'chief', title: 'Chief of Staff', managerBotId: null }, { agent }),
        makeTeamBot('lead', '业务主管', { role: 'lead', title: 'Ops Lead', departmentId: 'dept-ops', managerBotId: 'chief' }, { agent }),
        makeTeamBot('emp1', '员工甲', { role: 'member', title: 'Analyst', departmentId: 'dept-ops', managerBotId: 'lead' }, { agent }),
        makeTeamBot('emp2', '员工乙', { role: 'member', title: 'Writer', departmentId: 'dept-ops', managerBotId: 'lead' }, { agent })
      ]
  const departments: PelagoDepartmentRecord[] = options?.departments
    ? [...options.departments]
    : [makeTeamDept('dept-ops', '业务部', 'lead')]

  for (const bot of bots) {
    await mkdir(join(botsRoot, bot.folder), { recursive: true })
  }

  const dbPath = join(root, 'pelago-org.sqlite')
  let store = PelagoOrgStore.open(dbPath)
  let clock = options?.initialNow ?? Date.UTC(2026, 11, 29, 10, 0, 0)
  let sessionSeq = 1
  const busyBots = new Set<string>()
  const woken: RecordedWake[] = []
  const started: RecordedDispatchStart[] = []
  const canceledSessions: string[] = []
  const withdrawnBatches: string[] = []
  const withdrawnDelegations: string[] = []
  const ownerNotes: RecordedOwnerNote[] = []
  const trackedPrCalls: string[] = []
  const events: { type: string; subject?: string; payload?: Record<string, unknown> }[] = []
  let failNextSend: Error | null = null

  const buildDeps = (): PelagoSupervisorDeps => ({
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => bots,
    listDepartments: async () => departments,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    botsRoot,
    resolveIssuerReadScope: async (issuerBot) => ({
      launchDirectory: join(botsRoot, issuerBot.folder),
      actsForOwner: true,
      readonlyAllowedDirs: [botsRoot],
      writableAllowedDirs: []
    }),
    startSubordinateSession: async (bot, prompt) => {
      const sid = `sess-${bot.id}-${sessionSeq++}`
      started.push({
        botId: bot.id,
        sessionId: sid,
        prompt,
        countsAsOwnerNews: !isCoordinatorOnlyChatNews(DONE_EDGE, 'done', () => undefined, prompt)
      })
      return sid
    },
    sendToBotSession: async (bot, sessionId, prompt, routing) => {
      if (failNextSend) {
        const err = failNextSend
        failNextSend = null
        throw err
      }
      woken.push({
        botId: bot.id,
        sessionId,
        prompt,
        messageId: routing?.messageId,
        countsAsOwnerNews: !isCoordinatorOnlyChatNews(DONE_EDGE, 'done', () => undefined, prompt)
      })
      return sessionId ?? bot.chatSessionId ?? `home-${bot.id}`
    },
    cancelSessionTurn: async (sessionId) => { canceledSessions.push(sessionId) },
    withdrawQueuedBatchInterimWakes: async (_bot, _sid, batchId) => { withdrawnBatches.push(batchId) },
    withdrawQueuedDelegationWakes: async (_bot, _sid, delegationId) => { withdrawnDelegations.push(delegationId) },
    isSuperiorBusyWithDelegation: (bot) => busyBots.has(bot.id),
    hasActiveWorkersForSession: () => false,
    notifyOwnerChat: async (input) => {
      ownerNotes.push({
        sessionId: input.sessionId,
        delegationId: input.delegation.delegationId,
        text: input.text,
        unavailable: input.superiorUnavailable
      })
    },
    trackDeliveryPullRequests: async ({ text, deliveries }) => {
      trackedPrCalls.push(text ?? '')
      return [...deliveries]
    },
    emitEvent: async (ev) => { events.push({ type: ev.type, subject: ev.subject, payload: ev.payload }) },
    notifyChanged: () => undefined,
    now: () => clock,
    ...options?.deps
  })

  let supervisor = new PelagoDelegationSupervisor(buildDeps())
  return {
    root, botsRoot, dbPath, bots, departments, woken, started, canceledSessions,
    withdrawnBatches, withdrawnDelegations, ownerNotes, trackedPrCalls, events,
    getStore: () => store,
    getSupervisor: () => supervisor,
    botHome: (bot: Bot) => join(botsRoot, bot.folder),
    now: () => clock,
    setNow: (ms: number) => { clock = ms },
    advanceMs: (ms: number) => { clock += ms },
    setBusy: (botId: string, busy: boolean) => {
      if (busy) { busyBots.add(botId) } else { busyBots.delete(botId) }
    },
    failNextSendWith: (err: Error) => { failNextSend = err },
    reopen: () => {
      store.dispose()
      store = PelagoOrgStore.open(dbPath)
      supervisor = new PelagoDelegationSupervisor(buildDeps())
    },
    dispose: async () => {
      store.dispose()
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
