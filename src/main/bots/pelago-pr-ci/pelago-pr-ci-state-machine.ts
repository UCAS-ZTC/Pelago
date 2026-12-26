// Pure deterministic PR lifecycle state machine and bounded Auto-CI-Fix decision engine.
import {
  MAX_CI_FIX_ATTEMPTS,
  PR_FIX_IN_FLIGHT_MAX_MS,
  PR_FIX_PENDING_HANG_MS,
  PR_FIX_QUIET_WINDOW_MS,
  PR_FIX_RECENT_FAILURE_MS
} from './pelago-pr-ci-helpers'
import type {
  PelagoPrBudgetGateResult,
  PelagoPrEscalationReason,
  PelagoPrLifecycleState,
  PelagoPrSnapshot,
  PelagoPrTrackRecord,
  PelagoPrTransitionDecision
} from './pelago-pr-ci-types'

export {
  buildAutoCiFixPrompt,
  computePrPollDelayMs,
  extractPullRequestUrls,
  MAX_CI_FIX_ATTEMPTS,
  PR_FIX_IN_FLIGHT_MAX_MS,
  PR_FIX_PENDING_HANG_MS,
  PR_FIX_QUIET_WINDOW_MS,
  PR_FIX_RECENT_FAILURE_MS,
  PR_POLL_CHECKS_FAST_MS,
  PR_POLL_CI_FAILED_MS,
  PR_POLL_IDLE_BASE_MS,
  PR_POLL_IDLE_MAX_MS
} from './pelago-pr-ci-helpers'

function classifyNonFailingOpenState(snapshot: PelagoPrSnapshot): PelagoPrLifecycleState {
  if (snapshot.isDraft) {
    return 'draft'
  }
  if (snapshot.checksState === 'pending') {
    return 'checks_pending'
  }
  if (snapshot.autoMergeEnabled) {
    return 'merging'
  }
  return snapshot.checksState === 'success' || snapshot.hasReviewActivity ? 'review' : 'open'
}

function escalateDecision(
  baseUpdated: PelagoPrTrackRecord,
  reason: PelagoPrEscalationReason,
  reasonText: string
): PelagoPrTransitionDecision {
  return {
    nextState: 'escalated',
    action: 'escalate',
    escalationReason: reason,
    reasonText,
    nextRecord: {
      ...baseUpdated,
      lifecycleState: 'escalated',
      idlePollCount: 0,
      escalationReason: reason,
      escalationDetail: reasonText
    }
  }
}

function isActiveFixInFlight(record: PelagoPrTrackRecord, nowMs: number): boolean {
  if (record.fixInFlight !== true) {
    return false
  }
  const dispatchedAt = record.lastFixDispatchedAtMs ?? nowMs
  return nowMs - dispatchedAt < PR_FIX_IN_FLIGHT_MAX_MS
}

function isSameCommitAlreadyDispatched(
  record: PelagoPrTrackRecord,
  snapshot: PelagoPrSnapshot
): boolean {
  return (
    record.fixAttempts > 0 &&
    Boolean(record.lastFixHeadSha) &&
    record.lastFixHeadSha === snapshot.headRefOid
  )
}

/** True whenever `evaluatePrLifecycleTransition` is eligible to dispatch an Auto-CI-Fix (including 30m pending-hang). */
export function shouldCheckBudgetForPrFailure(
  record: PelagoPrTrackRecord,
  snapshot: PelagoPrSnapshot,
  opts: {
    nowMs: number
    autoFixEnabled: boolean
    maxFixAttempts?: number
  }
): boolean {
  const { nowMs, autoFixEnabled } = opts
  const maxAttempts = opts.maxFixAttempts ?? MAX_CI_FIX_ATTEMPTS
  if (
    !autoFixEnabled ||
    record.lifecycleState === 'escalated' ||
    snapshot.state !== 'OPEN' ||
    snapshot.mergeable === 'CONFLICTING' ||
    snapshot.checksState !== 'failure'
  ) {
    return false
  }
  const failedAt = snapshot.failedAtMs ?? snapshot.updatedAtMs ?? nowMs
  if (!snapshot.checksOver && nowMs - failedAt < PR_FIX_PENDING_HANG_MS) {
    return false
  }
  if (record.fixAttempts === 0 && nowMs - failedAt > PR_FIX_RECENT_FAILURE_MS) {
    return false
  }
  if (isActiveFixInFlight(record, nowMs) || isSameCommitAlreadyDispatched(record, snapshot)) {
    return false
  }
  return record.fixAttempts < maxAttempts
}

function evaluateFailureTransition(
  record: PelagoPrTrackRecord,
  baseUpdated: PelagoPrTrackRecord,
  snapshot: PelagoPrSnapshot,
  opts: {
    nowMs: number
    autoFixEnabled: boolean
    budgetGate?: PelagoPrBudgetGateResult
    requireBudgetGate?: boolean
    quietWindowMs: number
    maxAttempts: number
  }
): PelagoPrTransitionDecision {
  const { nowMs, autoFixEnabled, budgetGate, requireBudgetGate, quietWindowMs, maxAttempts } = opts
  if (record.lifecycleState === 'escalated') {
    return {
      nextState: 'escalated',
      action: 'none',
      escalationReason: record.escalationReason,
      reasonText: record.escalationDetail,
      nextRecord: { ...baseUpdated, lifecycleState: 'escalated', idlePollCount: 0 }
    }
  }
  const failedAt = snapshot.failedAtMs ?? snapshot.updatedAtMs ?? nowMs
  if (!snapshot.checksOver && nowMs - failedAt < PR_FIX_PENDING_HANG_MS) {
    return {
      nextState: 'checks_pending',
      action: 'none',
      nextRecord: { ...baseUpdated, lifecycleState: 'checks_pending', idlePollCount: 0 }
    }
  }
  if (!autoFixEnabled || (record.fixAttempts === 0 && nowMs - failedAt > PR_FIX_RECENT_FAILURE_MS)) {
    return {
      nextState: 'ci_failed',
      action: 'none',
      nextRecord: { ...baseUpdated, lifecycleState: 'ci_failed', idlePollCount: 0 }
    }
  }
  if (isActiveFixInFlight(record, nowMs)) {
    return {
      nextState: 'ci_failed',
      action: 'none',
      nextRecord: { ...baseUpdated, lifecycleState: 'ci_failed', idlePollCount: 0 }
    }
  }
  if (isSameCommitAlreadyDispatched(record, snapshot)) {
    const quietAnchorMs = record.lastFixCompletedAtMs ?? record.lastFixDispatchedAtMs ?? nowMs
    if (nowMs - quietAnchorMs < quietWindowMs) {
      return {
        nextState: 'ci_failed',
        action: 'none',
        nextRecord: { ...baseUpdated, fixInFlight: false, lifecycleState: 'ci_failed', idlePollCount: 0 }
      }
    }
    return escalateDecision(
      { ...baseUpdated, fixInFlight: false },
      'no_progress_after_fix',
      `PR #${snapshot.number} CI still failing with no new commit after auto-fix attempt ${record.fixAttempts}.`
    )
  }
  if (record.fixAttempts >= maxAttempts) {
    return escalateDecision(
      { ...baseUpdated, fixInFlight: false },
      'max_attempts_exceeded',
      `PR #${snapshot.number} CI failed after ${record.fixAttempts}/${maxAttempts} bounded auto-fix attempts.`
    )
  }
  if ((requireBudgetGate && !budgetGate) || (budgetGate && !budgetGate.allowed)) {
    const detail = budgetGate?.reason?.trim() || 'Model Routing Center budget hard cap reached.'
    return escalateDecision(
      { ...baseUpdated, fixInFlight: false },
      'budget_exhausted',
      `PR #${snapshot.number} auto-CI-fix blocked by budget gate: ${detail}`
    )
  }
  return {
    nextState: 'ci_failed',
    action: 'dispatch_ci_fix',
    nextRecord: {
      ...baseUpdated,
      lifecycleState: 'ci_failed',
      fixAttempts: record.fixAttempts + 1,
      fixInFlight: true,
      lastFixHeadSha: snapshot.headRefOid,
      lastFixDispatchedAtMs: nowMs,
      lastFixCompletedAtMs: undefined,
      idlePollCount: 0
    }
  }
}

/** Evaluates one deterministic transition step given the current record, fresh PR snapshot, and budget gate. */
export function evaluatePrLifecycleTransition(
  record: PelagoPrTrackRecord,
  snapshot: PelagoPrSnapshot,
  options: {
    nowMs: number
    autoFixEnabled: boolean
    budgetGate?: PelagoPrBudgetGateResult
    requireBudgetGate?: boolean
    fixQuietWindowMs?: number
    maxFixAttempts?: number
  }
): PelagoPrTransitionDecision {
  const { nowMs, autoFixEnabled, budgetGate, requireBudgetGate } = options
  const baseUpdated: PelagoPrTrackRecord = {
    ...record,
    prNumber: snapshot.number || record.prNumber,
    prUrl: snapshot.url || record.prUrl,
    branch: snapshot.headRefName || record.branch,
    lastSnapshot: snapshot,
    lastPolledAtMs: nowMs,
    updatedAtMs: nowMs
  }
  if (snapshot.state === 'MERGED' || snapshot.state === 'CLOSED') {
    return {
      nextState: 'settled',
      action: 'none',
      nextRecord: { ...baseUpdated, fixInFlight: false, lifecycleState: 'settled', idlePollCount: 0 }
    }
  }
  if (snapshot.mergeable === 'CONFLICTING') {
    return escalateDecision(
      { ...baseUpdated, fixInFlight: false },
      'merge_conflict',
      `PR #${snapshot.number} has a non-fixable merge conflict with base branch.`
    )
  }
  if (snapshot.checksState === 'success') {
    const nextState = classifyNonFailingOpenState(snapshot)
    const shouldReset = record.fixAttempts > 0 || record.lifecycleState === 'escalated'
    return {
      nextState,
      action: shouldReset ? 'reset_fix_counter' : 'none',
      nextRecord: {
        ...baseUpdated,
        lifecycleState: nextState,
        fixAttempts: 0,
        fixInFlight: false,
        lastFixHeadSha: undefined,
        lastFixDispatchedAtMs: undefined,
        lastFixCompletedAtMs: undefined,
        escalationReason: undefined,
        escalationDetail: undefined,
        idlePollCount: nextState === record.lifecycleState && !shouldReset ? record.idlePollCount + 1 : 0
      }
    }
  }
  if (snapshot.checksState === 'failure') {
    return evaluateFailureTransition(record, baseUpdated, snapshot, {
      nowMs,
      autoFixEnabled,
      budgetGate,
      requireBudgetGate,
      quietWindowMs: options.fixQuietWindowMs ?? PR_FIX_QUIET_WINDOW_MS,
      maxAttempts: options.maxFixAttempts ?? MAX_CI_FIX_ATTEMPTS
    })
  }
  const nextState = classifyNonFailingOpenState(snapshot)
  return {
    nextState,
    action: 'none',
    nextRecord: {
      ...baseUpdated,
      lifecycleState: nextState,
      idlePollCount: nextState === record.lifecycleState ? record.idlePollCount + 1 : 0
    }
  }
}
