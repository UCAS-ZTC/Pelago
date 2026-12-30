// Contract types for handed-over work post-restart classification.

import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionResumeWork } from '../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoPipelineStepExecution } from '../../shared/ztc-bots/pelago-pipeline-contract'
import type { BotRequestOutcome } from '../runtime/orchestration/db/bot-requests/bot-request-outcomes'
import type { BotRequestPurpose } from './bot-request-policy'

export type HandedWorkRestartCandidateInput = {
  sessionId: string
  work: AgentSessionResumeWork
}

export type HandedWorkUsageLimitLookup = 'none' | 'waiting' | 'unreadable'

export type HandedWorkPipelineLookup =
  | { kind: 'found'; step: Pick<PelagoPipelineStepExecution, 'stepExecId' | 'runId' | 'status'> }
  | { kind: 'none' }
  | { kind: 'unreadable' }

export type HandedWorkDelegationLookup =
  | {
      kind: 'found'
      record: Pick<
        PelagoDelegationRecord,
        'delegationId' | 'assigneeBotId' | 'status' | 'revisionCount'
      >
    }
  | { kind: 'none' }
  | { kind: 'unreadable' }

export type HandedWorkInterruptedTurnRead =
  | {
      kind: 'read'
      messages: readonly AgentJournalRenderItem[]
      submissions: readonly AgentJournalSubmission[]
    }
  | { kind: 'missing' }
  | { kind: 'unreadable' }

export type HandedWorkBotRequestLookup =
  | {
      kind: 'found'
      purpose: BotRequestPurpose
      toBotId: string
      outcome: BotRequestOutcome | null
    }
  | { kind: 'none' }
  | { kind: 'unreadable' }

export type HandedWorkColleagueAnswerLookup =
  | { kind: 'answer'; requestId: string }
  | { kind: 'none' }
  | { kind: 'unreadable' }

export type HandedWorkRestartClassifierDeps = {
  botsEnabled: () => boolean
  getSessionRecord: (
    sessionId: string
  ) => Pick<AgentSessionRecord, 'provider' | 'location' | 'personaBotId'> | null
  listBots: () => readonly Pick<Bot, 'id' | 'folderWorkspaceId' | 'paused'>[]
  readUsageLimitWait: (sessionId: string) => Promise<HandedWorkUsageLimitLookup>
  findLatestPipelineStepBySession: (sessionId: string) => Promise<HandedWorkPipelineLookup>
  findLatestDelegationForSession: (sessionId: string) => Promise<HandedWorkDelegationLookup>
  readInterruptedTurn: (
    sessionId: string,
    work: AgentSessionResumeWork
  ) => Promise<HandedWorkInterruptedTurnRead>
  readBotRequestState: (messageId: string) => HandedWorkBotRequestLookup
  readColleagueAnswerMessage: (messageId: string) => HandedWorkColleagueAnswerLookup
}

export type HandedWorkRestartDecision =
  | {
      kind: 'handed-work'
      workKind: 'delegation' | 'colleague-request' | 'colleague-answer' | 'delegation-update'
      workKey: string
    }
  | {
      /** Must never auto-resume even when the global restart-resume preference is turned on. */
      kind: 'forbidden'
      reason:
        | 'session-deleted'
        | 'bot-paused'
        | 'bot-deleted'
        | 'usage-limit-waiting'
        | 'usage-limit-unreadable'
        | 'pipeline-step-managed-by-engine'
        | 'pipeline-record-unreadable'
        | 'delegation-settled-or-canceled'
        | 'delegation-record-unreadable'
        | 'delegation-bot-mismatch'
    }
  | {
      /** Leave for manual owner resume when the global setting is off. */
      kind: 'manual-only'
      reason:
        | 'bots-disabled'
        | 'not-bot-chat'
        | 'already-restart-continuation'
        | 'owner-typed-turn'
        | 'automation-run'
        | 'external-connector-turn'
        | 'bot-request-already-settled'
        | 'orchestration-record-unreadable'
        | 'journal-unreadable'
        | 'turn-opener-missing'
        | 'unattributed-turn'
    }
