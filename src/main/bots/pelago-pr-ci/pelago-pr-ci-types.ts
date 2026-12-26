// Shared types for Pelago deterministic PR lifecycle state machine, gh client, and supervisor.
import type { PelagoCodeDeliveryPrLifecycleState } from '../../../shared/ztc-bots/pelago-code-delivery-contract'

export type PelagoPrLifecycleState = PelagoCodeDeliveryPrLifecycleState

export type PelagoPrEscalationReason =
  | 'max_attempts_exceeded'
  | 'budget_exhausted'
  | 'merge_conflict'
  | 'no_progress_after_fix'
  | 'dispatch_failed'

export type PelagoPrFailedCheck = {
  name: string
  runId?: string
  conclusion?: string
  detailsUrl?: string
  logExcerpt?: string
}

export type PelagoPrSnapshot = {
  number: number
  url: string
  title: string
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  isDraft: boolean
  autoMergeEnabled: boolean
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  hasReviewActivity?: boolean
  headRefOid: string
  headRefName?: string
  baseRefName?: string
  checksState: 'none' | 'pending' | 'success' | 'failure'
  checksOver: boolean
  failedChecks: PelagoPrFailedCheck[]
  failedAtMs?: number
  updatedAtMs?: number
}

export type PelagoPrTrackRecord = {
  id: string
  prUrl: string
  prNumber?: number
  repoPath: string
  worktreeId?: string
  branch?: string
  botId?: string
  sessionId?: string
  lifecycleState: PelagoPrLifecycleState
  fixAttempts: number
  fixInFlight?: boolean
  lastFixHeadSha?: string
  lastFixDispatchedAtMs?: number
  lastFixCompletedAtMs?: number
  idlePollCount: number
  escalationReason?: PelagoPrEscalationReason
  escalationDetail?: string
  lastSnapshot?: PelagoPrSnapshot
  lastPolledAtMs?: number
  createdAtMs: number
  updatedAtMs: number
}

export type PelagoPrBudgetGateResult = {
  allowed: boolean
  reason?: string
}

export type PelagoPrTransitionDecision = {
  nextState: PelagoPrLifecycleState
  action: 'none' | 'dispatch_ci_fix' | 'reset_fix_counter' | 'escalate'
  escalationReason?: PelagoPrEscalationReason
  reasonText?: string
  nextRecord: PelagoPrTrackRecord
}

export type PelagoPrBudgetCheckInput = {
  record: PelagoPrTrackRecord
  attempt: number
}

export type PelagoPrCiFixDispatchInput = {
  record: PelagoPrTrackRecord
  snapshot: PelagoPrSnapshot
  failedChecks: PelagoPrFailedCheck[]
  prompt: string
  attempt: number
}

export type PelagoPrEscalationEvent = {
  record: PelagoPrTrackRecord
  reason: PelagoPrEscalationReason
  message: string
  snapshot?: PelagoPrSnapshot
}

export type PelagoPrStateChangeEvent = {
  record: PelagoPrTrackRecord
  previousState: PelagoPrLifecycleState
  nextState: PelagoPrLifecycleState
}

export type TrackPullRequestInput = {
  id?: string
  prUrl: string
  prNumber?: number
  repoPath: string
  worktreeId?: string
  branch?: string
  botId?: string
  sessionId?: string
  initialState?: PelagoPrLifecycleState
  pollImmediately?: boolean
}
