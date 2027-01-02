// Shared dependency types for PelagoDelegationSupervisor.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type {
  PelagoDelegationNotifyPolicy,
  PelagoDelegationRecord
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoDelegationGrantScope,
  PelagoGovernancePolicy
} from '../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoColleagueAskNotice } from '../../../shared/ztc-bots/pelago-colleague-ask-row'
import type { WorkRecordRequest } from '../pelago-claims/claims-check'
import type { WorkRecord } from '../pelago-claims/claims-record'
import type { ToolsAskedFor, ToolsNotThere } from '../pelago-claims/claims-tools-not-there'
import type { readChatTurn } from './pelago-delegation-chat-turn'
import type { DelegationSessionRouteBinding } from './pelago-delegation-routing'
import type { IssuerSharedFileReadScope } from './pelago-delegation-shared-files'
import type { MatterStopPorts } from './pelago-matter-stop-types'
import type { PelagoOrgRemote } from './pelago-org-ops'
import type { OwnerTurn } from './pelago-owner-turn-record'
import type { OwnerWords } from './pelago-owner-words-of-turn'
import type { TasksToResume } from './pelago-tasks-to-resume'

export type PelagoDelegationDispatchInput = {
  issuerBot: Bot | null
  issuerSessionId?: string | null
  toBot: string
  title: string
  body: string
  acceptanceCriteria?: string
  batchId?: string
  expectedCount?: number
  parentDelegationId?: string
  /** Tasks this one builds on, by id or title: it begins with their result as soon as they are handed in. */
  after?: readonly string[]
  notifyPolicy?: PelagoDelegationNotifyPolicy
  grantScopes?: readonly PelagoDelegationGrantScope[]
  timeoutMinutes?: number
  maxRevisions?: number
  tier?: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  taskKind?: 'delegation_code' | 'delegation_general'
  sharedFiles?: readonly string[]
  readonlyAllowedFiles?: readonly string[]
}

export type ActivePipelineStepContext = {
  runId: string
  stepExecId: string
  nodeTitle: string
  pipelineName: string
  initiatedByBotId: string | null
  ownerSessionId?: string | null
}

export type PelagoSupervisorDeps = {
  store: () => PelagoOrgRemote
  listBots: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  readPolicy: () => Promise<{ policy: PelagoGovernancePolicy; defaultTimeoutMinutes: number }>
  startSubordinateSession: (
    bot: Bot,
    prompt: string,
    route?: DelegationSessionRouteBinding | null
  ) => Promise<string>
  resolveDelegationRoute?: (
    target: Bot,
    input: {
      taskKind?: 'delegation_code' | 'delegation_general'
      tier?: PelagoRoutableTier
      specialty?: PelagoModelSpecialty
      title: string
      body: string
    }
  ) => Promise<DelegationSessionRouteBinding | null>
  resolveDelegationRetry?: (
    target: Bot,
    record: PelagoDelegationRecord,
    errorText: string
  ) => Promise<DelegationSessionRouteBinding | null>
  withdrawQueuedDelegationWakes?: (
    bot: Bot,
    sessionId: string | null,
    delegationId: string,
    options?: { keepMessageId?: string }
    /** How many still waited there. */
  ) => Promise<number | void>
  withdrawQueuedBatchInterimWakes?: (
    bot: Bot,
    sessionId: string | null,
    batchId: string
  ) => Promise<void>
  resolveIssuerReadScope?: (
    issuerBot: Bot,
    issuerSessionId?: string | null,
    readonlyAllowedFiles?: readonly string[]
  ) => Promise<IssuerSharedFileReadScope | null>
  sendToBotSession: (
    bot: Bot,
    sessionId: string | null,
    prompt: string,
    routing?: {
      taskKind?: 'report_upward' | 'delegation_code' | 'delegation_general'
      messageId?: string
      delivery?: 'queue' | 'now'
      readExternalContent?: boolean
    }
  ) => Promise<string | void>
  deliverWorkMessage?: (
    bot: Bot,
    sessionId: string | null,
    prompt: string,
    routing?: {
      taskKind?: 'report_upward' | 'delegation_code' | 'delegation_general'
      messageId?: string
      delivery?: 'queue' | 'now'
      readExternalContent?: boolean
      source?: string
    }
  ) => Promise<{ sessionId: string; delivered: boolean }>
  /** What the owner said in the turn this chat is in now, word for word; null when it is not the owner's turn. */
  ownerWordsOfTurn?: (sessionId: string) => Promise<OwnerWords | null>
  hasSession?: (sessionId: string) => boolean
  isTurnRunning?: (sessionId: string) => boolean
  /** Its turn stands still until a person answers something in the chat. */
  isTurnWaiting?: (sessionId: string) => boolean
  /** What the owner wrote in a turn that has ended, and what was done after it; null when it was not the owner's. */
  readOwnerTurn?: (sessionId: string, turnId?: string) => Promise<OwnerTurn | null>
  /** The turn a report comes from, by the chat record; see `pelago-delegation-chat-turn.ts`. */
  readChatTurn?: typeof readChatTurn
  findActivePipelineStepBySession?: (
    sessionId: string
  ) => Promise<ActivePipelineStepContext | null>
  isPipelineRunActive?: (runId: string) => Promise<boolean>
  isScheduledAutomationSession?: (sessionId: string) => boolean
  checkBlockedApprovalForQuestion?: (input: {
    bot: Bot
    sessionId: string
    question: string
  }) => Promise<{ blocked: true; kind: 'skip-step' | 'use-tool'; what: string; message: string } | null>
  /** What the company has written down on a question, for the one about to ask it; null when it goes out. */
  notesInsteadOfAsking?: (input: {
    bot: Bot
    sessionId: string
    question: string
  }) => Promise<string | null>
  /** The same for the one who is asked. */
  notesForAnswer?: (input: { bot: Bot; sessionId: string | null; question: string }) => Promise<string | null>
  notifyOwnerQuestion?: (question: PelagoDelegationQuestionRecord) => Promise<void>
  cancelSessionTurn?: (sessionId: string, delegationId?: string) => Promise<void>
  /** How a stopped matter reaches its chats, programs, runs, sheets, requests and reminders. Absent: only turns end. */
  matterStop?: MatterStopPorts
  hasActiveWorkersForSession: (sessionId: string) => boolean
  /** Open colleague questions or peer handoffs sent from `sessionId` still awaiting a reply. */
  hasOpenPeerRequestsForSession?: (sessionId: string) => boolean
  emitEvent: (input: {
    type: string
    source: string
    subject?: string
    actorBotId?: string
    payload?: Record<string, unknown>
    result?: Record<string, unknown>
  }) => Promise<unknown>
  notifyChanged: () => void
  /** How long a part that came in waits for the other parts before the manager looks at it alone. */
  interimGatherMs?: number
  now?: () => number
  botsRoot?: string | null
  sweepExpiredPeerHandoffSharedFiles?: (now: number) => Promise<number>
  collectVaultSecrets?: () => Promise<readonly string[]>
  collectCodeDelivery?: (
    sessionId: string,
    vaultSecrets: readonly string[],
    options?: { sinceAt?: number }
  ) => Promise<PelagoCodeDeliverySummary | null>
  collectCodeDeliveries?: (
    sessionId: string,
    vaultSecrets: readonly string[],
    options?: { sinceAt?: number }
  ) => Promise<PelagoCodeDeliverySummary[]>
  /** Collects file paths written directly in the subordinate's own session journal. */
  collectSessionWrittenFiles?: (sessionId: string) => Promise<readonly string[]>
  /** What the chats of a task show of the work done; null when they cannot be read. Absent: results are not compared. */
  readWorkRecord?: (request: WorkRecordRequest) => Promise<WorkRecord | null>
  /** Connected tools the task asked for that were not there while it was done. */
  toolsNotThere?: (input: ToolsAskedFor) => Promise<ToolsNotThere>
  trackDeliveryPullRequests?: (input: {
    text?: string
    deliveries: readonly PelagoCodeDeliverySummary[]
    botId?: string
    sessionId?: string
  }) => Promise<PelagoCodeDeliverySummary[]>
  untrackSessionPullRequests?: (sessionId: string) => void
  getArtifactSummaries?: (
    artifactIds: readonly string[]
  ) => Promise<readonly PelagoVerifiedArtifactSummary[]>
  /** Tasks whose work the end of the app cut off and that wait for the owner to have it resumed. */
  readTasksToResume?: () => Promise<TasksToResume>
  syncDelegationBriefingCard?: (delegation: PelagoDelegationRecord) => Promise<void>
  /** Writes a wordless colleague-ask marker in the issuing chat's current turn for reply pairing. */
  recordColleagueAsk?: (sessionId: string, notice: PelagoColleagueAskNotice) => Promise<unknown> | void
  /** Ensures the single delegation watchdog timer is armed (e.g. when work enters `submitted`). */
  armWatchdog?: () => void
  /** True when the superior is actively working on this delegation's chat/session right now. */
  isSuperiorBusyWithDelegation?: (
    superiorBot: Bot,
    sessionId: string | null,
    delegation: PelagoDelegationRecord
  ) => Promise<boolean> | boolean
  /** Writes a short human-readable notice into the owner's chat when review escalates to the top. */
  notifyOwnerChat?: (input: {
    sessionId: string | null
    delegation: PelagoDelegationRecord
    assigneeName: string
    superiorName: string
    superiorUnavailable: boolean
    deliverablePaths: readonly string[]
    text: string
  }) => Promise<void>
}
