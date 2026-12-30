// Input and patch types for PelagoOrgStore operations.
import type {
  PelagoDelegationNotifyPolicy,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoDelegationGrantScope } from '../../../shared/ztc-bots/pelago-org-schema'

export type PelagoAuditAppendInput = {
  actorKind: 'owner' | 'bot'
  actorBotId?: string | null
  actorBotName?: string | null
  authorizedByBotId?: string | null
  delegationId?: string | null
  action: PelagoGovernanceAction
  targetId: string
  summary: string
  reason?: string | null
  beforeJson?: string | null
  afterJson?: string | null
}

export type PelagoProposalCreateInput = {
  proposalId?: string
  actorBotId: string
  actorBotName: string
  authorizedByBotId?: string | null
  delegationId?: string | null
  action: PelagoGovernanceAction
  targetId: string
  summary: string
  reason?: string | null
  payloadJson: string
  /** The manager who is asked; absent means the owner. */
  approverBotId?: string | null
}

export type PelagoDelegationCreateInput = {
  batchId?: string | null
  expectedCount?: number | null
  parentDelegationId?: string | null
  issuerBotId?: string | null
  issuerSessionId?: string | null
  assigneeBotId: string
  assigneeSessionId?: string | null
  title: string
  body: string
  acceptanceCriteria?: string | null
  notifyPolicy?: PelagoDelegationNotifyPolicy
  grantScopes?: readonly PelagoDelegationGrantScope[]
  depth?: number
  maxRevisions?: number
  timeoutMs?: number
  routingJson?: string | null
  sharedFilesJson?: string | null
}

export type PelagoDelegationUpdatePatch = Partial<{
  assigneeSessionId: string | null
  status: PelagoDelegationStatus
  autoCaptured: boolean
  revisionCount: number
  stallNotifiedAt: number | null
  summary: string | null
  resultJson: string | null
  lastError: string | null
  feedback: string | null
  routingJson: string | null
  revisionHistoryJson: string | null
  reviewWatchJson: string | null
  sharedFilesJson: string | null
  sharedFilesCleanedAt: number | null
  interimNotifiedRevision: number | null
  lastActivityAt: number
  settledAt: number | null
  revisionStartedAt: number | null
  progressNote: string | null
  progressUpdatedAt: number | null
  waitingPausedMs: number
  waitingStartedAt: number | null
}>
