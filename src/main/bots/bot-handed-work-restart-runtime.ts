// Runtime wiring for handed-over work post-restart auto-resume: readiness barrier, DB/journal readers, and UI hooks.

import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentSessionResumeWork } from '../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { journalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { readSavedUsageLimitCut } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import type { HandedWorkLaunchContinuationDeps } from '../runtime/agent-session/lifecycle/structured-agent-session-launch-handed-work'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { pruneUpdateQuitRecoverySnapshot } from '../runtime/recovery/update-quit-recovery-snapshot'
import { areHostBotsEnabled } from './bot-team-policy'
import {
  classifyHandedWorkRestartCandidate,
  type HandedWorkBotRequestLookup,
  type HandedWorkColleagueAnswerLookup,
  type HandedWorkInterruptedTurnRead,
  type HandedWorkRestartClassifierDeps,
  type HandedWorkUsageLimitLookup
} from './bot-handed-work-restart-resume'
import { turnMessages } from './bot-turn-messages'
import type { PelagoOrgHost } from './pelago-org/pelago-org-host'
import type { PelagoPipelinesHost } from './pelago-pipelines/pelago-pipelines-host'
import type { BotController } from './bot-controller'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'

/** The list of interrupted work waits for this too, so one part that never gets ready must not hold it back. What
 *  cannot be read by then stays the owner's to continue. */
const READY_WAIT_MS = 20_000

export type HandedWorkRestartRuntime = {
  store: { getSettings?: () => Partial<Pick<GlobalSettings, 'botsEnabled'>> } | null
  bots: Pick<BotController, 'list'>
  pelagoOrg: Pick<PelagoOrgHost, 'whenStartupReconciled' | 'findLatestDelegationForSession'>
  pelagoPipelines: Pick<PelagoPipelinesHost, 'whenStarted' | 'findLatestStepBySession'>
  getExistingOrchestrationDb: () => OrchestrationDb | null
  notifier?: { restartOffersChanged?: () => void } | null
}

async function readUsageLimitWaitFromHost(
  host: StructuredAgentSessionHost,
  sessionId: string
): Promise<HandedWorkUsageLimitLookup> {
  try {
    const [scheduled, savedCut] = await Promise.all([
      host.readUsageLimitContinue(sessionId),
      readSavedUsageLimitCut(host.deps.journalDatabase, sessionId)
    ])
    if (scheduled?.state === 'scheduled' || savedCut !== null) {
      return 'waiting'
    }
    return 'none'
  } catch {
    return 'unreadable'
  }
}

export async function readInterruptedTurnFromJournal(
  host: Pick<StructuredAgentSessionHost, 'deps'>,
  sessionId: string,
  work: AgentSessionResumeWork
): Promise<HandedWorkInterruptedTurnRead> {
  try {
    const epoch = await host.deps.journalDatabase.ensureSessionEpoch(sessionId)
    if (epoch === null) {
      return { kind: 'missing' }
    }
    const reads = journalSqlReads(host.deps.journalDatabase.readers, sessionId)
    if (work.kind === 'submission') {
      const [body, submission] = await Promise.all([
        reads.submissionBody(work.id, { family: true }),
        reads.submission(work.id)
      ])
      if (!body || body.kind !== 'message') {
        return { kind: 'missing' }
      }
      const item: AgentJournalRenderItem = {
        itemId: agentJournalSubmissionKey(work.id),
        revision: 0,
        body,
        sequence: 0,
        observedAt: 0
      }
      return { kind: 'read', messages: [item], submissions: submission ? [submission] : [] }
    }
    const attr = await reads.turnAttribution(work.id, Number.MAX_SAFE_INTEGER)
    let messages: readonly AgentJournalRenderItem[] = attr.messages ?? []
    const submissionsByKey = new Map<string, AgentJournalSubmission>()
    if (messages.length === 0) {
      const win = await reads.operationWindow({ latestTurns: 3, turnShape: true })
      const row = win.snapshot.items.find(
        (item) => item.itemId === work.id || readAgentJournalTurn(item.body)?.turnId === work.id
      )
      if (row) {
        messages = turnMessages(win.snapshot.items, win.snapshot.submissions, [row])[0] ?? []
        for (const sub of win.snapshot.submissions) {
          submissionsByKey.set(sub.clientMessageId, sub)
        }
      }
    }
    if (messages.length === 0) {
      return { kind: 'missing' }
    }
    const accepted = await Promise.all(
      messages.map((item) => reads.acceptedSendOfRow(item.itemId))
    )
    for (const sub of accepted) {
      if (sub) {
        submissionsByKey.set(sub.clientMessageId, sub)
      }
    }
    return { kind: 'read', messages, submissions: [...submissionsByKey.values()] }
  } catch {
    return { kind: 'unreadable' }
  }
}

function parseBotAnswerRequestId(payload: string | null | undefined): string | null {
  if (!payload) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(payload)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'botAnswer' in parsed &&
      'requestId' in parsed &&
      typeof parsed.requestId === 'string' &&
      parsed.requestId.length > 0
    ) {
      return parsed.requestId
    }
    return null
  } catch {
    return null
  }
}

function readOrchestrationDbSafe(
  runtime: Pick<HandedWorkRestartRuntime, 'getExistingOrchestrationDb'>
): { kind: 'ready'; db: OrchestrationDb | null } | { kind: 'unreadable' } {
  try {
    return { kind: 'ready', db: runtime.getExistingOrchestrationDb() }
  } catch {
    return { kind: 'unreadable' }
  }
}

function buildClassifierDeps(
  runtime: HandedWorkRestartRuntime,
  host: StructuredAgentSessionHost
): HandedWorkRestartClassifierDeps {
  return {
    botsEnabled: () => areHostBotsEnabled(runtime.store?.getSettings?.()),
    getSessionRecord: (sessionId) => host.deps.store.getRecord(sessionId),
    listBots: () => runtime.bots.list(),
    readUsageLimitWait: (sessionId) => readUsageLimitWaitFromHost(host, sessionId),
    findLatestPipelineStepBySession: (sessionId) =>
      runtime.pelagoPipelines.findLatestStepBySession(sessionId),
    findLatestDelegationForSession: (sessionId) =>
      runtime.pelagoOrg.findLatestDelegationForSession(sessionId),
    readInterruptedTurn: (sessionId, work) => readInterruptedTurnFromJournal(host, sessionId, work),
    readBotRequestState: (messageId): HandedWorkBotRequestLookup => {
      const read = readOrchestrationDbSafe(runtime)
      if (read.kind === 'unreadable') {
        return { kind: 'unreadable' }
      }
      if (!read.db) {
        return { kind: 'none' }
      }
      try {
        const req = read.db.getBotRequest(messageId)
        if (!req) {
          return { kind: 'none' }
        }
        return {
          kind: 'found',
          purpose: req.purpose,
          toBotId: req.to_bot_id,
          outcome: read.db.getBotRequestOutcome(messageId)
        }
      } catch {
        return { kind: 'unreadable' }
      }
    },
    readColleagueAnswerMessage: (messageId): HandedWorkColleagueAnswerLookup => {
      const read = readOrchestrationDbSafe(runtime)
      if (read.kind === 'unreadable') {
        return { kind: 'unreadable' }
      }
      if (!read.db) {
        return { kind: 'none' }
      }
      try {
        const msg = read.db.getMessageById(messageId)
        const requestId = parseBotAnswerRequestId(msg?.payload)
        if (!requestId) {
          return { kind: 'none' }
        }
        return read.db.getBotRequest(requestId)
          ? { kind: 'answer', requestId }
          : { kind: 'none' }
      } catch {
        return { kind: 'unreadable' }
      }
    }
  }
}

/** Wires startup readiness, record classification, update-snapshot pruning, and failure surfacing for launch continuation. */
export function createRuntimeHandedWorkRestartLaunchDeps(
  runtime: HandedWorkRestartRuntime,
  host: StructuredAgentSessionHost
): HandedWorkLaunchContinuationDeps {
  const classifierDeps = buildClassifierDeps(runtime, host)
  return {
    waitUntilReady: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const longEnough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, READY_WAIT_MS)
        timer.unref?.()
      })
      await Promise.race([
        Promise.all([
          runtime.pelagoOrg.whenStartupReconciled().catch(() => undefined),
          runtime.pelagoPipelines.whenStarted().catch(() => undefined),
          getHostModelFabricProviderStore()
            .listProviders()
            .catch(() => undefined)
        ]),
        longEnough
      ])
      clearTimeout(timer)
    },
    classify: async (candidates) => {
      const workKeys = new Map<string, string>()
      const blocked = new Set<string>()
      for (const candidate of candidates) {
        const decision = await classifyHandedWorkRestartCandidate(candidate, classifierDeps)
        if (decision.kind === 'handed-work') {
          workKeys.set(candidate.sessionId, decision.workKey)
        } else if (decision.kind === 'forbidden') {
          blocked.add(candidate.sessionId)
        }
      }
      return { workKeys, blocked }
    },
    pruneUpdateSnapshot: async (sessionIds) => {
      if (sessionIds.length > 0) {
        await pruneUpdateQuitRecoverySnapshot({ sessionIds })
      }
    },
    onFailed: () => {
      runtime.notifier?.restartOffersChanged?.()
    }
  }
}
