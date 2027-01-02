// Session-scoped lossless foreground-to-background task promotion registry for Pelago Direct.
import { randomUUID } from 'node:crypto'
import type { CommandLife } from './pelago-direct-command-life'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  applyPromotedJobSettlement,
  buildPromotedJobLabel,
  formatCompletedJobsForModelContext,
  formatPromotedToolResult,
  formatPromotedToolRowSummary,
  formatRunningJobsSummary,
  isPromotableDirectTool,
  markPromotedJobStopped,
  MAX_PROMOTED_JOB_MODEL_INJECT_BYTES,
  MAX_PROMOTED_JOB_OUTPUT_BYTES,
  MAX_PROMOTED_JOBS_PER_SESSION,
  snapshotPromotedJob,
  type PromotableRunOutcome,
  type PromotedBackgroundJob,
  type PromotedBackgroundJobEvent,
  type PromotedBackgroundJobSnapshot,
  type PromotedBackgroundJobStatus,
  type PromotedToolSettlement
} from './pelago-direct-background-promotion-format'

export {
  buildPromotedJobLabel,
  formatCompletedJobsForModelContext,
  formatPromotedToolResult,
  formatPromotedToolRowSummary,
  formatRunningJobsSummary,
  isPromotableDirectTool,
  MAX_PROMOTED_JOB_MODEL_INJECT_BYTES,
  MAX_PROMOTED_JOB_OUTPUT_BYTES,
  MAX_PROMOTED_JOBS_PER_SESSION,
  type PromotableRunOutcome,
  type PromotedBackgroundJob,
  type PromotedBackgroundJobEvent,
  type PromotedBackgroundJobSnapshot,
  type PromotedBackgroundJobStatus,
  type PromotedToolSettlement
}

/**
 * Session-scoped registry that promotes blocking foreground tool executions into managed
 * background jobs when a mid-step steering message arrives, and cleanly aborts all jobs on close.
 */
export class PelagoDirectBackgroundJobRegistry {
  private readonly jobs = new Map<string, PromotedBackgroundJob>()
  private readonly jobPromises = new Map<string, Promise<void>>()
  private readonly activeForeground = new Map<
    string,
    (reason: 'steer') => PromotedBackgroundJobSnapshot | null
  >()
  private readonly listeners = new Set<(event: PromotedBackgroundJobEvent) => void>()
  private readonly waiters = new Map<string, Set<(snap: PromotedBackgroundJobSnapshot) => void>>()
  private disposed = false

  constructor(readonly sessionId: string) {}

  onJobEvent(listener: (event: PromotedBackgroundJobEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  hasActiveForeground(): boolean {
    return this.activeForeground.size > 0
  }

  listJobs(): PromotedBackgroundJobSnapshot[] {
    return [...this.jobs.values()].map(snapshotPromotedJob)
  }

  getJob(jobId: string): PromotedBackgroundJobSnapshot | null {
    const job = this.jobs.get(jobId)
    return job ? snapshotPromotedJob(job) : null
  }

  /** Promotes every currently waiting promotable foreground tool in this session to background. */
  promoteAllForeground(reason: 'steer' = 'steer'): PromotedBackgroundJobSnapshot[] {
    if (this.disposed || this.activeForeground.size === 0) {
      return []
    }
    const promoted: PromotedBackgroundJobSnapshot[] = []
    for (const [key, promoter] of Array.from(this.activeForeground.entries())) {
      let snap: PromotedBackgroundJobSnapshot | null = null
      try { snap = promoter(reason) } catch { snap = null }
      if (snap) {
        this.activeForeground.delete(key)
        promoted.push(snap)
      }
    }
    return promoted
  }

  /**
   * Executes one post-approval tool call in the foreground with instant lossless promotion to a
   * session-scoped background job if a steering message arrives while it is running.
   */
  async runPromotable<TResult extends PromotedToolSettlement>(input: {
    toolName: string
    callId: string
    label: string
    secrets: readonly string[]
    foregroundSignal: AbortSignal
    shouldPromoteImmediately?: () => boolean
    /** It goes to the background by itself once this has settled. */
    promoteWhen?: Promise<unknown>
    defaultUntrustedSourceLabel?: string
    staysOn?: boolean
    life?: CommandLife
    execute: (jobSignal: AbortSignal) => Promise<TResult>
    onBackgroundSettled?: (
      job: PromotedBackgroundJobSnapshot,
      result: TResult | null,
      error?: unknown
    ) => void | Promise<void>
  }): Promise<PromotableRunOutcome<TResult>> {
    const startedAt = Date.now()
    const jobController = new AbortController()
    const onForegroundAbort = (): void => {
      if (!jobController.signal.aborted) {
        jobController.abort(input.foregroundSignal.reason ?? 'turn-aborted')
      }
    }
    if (input.foregroundSignal.aborted) {
      onForegroundAbort()
    } else {
      input.foregroundSignal.addEventListener('abort', onForegroundAbort, { once: true })
    }

    const fgKey = `${input.callId}:${randomUUID()}`
    const defaultUntrusted = input.defaultUntrustedSourceLabel
      ? scrubDirectToolText(input.defaultUntrustedSourceLabel, input.secrets)
      : undefined
    // Single atomic state prevents microtask race from settling both foreground AND background.
    let outcomeState: 'pending' | 'foreground' | 'background' = 'pending'
    let promotedJob: PromotedBackgroundJob | null = null
    let resolveOutcome!: (outcome: PromotableRunOutcome<TResult>) => void
    let rejectOutcome!: (err: unknown) => void
    const outcomePromise = new Promise<PromotableRunOutcome<TResult>>((res, rej) => {
      resolveOutcome = res
      rejectOutcome = rej
    })
    const executionPromise = Promise.resolve().then(() => input.execute(jobController.signal))
    executionPromise.catch(() => undefined)

    const finalizeBackground = async (result: TResult | null, error?: unknown): Promise<void> => {
      const job = promotedJob
      if (!job) { return }
      const transitioned = applyPromotedJobSettlement(job, result, error, input.secrets)
      const finalSnap = snapshotPromotedJob(job)
      try {
        await input.onBackgroundSettled?.(finalSnap, result, error)
      } catch {
        /* isolate settlement callback errors */
      } finally {
        this.jobPromises.delete(job.jobId)
        if (transitioned) {
          this.resolveWaiters(job.jobId, finalSnap)
          if (!this.disposed) {
            this.emitEvent({
              type: job.status === 'completed' ? 'completed' : 'failed',
              job: finalSnap
            })
          }
        }
      }
    }

    const promoter = (): PromotedBackgroundJobSnapshot | null => {
      if (outcomeState !== 'pending' || this.disposed) { return null }
      outcomeState = 'background'
      this.activeForeground.delete(fgKey)
      input.foregroundSignal.removeEventListener('abort', onForegroundAbort)
      const jobId = `bg_${randomUUID().slice(0, 8)}`
      const job: PromotedBackgroundJob = {
        jobId, sessionId: this.sessionId, toolName: input.toolName, callId: input.callId,
        label: input.label, startedAt, promotedAt: Date.now(), status: 'running', output: '',
        ...(defaultUntrusted ? { untrustedSourceLabel: defaultUntrusted } : {}),
        completionNotified: false, ...(input.staysOn ? { staysOn: true } : {}), ...(input.life ? { life: input.life } : {}),
        abort: (reason = 'session-closed') => {
          if (!jobController.signal.aborted) { jobController.abort(reason) }
        }
      }
      promotedJob = job
      this.storeJob(job)
      const snap = snapshotPromotedJob(job)
      const bgSettlement = executionPromise.then(
        (res) => finalizeBackground(res),
        (err: unknown) => finalizeBackground(null, err)
      )
      this.jobPromises.set(jobId, bgSettlement)
      this.emitEvent({ type: 'promoted', job: snap })
      resolveOutcome({ promoted: true as const, job: snap })
      return snap
    }

    this.activeForeground.set(fgKey, promoter)
    executionPromise.then(
      (value) => {
        if (outcomeState !== 'pending') { return }
        outcomeState = 'foreground'
        this.activeForeground.delete(fgKey)
        input.foregroundSignal.removeEventListener('abort', onForegroundAbort)
        resolveOutcome({ promoted: false as const, value })
      },
      (err: unknown) => {
        if (outcomeState !== 'pending') { return }
        outcomeState = 'foreground'
        this.activeForeground.delete(fgKey)
        input.foregroundSignal.removeEventListener('abort', onForegroundAbort)
        rejectOutcome(err)
      }
    )
    if (input.shouldPromoteImmediately?.()) { promoter() }
    void input.promoteWhen?.then(promoter, () => undefined)
    return outcomePromise
  }

  drainCompletedForModelContext(): PromotedBackgroundJobSnapshot[] {
    const ready: PromotedBackgroundJobSnapshot[] = []
    for (const job of this.jobs.values()) {
      if ((job.status === 'completed' || job.status === 'failed') && !job.completionNotified) {
        job.completionNotified = true
        ready.push(snapshotPromotedJob(job))
        this.emitEvent({ type: 'taken', job: snapshotPromotedJob(job) })
      }
    }
    return ready
  }

  /** Its outcome reaches the employee in a message, so no turn brings it a second time. */
  markTold(jobId: string, isTold: boolean): void {
    const job = this.jobs.get(jobId)
    if (job) { job.completionNotified = isTold }
  }

  /** Ends the program; what it wrote until then is its outcome. */
  endJob = (jobId: string, reason: string): void => this.jobs.get(jobId)?.abort(reason)

  getRunningSummaryForModelContext(): string | null {
    return formatRunningJobsSummary(this.listJobs())
  }

  waitForJob(jobId: string, timeoutMs?: number): Promise<PromotedBackgroundJobSnapshot | null> {
    const job = this.jobs.get(jobId)
    if (!job) { return Promise.resolve(null) }
    if (job.status !== 'running' && !this.jobPromises.has(jobId)) {
      return Promise.resolve(snapshotPromotedJob(job))
    }
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const onSettled = (snap: PromotedBackgroundJobSnapshot): void => {
        if (timer) { clearTimeout(timer) }
        resolve(snap)
      }
      const set = this.waiters.get(jobId) ?? new Set()
      set.add(onSettled)
      this.waiters.set(jobId, set)
      if (timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs >= 0) {
        timer = setTimeout(() => {
          this.waiters.get(jobId)?.delete(onSettled)
          const cur = this.jobs.get(jobId)
          resolve(cur ? snapshotPromotedJob(cur) : null)
        }, Math.floor(timeoutMs))
        timer.unref()
      }
    })
  }

  cancelJob(jobId: string, reason = 'job-cancelled'): boolean {
    const job = this.jobs.get(jobId)
    if (!job || job.status !== 'running') { return false }
    job.abort(reason)
    markPromotedJobStopped(job, `Background job cancelled (${reason}).`)
    const snap = snapshotPromotedJob(job)
    this.resolveWaiters(jobId, snap)
    if (!this.disposed) { this.emitEvent({ type: 'cancelled', job: snap }) }
    return true
  }

  /** Aborts every running background job and clears timers/waiters/listeners on session close. */
  disposeAll(reason = 'session-closed'): number {
    this.disposed = true
    this.activeForeground.clear()
    let aborted = 0
    for (const job of this.jobs.values()) {
      if (job.status === 'running') {
        aborted += 1
        job.abort(reason)
        markPromotedJobStopped(job, `Background job stopped (${reason}).`)
        this.resolveWaiters(job.jobId, snapshotPromotedJob(job))
      }
    }
    this.waiters.clear()
    this.listeners.clear()
    return aborted
  }

  async awaitSettled(timeoutMs = 1_500): Promise<void> {
    if (this.jobPromises.size === 0) { return }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.allSettled(this.jobPromises.values()),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.max(0, timeoutMs))
          timer.unref()
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  private storeJob(job: PromotedBackgroundJob): void {
    if (this.jobs.size >= MAX_PROMOTED_JOBS_PER_SESSION) {
      for (const [id, existing] of this.jobs.entries()) {
        if (existing.status !== 'running') { this.jobs.delete(id); break }
      }
    }
    this.jobs.set(job.jobId, job)
  }

  private resolveWaiters(jobId: string, snap: PromotedBackgroundJobSnapshot): void {
    const set = this.waiters.get(jobId)
    if (!set) { return }
    this.waiters.delete(jobId)
    for (const cb of set) { cb(snap) }
  }

  private emitEvent(event: PromotedBackgroundJobEvent): void {
    for (const listener of Array.from(this.listeners)) {
      try { listener(event) } catch { /* isolate subscriber errors */ }
    }
  }
}
