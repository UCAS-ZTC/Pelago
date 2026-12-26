// Pure deterministic PR lifecycle state machine, tiered backoff schedule, and bounded Auto-CI-Fix decision engine.
import { fenceQuotedText } from '../../../shared/quoted-text-fence'
import type {
  PelagoPrBudgetGateResult,
  PelagoPrEscalationReason,
  PelagoPrFailedCheck,
  PelagoPrLifecycleState,
  PelagoPrSnapshot,
  PelagoPrTrackRecord,
  PelagoPrTransitionDecision
} from './pelago-pr-ci-types'

export const MAX_CI_FIX_ATTEMPTS = 3
export const PR_POLL_CHECKS_FAST_MS = 20_000
export const PR_POLL_CI_FAILED_MS = 30_000
export const PR_POLL_IDLE_BASE_MS = 60_000
export const PR_POLL_IDLE_MAX_MS = 300_000
export const PR_FIX_QUIET_WINDOW_MS = 45_000
export const PR_FIX_RECENT_FAILURE_MS = 24 * 60 * 60 * 1000
export const PR_FIX_PENDING_HANG_MS = 30 * 60 * 1000

const PR_URL_RE = /https?:\/\/([A-Za-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/g

/** Extracts deduplicated canonical PR URLs from agent output text. */
export function extractPullRequestUrls(text: string, maxUrls = 5): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const re = new RegExp(PR_URL_RE.source, 'g')
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const rawHost = match[1]?.toLowerCase() ?? ''
    const host = rawHost.startsWith('www.') ? rawHost.slice(4) : rawHost
    const owner = match[2] ?? ''
    const repo = match[3] ?? ''
    const num = match[4] ?? ''
    if (!host || !owner || !repo || !num) {
      continue
    }
    const url = `https://${host}/${owner}/${repo}/pull/${num}`
    if (!seen.has(url)) {
      seen.add(url)
      out.push(url)
      if (out.length >= maxUrls) {
        break
      }
    }
  }
  return out
}

/** Computes next poll delay in ms (null when terminal), backing off exponentially when idle/reviewing. */
export function computePrPollDelayMs(
  state: PelagoPrLifecycleState,
  idlePollCount: number,
  options?: {
    checksFastMs?: number
    ciFailedMs?: number
    idleBaseMs?: number
    idleMaxMs?: number
  }
): number | null {
  if (state === 'settled' || state === 'escalated') {
    return null
  }
  if (state === 'checks_pending' || state === 'merging') {
    return options?.checksFastMs ?? PR_POLL_CHECKS_FAST_MS
  }
  if (state === 'ci_failed') {
    return options?.ciFailedMs ?? PR_POLL_CI_FAILED_MS
  }
  const idleBase = options?.idleBaseMs ?? PR_POLL_IDLE_BASE_MS
  const idleMax = options?.idleMaxMs ?? PR_POLL_IDLE_MAX_MS
  const exponent = Math.max(0, Math.min(4, Math.floor(idlePollCount)))
  return Math.min(idleMax, idleBase * 2 ** exponent)
}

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

function evaluateFailureTransition(
  record: PelagoPrTrackRecord,
  baseUpdated: PelagoPrTrackRecord,
  snapshot: PelagoPrSnapshot,
  opts: {
    nowMs: number
    autoFixEnabled: boolean
    budgetGate?: PelagoPrBudgetGateResult
    quietWindowMs: number
    maxAttempts: number
  }
): PelagoPrTransitionDecision {
  const { nowMs, autoFixEnabled, budgetGate, quietWindowMs, maxAttempts } = opts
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
  const sameCommitNoNewRun =
    record.fixAttempts > 0 &&
    record.lastFixHeadSha === snapshot.headRefOid &&
    (snapshot.failedAtMs ?? 0) <= (record.lastFixDispatchedAtMs ?? 0)
  if (sameCommitNoNewRun) {
    if (nowMs - (record.lastFixDispatchedAtMs ?? nowMs) < quietWindowMs) {
      return {
        nextState: 'ci_failed',
        action: 'none',
        nextRecord: { ...baseUpdated, lifecycleState: 'ci_failed', idlePollCount: 0 }
      }
    }
    return escalateDecision(
      baseUpdated,
      'no_progress_after_fix',
      `PR #${snapshot.number} CI still failing with no new commit after auto-fix attempt ${record.fixAttempts}.`
    )
  }
  if (record.fixAttempts >= maxAttempts) {
    return escalateDecision(
      baseUpdated,
      'max_attempts_exceeded',
      `PR #${snapshot.number} CI failed after ${record.fixAttempts}/${maxAttempts} bounded auto-fix attempts.`
    )
  }
  if (budgetGate && !budgetGate.allowed) {
    const detail = budgetGate.reason?.trim() || 'Model Routing Center budget hard cap reached.'
    return escalateDecision(
      baseUpdated,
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
      lastFixHeadSha: snapshot.headRefOid,
      lastFixDispatchedAtMs: nowMs,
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
    fixQuietWindowMs?: number
    maxFixAttempts?: number
  }
): PelagoPrTransitionDecision {
  const { nowMs, autoFixEnabled, budgetGate } = options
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
      nextRecord: { ...baseUpdated, lifecycleState: 'settled', idlePollCount: 0 }
    }
  }
  if (snapshot.mergeable === 'CONFLICTING') {
    return escalateDecision(
      baseUpdated,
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
        lastFixHeadSha: undefined,
        lastFixDispatchedAtMs: undefined,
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

/** Formats a prompt-injection-safe Auto-CI-Fix instruction with fenced failing check logs. */
export function buildAutoCiFixPrompt(
  record: PelagoPrTrackRecord,
  snapshot: PelagoPrSnapshot,
  failedChecks: readonly PelagoPrFailedCheck[]
): string {
  const header = [
    `CI checks failed on PR #${snapshot.number} (${snapshot.url}) at commit ${snapshot.headRefOid.slice(0, 12)}.`,
    `Bounded Auto-CI-Fix attempt ${record.fixAttempts}/${MAX_CI_FIX_ATTEMPTS}.`,
    'Diagnose the failure from the fenced logs below, fix the root cause, verify locally, then commit and push to the PR branch.',
    'If the failure is unrelated to your changes (external outage, billing, or non-fixable conflict), explain why and stop without pushing.'
  ]
  const details = failedChecks.map((check) => {
    const runPart = check.runId ? ` (run ${check.runId})` : ''
    const conclusionPart = check.conclusion ? ` [${check.conclusion}]` : ''
    const excerpt = check.logExcerpt?.trim()
    return excerpt
      ? `Check: ${check.name}${runPart}${conclusionPart}\n${excerpt}`
      : `Check: ${check.name}${runPart}${conclusionPart}`
  })
  return details.length === 0
    ? header.join('\n')
    : `${header.join('\n')}\n\n${fenceQuotedText(details.join('\n\n---\n\n'))}`
}
