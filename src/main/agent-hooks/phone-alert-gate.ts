import type { ExternalCliStatus } from './external-cli-shell-return'

/** A freshly opened pane is still starting its agent; suppress non-urgent boot churn. */
export const PHONE_ALERT_STARTUP_MS = 20_000
/** A blocked pane that last worked longer ago than this was redrawn, not stopped on a prompt. */
export const PHONE_ALERT_BLOCKED_AFTER_WORK_MS = 120_000
/** Minimum spacing between non-urgent completion alerts from the same pane. */
export const PHONE_ALERT_DONE_COOLDOWN_MS = 60_000
/** Sliding window for rate-limiting / coalescing non-urgent mobile/IM notifications. */
export const PHONE_ALERT_COALESCE_WINDOW_MS = 15_000
/** Maximum non-urgent notifications allowed across a single coalesce window. */
export const PHONE_ALERT_MAX_NON_URGENT_PER_WINDOW = 3

export type ExternalCliBlockedKind = 'permission' | 'approval' | 'question' | 'auth' | 'other'

export type PhoneAlertChange = {
  paneId: string
  from: ExternalCliStatus
  to: ExternalCliStatus
  blockedKind?: ExternalCliBlockedKind
  /** Explicit urgent flag for blocking founder approvals that must punch through immediately. */
  urgent?: boolean
  /** Optional stable approval/ask ID to suppress exact duplicate deliveries. */
  approvalId?: string
  summary?: string
}

export type PhoneAlertDecisionReason =
  | 'urgent_approval_punch_through'
  | 'active_work_blocked'
  | 'turn_finished'
  | 'working_tracked'
  | 'startup_suppressed'
  | 'stale_blocked_suppressed'
  | 'done_cooldown_coalesced'
  | 'rate_limited_coalesced'
  | 'duplicate_approval_suppressed'
  | 'non_alertable_transition'

export type PhoneAlertDecision = {
  allow: boolean
  urgent: boolean
  reason: PhoneAlertDecisionReason
  coalescedCount: number
}

export type PhoneAlertGateOptions = {
  startupMs?: number
  blockedAfterWorkMs?: number
  doneCooldownMs?: number
  coalesceWindowMs?: number
  maxNonUrgentPerWindow?: number
}

const URGENT_BLOCKED_KINDS = new Set<ExternalCliBlockedKind>([
  'permission',
  'approval',
  'question',
  'auth'
])

/**
 * Rate-limits and coalesces non-urgent mobile/IM external CLI notifications while guaranteeing
 * that urgent blocking approval asks punch straight through immediately.
 */
export class PhoneAlertGate {
  private readonly startupMs: number
  private readonly blockedAfterWorkMs: number
  private readonly doneCooldownMs: number
  private readonly coalesceWindowMs: number
  private readonly maxNonUrgentPerWindow: number

  private readonly bornAt = new Map<string, number>()
  private readonly lastWorkedAt = new Map<string, number>()
  private readonly lastFinishedAt = new Map<string, number>()
  private readonly coalescedByPane = new Map<string, number>()
  private readonly deliveredApprovalIds = new Map<string, Set<string>>()
  private readonly nonUrgentTimestamps: number[] = []
  private started = false

  constructor(options: PhoneAlertGateOptions = {}) {
    this.startupMs = options.startupMs ?? PHONE_ALERT_STARTUP_MS
    this.blockedAfterWorkMs = options.blockedAfterWorkMs ?? PHONE_ALERT_BLOCKED_AFTER_WORK_MS
    this.doneCooldownMs = options.doneCooldownMs ?? PHONE_ALERT_DONE_COOLDOWN_MS
    this.coalesceWindowMs = options.coalesceWindowMs ?? PHONE_ALERT_COALESCE_WINDOW_MS
    this.maxNonUrgentPerWindow =
      options.maxNonUrgentPerWindow ?? PHONE_ALERT_MAX_NON_URGENT_PER_WINDOW
  }

  /** Registers active panes from a snapshot and prunes closed panes. */
  seen(paneIds: readonly string[], now = Date.now()): void {
    const live = new Set(paneIds)
    for (const id of paneIds) {
      if (!this.bornAt.has(id)) {
        this.bornAt.set(id, this.started ? now : 0)
      }
    }
    for (const map of [
      this.bornAt,
      this.lastWorkedAt,
      this.lastFinishedAt,
      this.coalescedByPane,
      this.deliveredApprovalIds
    ]) {
      for (const id of map.keys()) {
        if (!live.has(id)) {
          map.delete(id)
        }
      }
    }
    this.started = true
  }

  /** Evaluates a status change and returns a structured allow/coalesce/punch-through decision. */
  evaluate(change: PhoneAlertChange, now = Date.now()): PhoneAlertDecision {
    const id = change.paneId
    if (!this.bornAt.has(id)) {
      this.bornAt.set(id, this.started ? now : 0)
    }

    if (change.to === 'working') {
      this.lastWorkedAt.set(id, now)
      return {
        allow: false,
        urgent: false,
        reason: 'working_tracked',
        coalescedCount: this.coalescedByPane.get(id) ?? 0
      }
    }

    const isUrgentApproval =
      change.to === 'blocked' &&
      (change.urgent === true ||
        (change.blockedKind !== undefined && URGENT_BLOCKED_KINDS.has(change.blockedKind)))

    // Urgent blocking approval asks punch straight through rate limits and coalescing.
    if (isUrgentApproval) {
      if (change.approvalId) {
        const seenApprovals = this.deliveredApprovalIds.get(id) ?? new Set<string>()
        if (seenApprovals.has(change.approvalId)) {
          return {
            allow: false,
            urgent: true,
            reason: 'duplicate_approval_suppressed',
            coalescedCount: this.coalescedByPane.get(id) ?? 0
          }
        }
        seenApprovals.add(change.approvalId)
        this.deliveredApprovalIds.set(id, seenApprovals)
      }
      // If not explicitly forced urgent, still reject stale redraws with no recent work.
      if (change.urgent !== true && !this.hasRecentWork(id, change.from, now)) {
        return {
          allow: false,
          urgent: false,
          reason: 'stale_blocked_suppressed',
          coalescedCount: this.coalescedByPane.get(id) ?? 0
        }
      }
      const coalesced = this.takeCoalesced(id)
      return {
        allow: true,
        urgent: true,
        reason: 'urgent_approval_punch_through',
        coalescedCount: coalesced
      }
    }

    const isAlertableDone =
      (change.to === 'done' || change.to === 'error') && change.from === 'working'
    const isBlocked = change.to === 'blocked'
    if (!isBlocked && !isAlertableDone) {
      return {
        allow: false,
        urgent: false,
        reason: 'non_alertable_transition',
        coalescedCount: this.coalescedByPane.get(id) ?? 0
      }
    }

    const born = this.bornAt.get(id) ?? 0
    if (now - born < this.startupMs) {
      return {
        allow: false,
        urgent: false,
        reason: 'startup_suppressed',
        coalescedCount: this.coalescedByPane.get(id) ?? 0
      }
    }

    if (isBlocked) {
      if (!this.hasRecentWork(id, change.from, now)) {
        return {
          allow: false,
          urgent: false,
          reason: 'stale_blocked_suppressed',
          coalescedCount: this.coalescedByPane.get(id) ?? 0
        }
      }
      const coalesced = this.takeCoalesced(id)
      return {
        allow: true,
        urgent: true,
        reason: 'active_work_blocked',
        coalescedCount: coalesced
      }
    }

    // Non-urgent completion/error notifications are cooldown-guarded and rate-limited/coalesced.
    const lastFinish = this.lastFinishedAt.get(id)
    if (lastFinish !== undefined && now - lastFinish < this.doneCooldownMs) {
      const count = this.incrementCoalesced(id)
      return {
        allow: false,
        urgent: false,
        reason: 'done_cooldown_coalesced',
        coalescedCount: count
      }
    }

    this.pruneNonUrgentWindow(now)
    if (this.nonUrgentTimestamps.length >= this.maxNonUrgentPerWindow) {
      const count = this.incrementCoalesced(id)
      return {
        allow: false,
        urgent: false,
        reason: 'rate_limited_coalesced',
        coalescedCount: count
      }
    }

    this.lastFinishedAt.set(id, now)
    this.nonUrgentTimestamps.push(now)
    const coalesced = this.takeCoalesced(id)
    return {
      allow: true,
      urgent: false,
      reason: 'turn_finished',
      coalescedCount: coalesced
    }
  }

  allow(change: PhoneAlertChange, now = Date.now()): boolean {
    return this.evaluate(change, now).allow
  }

  pendingCoalescedCount(paneId: string): number {
    return this.coalescedByPane.get(paneId) ?? 0
  }

  flushCoalesced(paneId: string): number {
    return this.takeCoalesced(paneId)
  }

  private hasRecentWork(paneId: string, from: ExternalCliStatus, now: number): boolean {
    if (from === 'working') {
      return true
    }
    const worked = this.lastWorkedAt.get(paneId)
    return worked !== undefined && now - worked <= this.blockedAfterWorkMs
  }

  private incrementCoalesced(paneId: string): number {
    const next = (this.coalescedByPane.get(paneId) ?? 0) + 1
    this.coalescedByPane.set(paneId, next)
    return next
  }

  private takeCoalesced(paneId: string): number {
    const current = this.coalescedByPane.get(paneId) ?? 0
    this.coalescedByPane.delete(paneId)
    return current
  }

  private pruneNonUrgentWindow(now: number): void {
    const cutoff = now - this.coalesceWindowMs
    while (this.nonUrgentTimestamps.length > 0 && this.nonUrgentTimestamps[0] <= cutoff) {
      this.nonUrgentTimestamps.shift()
    }
  }
}
