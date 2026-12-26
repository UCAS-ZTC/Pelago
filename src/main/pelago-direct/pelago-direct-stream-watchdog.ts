// Event-loop-aware dual-layer stream watchdog with keepalive dead-socket detection & approval pause/resume.
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import {
  DirectStreamWatchdogError,
  isRealStreamActivityEvent,
  type DirectStreamWatchdogOptions,
  type DirectStreamWatchdogReason
} from './pelago-direct-stream-watchdog-events'

export {
  DirectStreamWatchdogError,
  isRealStreamActivityEvent,
  type DirectStreamWatchdogOptions,
  type DirectStreamWatchdogReason
} from './pelago-direct-stream-watchdog-events'

export const DEFAULT_STREAM_PRIMARY_IDLE_MS = 120_000
export const DEFAULT_KEEPALIVE_DEAD_SOCKET_MS = 45_000
export const DEFAULT_MAX_EVENT_LOOP_GRACE_STRIKES = 3
const DEFAULT_PROBE_INTERVAL_MS = 500
const MIN_STALL_NOISE_MS = 50
const DEFAULT_PAUSE_POLL_MS = 1_000

type LayerTimer = {
  timer: ReturnType<typeof setTimeout> | null
  armedAtMono: number
  scheduledDelayMs: number
  remainingMs: number
  blockedBaselineMs: number
}

const emptyLayer = (): LayerTimer => ({
  timer: null,
  armedAtMono: 0,
  scheduledDelayMs: 0,
  remainingMs: 0,
  blockedBaselineMs: 0
})

/** Dual-layer event-loop-aware watchdog: primary idle (deltas only), keepalive dead-socket, pause/resume, 3 grace strikes. */
export class DirectStreamWatchdog {
  readonly controller = new AbortController()
  private readonly primaryMs: number
  private readonly keepaliveMs: number
  private readonly maxGraceStrikes: number
  private readonly probeIntervalMs: number
  private readonly isExternallyPaused?: () => boolean
  private readonly nowMono: () => number
  private readonly onTimeout?: (error: DirectStreamWatchdogError) => void
  private primary = emptyLayer()
  private keepalive = emptyLayer()
  private probeTimer: ReturnType<typeof setTimeout> | null = null
  private externalPausePollTimer: ReturnType<typeof setTimeout> | null = null
  private lastProbeMono = 0
  private cumulativeBlockedMs = 0
  private sawKeepalive = false
  private pauseDepth = 0
  private externalPaused = false
  private graceStrikesUsed = 0
  private started = false
  private disposed = false
  private timeoutError: DirectStreamWatchdogError | null = null

  constructor(options: DirectStreamWatchdogOptions = {}) {
    const p = options.primaryIdleTimeoutMs ?? DEFAULT_STREAM_PRIMARY_IDLE_MS
    this.primaryMs = Number.isFinite(p) && p > 0 ? Math.floor(p) : 0
    const k = options.keepaliveDeadSocketMs ?? DEFAULT_KEEPALIVE_DEAD_SOCKET_MS
    this.keepaliveMs = Number.isFinite(k) && k > 0 && k < this.primaryMs ? Math.floor(k) : 0
    const g = options.maxEventLoopGraceStrikes ?? DEFAULT_MAX_EVENT_LOOP_GRACE_STRIKES
    this.maxGraceStrikes = Number.isFinite(g) && g >= 0 ? Math.floor(g) : 0
    const pr = options.eventLoopProbeIntervalMs ?? DEFAULT_PROBE_INTERVAL_MS
    this.probeIntervalMs = Number.isFinite(pr) && pr >= 20 ? Math.floor(pr) : 500
    this.isExternallyPaused = options.isExternallyPaused
    this.nowMono = options.nowMono ?? (() => performance.now())
    this.onTimeout = options.onTimeout
  }

  get signal(): AbortSignal { return this.controller.signal }
  get error(): DirectStreamWatchdogError | null { return this.timeoutError }
  getGraceStrikesUsed(): number { return this.graceStrikesUsed }
  isPaused(): boolean { return this.pauseDepth > 0 || this.externalPaused || this.isExternallyPaused?.() === true }

  start(): void {
    if (this.started || this.disposed) { return }
    this.started = true
    if (this.pauseDepth > 0) { return }
    if (this.isExternallyPaused?.()) {
      this.enterExternalPausePoll()
      return
    }
    this.startProbe()
    this.armLayer('primary', this.primaryMs)
  }

  notifyRealActivity(): void {
    if (this.disposed || this.timeoutError) { return }
    if (!this.started) { this.start() }
    this.graceStrikesUsed = 0
    if (this.isPaused()) {
      this.primary.remainingMs = this.primaryMs
      if (this.sawKeepalive && this.keepaliveMs > 0) { this.keepalive.remainingMs = this.keepaliveMs }
      return
    }
    this.armLayer('primary', this.primaryMs)
    if (this.sawKeepalive && this.keepaliveMs > 0) { this.armLayer('keepalive', this.keepaliveMs) }
  }

  notifyKeepalive(): void {
    if (this.disposed || this.timeoutError) { return }
    if (!this.started) { this.start() }
    this.sawKeepalive = true
    if (this.keepaliveMs <= 0) { return }
    if (this.isPaused()) {
      this.keepalive.remainingMs = this.keepaliveMs
      return
    }
    this.armLayer('keepalive', this.keepaliveMs)
  }

  observeEvent(ev: ModelFabricStreamEvent): void {
    if (isRealStreamActivityEvent(ev)) { this.notifyRealActivity() }
  }

  pause(): () => void {
    if (this.disposed) { return () => undefined }
    if (this.pauseDepth === 0) {
      this.freezeActiveTimers()
    }
    this.pauseDepth += 1
    let released = false
    return () => {
      if (!released) {
        released = true
        this.resume()
      }
    }
  }

  resume(): void {
    if (this.disposed || this.pauseDepth === 0) { return }
    this.pauseDepth -= 1
    if (this.pauseDepth > 0 || !this.started || this.timeoutError) { return }
    if (this.isExternallyPaused?.()) {
      this.enterExternalPausePoll()
      return
    }
    if (this.externalPaused) { return }
    this.startProbe()
    if (this.primaryMs > 0) {
      this.armLayer('primary', this.primary.remainingMs > 0 ? this.primary.remainingMs : this.primaryMs)
    }
    if (this.sawKeepalive && this.keepaliveMs > 0) {
      this.armLayer('keepalive', this.keepalive.remainingMs > 0 ? this.keepalive.remainingMs : this.keepaliveMs)
    }
  }

  recordEventLoopStallMs(stallMs: number): void {
    if (Number.isFinite(stallMs) && stallMs >= MIN_STALL_NOISE_MS) {
      this.cumulativeBlockedMs += stallMs
    }
  }

  dispose(): void {
    if (this.disposed) { return }
    this.disposed = true
    for (const layer of [this.primary, this.keepalive]) {
      if (layer.timer !== null) {
        clearTimeout(layer.timer)
        layer.timer = null
      }
    }
    this.stopExternalPausePoll()
    this.stopProbe()
  }

  private freezeActiveTimers(): void {
    const now = this.nowMono()
    this.stopProbe()
    for (const layer of [this.primary, this.keepalive]) {
      if (layer.timer !== null) {
        layer.remainingMs = Math.max(1, layer.scheduledDelayMs - Math.max(0, now - layer.armedAtMono))
        clearTimeout(layer.timer)
        layer.timer = null
      }
    }
  }

  private enterExternalPausePoll(): void {
    this.externalPaused = true
    this.freezeActiveTimers()
    if (this.externalPausePollTimer !== null || this.disposed || this.timeoutError) { return }
    const activeMin = this.sawKeepalive && this.keepaliveMs > 0 ? this.keepaliveMs : this.primaryMs
    const pollMs = Math.max(10, Math.min(DEFAULT_PAUSE_POLL_MS, activeMin || DEFAULT_PAUSE_POLL_MS))
    const poll = (): void => {
      if (this.disposed || this.timeoutError) {
        this.externalPausePollTimer = null
        return
      }
      this.externalPausePollTimer = setTimeout(() => {
        this.externalPausePollTimer = null
        if (this.disposed || this.timeoutError) { return }
        if (this.isExternallyPaused?.()) {
          poll()
          return
        }
        this.externalPaused = false
        if (this.pauseDepth > 0 || !this.started) { return }
        this.startProbe()
        if (this.primaryMs > 0) { this.armLayer('primary', this.primaryMs) }
        if (this.sawKeepalive && this.keepaliveMs > 0) { this.armLayer('keepalive', this.keepaliveMs) }
      }, pollMs)
      this.externalPausePollTimer.unref?.()
    }
    poll()
  }

  private stopExternalPausePoll(): void {
    if (this.externalPausePollTimer !== null) {
      clearTimeout(this.externalPausePollTimer)
      this.externalPausePollTimer = null
    }
  }

  private startProbe(): void {
    if (this.probeTimer !== null || this.disposed || this.primaryMs <= 0) { return }
    this.lastProbeMono = this.nowMono()
    const tick = (): void => {
      if (this.disposed || this.pauseDepth > 0 || this.externalPaused || this.timeoutError) {
        this.probeTimer = null
        return
      }
      this.probeTimer = setTimeout(() => {
        this.probeTimer = null
        if (this.disposed || this.pauseDepth > 0 || this.externalPaused || this.timeoutError) { return }
        const now = this.nowMono()
        const lag = Math.max(0, now - this.lastProbeMono - this.probeIntervalMs)
        this.lastProbeMono = now
        if (lag >= MIN_STALL_NOISE_MS) { this.cumulativeBlockedMs += lag }
        tick()
      }, this.probeIntervalMs)
      this.probeTimer.unref?.()
    }
    tick()
  }

  private stopProbe(): void {
    if (this.probeTimer !== null) {
      clearTimeout(this.probeTimer)
      this.probeTimer = null
    }
  }

  private armLayer(kind: 'primary' | 'keepalive', delayMs: number): void {
    const layer = kind === 'primary' ? this.primary : this.keepalive
    if (layer.timer !== null) {
      clearTimeout(layer.timer)
      layer.timer = null
    }
    if (this.disposed || this.timeoutError || delayMs <= 0) { return }
    layer.armedAtMono = this.nowMono()
    layer.scheduledDelayMs = delayMs
    layer.remainingMs = delayMs
    layer.blockedBaselineMs = this.cumulativeBlockedMs
    layer.timer = setTimeout(() => {
      layer.timer = null
      this.handleLayerFire(kind)
    }, delayMs)
    layer.timer.unref?.()
  }

  private handleLayerFire(kind: 'primary' | 'keepalive'): void {
    if (this.disposed || this.timeoutError || this.pauseDepth > 0) { return }
    const layer = kind === 'primary' ? this.primary : this.keepalive
    const fullMs = kind === 'primary' ? this.primaryMs : this.keepaliveMs
    if (this.isExternallyPaused?.()) {
      layer.remainingMs = fullMs
      this.enterExternalPausePoll()
      return
    }
    const overrunMs = Math.max(0, this.nowMono() - layer.armedAtMono - layer.scheduledDelayMs)
    const probedMs = Math.max(0, this.cumulativeBlockedMs - layer.blockedBaselineMs)
    if (Math.max(overrunMs, probedMs) >= Math.max(MIN_STALL_NOISE_MS, layer.scheduledDelayMs * 0.5)) {
      if (this.graceStrikesUsed < this.maxGraceStrikes) {
        this.graceStrikesUsed += 1
        this.armLayer(kind, fullMs)
        return
      }
      this.triggerAbort(kind, fullMs, true)
      return
    }
    this.triggerAbort(kind, fullMs, false)
  }

  private triggerAbort(kind: 'primary' | 'keepalive', thresholdMs: number, localStall: boolean): void {
    const code: DirectStreamWatchdogReason =
      kind === 'keepalive' ? 'keepalive_dead_socket' : 'stream_idle_timeout'
    const err = new DirectStreamWatchdogError(code, thresholdMs, localStall, this.graceStrikesUsed)
    this.timeoutError = err
    this.dispose()
    try { this.onTimeout?.(err) } catch { /* ignore diagnostic errors */ }
    this.controller.abort(err)
  }
}
