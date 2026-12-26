// Tracks in-process Pelago Direct & Pipeline work leases with a tail grace window for AgentAwakeService.

/** Tail grace window after the last in-process work item completes so brief inter-step gaps keep the machine awake. */
export const AGENT_AWAKE_IN_PROCESS_TAIL_GRACE_MS = 45_000

export class AgentAwakeInProcessLease {
  private readonly activeKeys = new Set<string>()
  private tailGraceExpiresAt: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly now: () => number,
    private readonly onExpiry: () => void,
    private readonly graceMs: number = AGENT_AWAKE_IN_PROCESS_TAIL_GRACE_MS
  ) {}

  acquire(leaseKey: string): void {
    this.activeKeys.add(leaseKey)
    this.clearTailGrace()
  }

  release(leaseKey: string): boolean {
    if (!this.activeKeys.delete(leaseKey)) {
      return false
    }
    if (this.activeKeys.size === 0 && this.graceMs > 0) {
      this.armTailGrace()
    }
    return true
  }

  syncActive(leaseKeys: Iterable<string>): void {
    this.activeKeys.clear()
    for (const key of leaseKeys) {
      this.activeKeys.add(key)
    }
    if (this.activeKeys.size > 0) {
      this.clearTailGrace()
    }
  }

  /** Currently executing in-process work items (excludes tail grace). */
  activeCount(): number {
    return this.activeKeys.size
  }

  /** Wake-eligible count including active work or the post-completion 45s tail grace window. */
  countEligible(): number {
    if (this.activeKeys.size > 0) {
      return this.activeKeys.size
    }
    if (this.tailGraceExpiresAt !== null) {
      if (this.now() < this.tailGraceExpiresAt) {
        return 1
      }
      this.clearTailGrace()
    }
    return 0
  }

  dispose(): void {
    this.activeKeys.clear()
    this.clearTailGrace()
  }

  private armTailGrace(): void {
    this.clearTailGrace()
    const expiresAt = this.now() + this.graceMs
    this.tailGraceExpiresAt = expiresAt
    this.timer = setTimeout(() => {
      this.timer = null
      this.tailGraceExpiresAt = null
      this.onExpiry()
    }, this.graceMs)
    if (typeof this.timer.unref === 'function') {
      this.timer.unref()
    }
  }

  private clearTailGrace(): void {
    this.tailGraceExpiresAt = null
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}
