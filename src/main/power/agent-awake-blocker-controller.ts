// Low-level powerSaveBlocker & macOS/Linux OS sleep assertion controller extracted from AgentAwakeService.
import { LinuxLidSleepAssertion } from './linux-lid-sleep-assertion'
import { MacosSystemSleepAssertion } from './macos-system-sleep-assertion'

export type PowerSaveBlockerAdapter = {
  start: (type: 'prevent-app-suspension' | 'prevent-display-sleep') => number
  stop: (id: number) => void
  isStarted: (id: number) => boolean
}

export type PlatformAwakeAssertion = {
  start: (reason: string) => boolean | void
  stop: (reason: string) => void
  dispose: () => void
}

type Logger = Pick<Console, 'debug' | 'warn'>

export class AgentAwakeBlockerController {
  private blockerId: number | null = null
  private readonly linuxAssertion: PlatformAwakeAssertion
  private readonly macosAssertion: PlatformAwakeAssertion

  constructor(
    private readonly deps: {
      blocker: PowerSaveBlockerAdapter
      logger: Logger
      now: () => number
      platform: NodeJS.Platform
      getMode: () => string
      onAssertionFailure: (reason: string) => void
      linuxAssertion?: PlatformAwakeAssertion
      macosAssertion?: PlatformAwakeAssertion
    }
  ) {
    // Preventing Windows lid sleep requires changing the user's global power plan.
    this.linuxAssertion =
      deps.linuxAssertion ??
      new LinuxLidSleepAssertion({
        logger: deps.logger,
        now: deps.now,
        onUnexpectedFailure: deps.onAssertionFailure
      })
    this.macosAssertion =
      deps.macosAssertion ??
      new MacosSystemSleepAssertion({
        logger: deps.logger,
        now: deps.now,
        onUnexpectedFailure: deps.onAssertionFailure
      })
  }

  apply(shouldBlock: boolean, reason: string, runningStatusCount: number): void {
    if (shouldBlock) {
      const macosActive = this.runAssertion(this.macosAssertion, 'start', 'macOS system', reason)
      if (this.deps.platform !== 'darwin' || !macosActive) {
        this.startBlocker(reason, runningStatusCount)
      } else {
        this.stopBlocker('macos-assertion-active', runningStatusCount)
      }
      this.runAssertion(this.linuxAssertion, 'start', 'Linux lid', reason)
      return
    }
    this.stopBlocker(reason, runningStatusCount)
    this.runAssertion(this.macosAssertion, 'stop', 'macOS system', reason)
    this.runAssertion(this.linuxAssertion, 'stop', 'Linux lid', reason)
  }

  dispose(): void {
    this.stopBlocker('dispose')
    this.macosAssertion.dispose()
    this.linuxAssertion.dispose()
  }

  private runAssertion(
    assertion: PlatformAwakeAssertion,
    action: 'start' | 'stop',
    label: string,
    reason: string
  ): boolean {
    try {
      return assertion[action](reason) !== false
    } catch (err) {
      this.deps.logger.warn(`[agent-awake] failed to ${action} ${label} sleep assertion`, {
        reason,
        mode: this.deps.getMode(),
        error: err
      })
      return false
    }
  }

  private startBlocker(reason: string, runningStatusCount: number): void {
    if (this.blockerId !== null && this.reconcileBlocker('start-reconcile')) {
      return
    }
    try {
      const id = this.deps.blocker.start('prevent-display-sleep')
      this.blockerId = id
      this.reconcileBlocker('post-start')
    } catch (err) {
      this.deps.logger.warn('[agent-awake] failed to start blocker', {
        reason,
        mode: this.deps.getMode(),
        runningStatusCount,
        error: err
      })
    }
  }

  private stopBlocker(reason: string, runningStatusCount = 0): void {
    if (this.blockerId === null) {
      return
    }
    const id = this.blockerId
    try {
      this.deps.blocker.stop(id)
    } catch (err) {
      this.deps.logger.warn('[agent-awake] failed to stop blocker', {
        reason,
        mode: this.deps.getMode(),
        runningStatusCount,
        blockerId: id,
        error: err
      })
    }
    this.reconcileBlocker('post-stop')
  }

  private reconcileBlocker(reason: string): boolean {
    if (this.blockerId === null) {
      return false
    }
    const id = this.blockerId
    try {
      const isStarted = this.deps.blocker.isStarted(id)
      if (!isStarted) {
        this.blockerId = null
      }
      return isStarted
    } catch (err) {
      this.deps.logger.warn('[agent-awake] failed to reconcile blocker', {
        reason,
        blockerId: id,
        error: err
      })
      return true
    }
  }
}
