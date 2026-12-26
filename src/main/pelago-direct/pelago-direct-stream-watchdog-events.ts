// Watchdog error class, options types, and stream-event classifiers (cycle-free leaf module).
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'

export type DirectStreamWatchdogReason = 'stream_idle_timeout' | 'keepalive_dead_socket'

export type DirectStreamWatchdogOptions = {
  primaryIdleTimeoutMs?: number
  keepaliveDeadSocketMs?: number
  maxEventLoopGraceStrikes?: number
  eventLoopProbeIntervalMs?: number
  isExternallyPaused?: () => boolean
  nowMono?: () => number
  onTimeout?: (error: DirectStreamWatchdogError) => void
}

export class DirectStreamWatchdogError extends Error {
  constructor(
    readonly code: DirectStreamWatchdogReason,
    readonly thresholdMs: number,
    readonly localEventLoopStall: boolean,
    readonly graceStrikesUsed: number,
    message?: string
  ) {
    super(
      message ??
        (code === 'keepalive_dead_socket'
          ? `Upstream stream dead socket: no data or keepalives for ${thresholdMs}ms${localEventLoopStall ? ' (host event loop stalled)' : ''}.`
          : `Upstream stream idle timeout: no content/thinking/tool deltas for ${thresholdMs}ms${localEventLoopStall ? ' (host event loop stalled)' : ''}.`)
    )
    this.name = 'DirectStreamWatchdogError'
  }
}

/** True ONLY for real model output progress (non-empty content/thinking/tool deltas). */
export function isRealStreamActivityEvent(ev: ModelFabricStreamEvent): boolean {
  if (ev.kind === 'block_delta') {
    return ev.text.length > 0
  }
  if (ev.kind === 'block_start') {
    return ev.blockKind === 'tool_call'
  }
  return ev.kind === 'block_stop' && Boolean(ev.argsJson || ev.signature || ev.sealed || ev.thoughtSignature)
}

export function isKeepaliveStreamEvent(ev: ModelFabricStreamEvent): boolean {
  return ev.kind === 'keepalive'
}
