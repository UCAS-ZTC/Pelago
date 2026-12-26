import { powerMonitor, powerSaveBlocker } from 'electron'
import {
  normalizeComputerAwakeMode,
  type ComputerAwakeMode,
  type ComputerAwakeStatus
} from '../../shared/app-lifecycle/computer-awake-mode'
import {
  AgentAwakeBlockerController,
  type PlatformAwakeAssertion,
  type PowerSaveBlockerAdapter
} from './agent-awake-blocker-controller'
import {
  AGENT_AWAKE_IN_PROCESS_TAIL_GRACE_MS,
  AgentAwakeInProcessLease
} from './agent-awake-in-process-lease'
import { AgentAwakeStatusLease, type AgentAwakeStatus } from './agent-awake-status-lease'

export { AGENT_AWAKE_IN_PROCESS_TAIL_GRACE_MS }

/** A pane working on a WSL host, stamped with this machine's receipt time, never the host's clock. */
export type WslHostAwakeStatus = { paneKey: string; receivedAt: number }

type PowerMonitorEventSource = {
  on: (event: 'resume', listener: () => void) => void
  off: (event: 'resume', listener: () => void) => void
}

type Logger = Pick<Console, 'debug' | 'warn'>

type AgentAwakeServiceOptions = {
  blocker?: PowerSaveBlockerAdapter
  inProcessTailGraceMs?: number
  linuxAssertion?: PlatformAwakeAssertion
  logger?: Logger
  macosAssertion?: PlatformAwakeAssertion
  now?: () => number
  platform?: NodeJS.Platform
  powerMonitor?: PowerMonitorEventSource | null
}

export class AgentAwakeService {
  private mode: ComputerAwakeMode = 'off'
  private blockedByTeam = false
  private readonly statusListeners = new Set<(status: ComputerAwakeStatus) => void>()
  private lastPublishedStatus: ComputerAwakeStatus | null = null
  private readonly blockers: AgentAwakeBlockerController
  private readonly now: () => number
  private readonly statusLease: AgentAwakeStatusLease
  // Why separate: WSL-host agents report through their host's session stream, not the local hook server.
  private readonly wslHostStatusLease: AgentAwakeStatusLease
  private readonly inProcessLease: AgentAwakeInProcessLease
  private readonly wslHostKeysByEnvironment = new Map<string, string[]>()
  private readonly unsubscribeResume: (() => void) | null

  constructor(options: AgentAwakeServiceOptions = {}) {
    const logger = options.logger ?? console
    this.now = options.now ?? Date.now
    this.statusLease = new AgentAwakeStatusLease(this.now, () => this.refresh('stale-expiry'))
    this.wslHostStatusLease = new AgentAwakeStatusLease(this.now, () =>
      this.refresh('stale-expiry')
    )
    this.inProcessLease = new AgentAwakeInProcessLease(
      this.now,
      () => this.refresh('in-process-tail-grace-expiry'),
      options.inProcessTailGraceMs
    )
    this.blockers = new AgentAwakeBlockerController({
      blocker: options.blocker ?? powerSaveBlocker,
      logger,
      now: this.now,
      platform: options.platform ?? process.platform,
      getMode: () => this.mode,
      onAssertionFailure: (reason) => this.refresh(reason),
      linuxAssertion: options.linuxAssertion,
      macosAssertion: options.macosAssertion
    })
    const resumeSource = options.powerMonitor === undefined ? powerMonitor : options.powerMonitor
    if (resumeSource) {
      const onResume = () => this.refresh('power-resume')
      resumeSource.on('resume', onResume)
      this.unsubscribeResume = () => resumeSource.off('resume', onResume)
    } else {
      this.unsubscribeResume = null
    }
  }

  setEnabled(enabled: boolean): void {
    this.setMode(enabled ? 'auto' : 'off')
  }

  setMode(mode: ComputerAwakeMode): void {
    const normalized = normalizeComputerAwakeMode(mode)
    if (this.mode === normalized) {
      return
    }
    this.mode = normalized
    this.refresh('settings-change')
  }

  setBlockedByTeam(blocked: boolean): void {
    if (this.blockedByTeam === blocked) {
      return
    }
    this.blockedByTeam = blocked
    this.refresh('team-policy-change')
  }

  setStatuses(statuses: AgentAwakeStatus[]): void {
    this.statusLease.replace(statuses)
    this.refresh('status-change')
  }

  updateStatus(paneKey: string, status?: AgentAwakeStatus): void {
    this.statusLease.remove(paneKey)
    if (status) {
      this.statusLease.renew(status)
    }
    this.refresh('status-change')
  }

  /** Replace one WSL host's working agents; an empty list clears that host. */
  setWslHostStatuses(environmentId: string, statuses: readonly WslHostAwakeStatus[]): void {
    for (const key of this.wslHostKeysByEnvironment.get(environmentId) ?? []) {
      this.wslHostStatusLease.remove(key)
    }
    const keys: string[] = []
    const now = this.now()
    for (const status of statuses) {
      const key = `${environmentId}\0${status.paneKey}`
      keys.push(key)
      this.wslHostStatusLease.renew({
        paneKey: key,
        state: 'working',
        // Why clamp: a future stamp would overflow the expiry timer and re-arm it every millisecond.
        receivedAt: Math.min(status.receivedAt, now),
        observedInCurrentRuntime: true
      })
    }
    if (keys.length > 0) {
      this.wslHostKeysByEnvironment.set(environmentId, keys)
    } else {
      this.wslHostKeysByEnvironment.delete(environmentId)
    }
    this.refresh('wsl-host-status-change')
  }

  /** Renew one accepted observation without rescanning every active agent. */
  observeStatusFreshness(status: AgentAwakeStatus): void {
    if (!this.statusLease.renew(status)) {
      return
    }
    if (this.effectiveMode() === 'auto' && this.lastPublishedStatus?.active !== true) {
      this.applyAwakeDecision('status-freshness', 1)
    }
  }

  /** Acquires a wake lease for in-process work (Pelago Direct turns or SOP Pipelines) with a 45s tail grace window. */
  acquireInProcessWorkLease(leaseKey: string): () => void {
    this.beginInProcessWorkLease(leaseKey)
    let released = false
    return () => {
      if (released) {
        return
      }
      released = true
      this.endInProcessWorkLease(leaseKey)
    }
  }

  beginInProcessWorkLease(leaseKey: string): void {
    this.inProcessLease.acquire(leaseKey)
    this.refresh('in-process-lease-acquired')
  }

  endInProcessWorkLease(leaseKey: string): void {
    if (this.inProcessLease.release(leaseKey)) {
      this.refresh('in-process-lease-released')
    }
  }

  syncInProcessWorkLeases(leaseKeys: Iterable<string>): void {
    this.inProcessLease.syncActive(leaseKeys)
    this.refresh('in-process-lease-sync')
  }

  getStatus(): ComputerAwakeStatus {
    const mode = this.effectiveMode()
    const workingAgentCount = this.getEligibleRunningStatusCount()
    return {
      mode,
      active: mode === 'on' || (mode === 'auto' && workingAgentCount > 0)
    }
  }

  /** Local agents this runtime has seen working recently, independent of the awake setting.
   *  WSL-host agents are left out: they run git inside their distro, not on this machine's repos. */
  getWorkingAgentCount(): number {
    return this.statusLease.countEligible() + this.inProcessLease.activeCount()
  }

  subscribe(listener: (status: ComputerAwakeStatus) => void): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  dispose(): void {
    this.statusLease.dispose()
    this.wslHostStatusLease.dispose()
    this.inProcessLease.dispose()
    this.unsubscribeResume?.()
    this.blockers.dispose()
  }

  private effectiveMode(): ComputerAwakeMode {
    return this.blockedByTeam ? 'off' : this.mode
  }

  private refresh(reason: string): void {
    const runningStatusCount = this.getEligibleRunningStatusCount()
    this.applyAwakeDecision(reason, runningStatusCount)
  }

  private applyAwakeDecision(reason: string, runningStatusCount: number): void {
    const mode = this.effectiveMode()
    const shouldBlock = mode === 'on' || (mode === 'auto' && runningStatusCount > 0)
    this.blockers.apply(shouldBlock, reason, runningStatusCount)
    this.publishStatus(shouldBlock)
  }

  private publishStatus(active: boolean): void {
    const status = { mode: this.effectiveMode(), active }
    if (
      this.lastPublishedStatus?.mode === status.mode &&
      this.lastPublishedStatus.active === status.active
    ) {
      return
    }
    this.lastPublishedStatus = status
    for (const listener of this.statusListeners) {
      listener(status)
    }
  }

  private getEligibleRunningStatusCount(): number {
    return (
      this.statusLease.countEligible() +
      this.wslHostStatusLease.countEligible() +
      this.inProcessLease.countEligible()
    )
  }
}
