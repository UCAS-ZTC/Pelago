// Pure stack layout & 1200ms render-yield throttle primitives for the Non-Stealing PiP Monitor Stack.
import type { Rectangle } from 'electron'
import { PIP_RENDER_YIELD_MS } from '../../../shared/window-surfaces/pip-monitor-types'

export const PIP_CARD_WIDTH = 320
export const PIP_CARD_HEIGHT = 216
export const PIP_EDGE_MARGIN = 16
export const PIP_STACK_GAP = 12

export type PipStackSlotBounds = {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Computes non-overlapping bottom-right stack bounds for `count` active PiP monitors,
 * clamped strictly inside `workArea` (wrapping cleanly into adjacent left columns when needed).
 */
export function computePipStackLayout(
  count: number,
  workArea: Rectangle,
  options: {
    cardWidth?: number
    cardHeight?: number
    margin?: number
    gap?: number
  } = {}
): PipStackSlotBounds[] {
  if (count <= 0) {
    return []
  }
  const margin = options.margin ?? PIP_EDGE_MARGIN
  const gap = options.gap ?? PIP_STACK_GAP
  const availW = Math.max(200, workArea.width - margin * 2)
  const availH = Math.max(140, workArea.height - margin * 2)
  const width = Math.min(options.cardWidth ?? PIP_CARD_WIDTH, availW)
  const height = Math.min(options.cardHeight ?? PIP_CARD_HEIGHT, availH)

  const maxRows = Math.max(1, Math.floor((availH + gap) / (height + gap)))
  const maxCols = Math.max(1, Math.floor((availW + gap) / (width + gap)))

  const slots: PipStackSlotBounds[] = []
  for (let i = 0; i < count; i += 1) {
    const col = Math.min(Math.floor(i / maxRows), maxCols - 1)
    const row = i % maxRows
    const rawX = workArea.x + workArea.width - margin - width - col * (width + gap)
    const rawY = workArea.y + workArea.height - margin - height - row * (height + gap)
    const x = Math.max(workArea.x + margin, Math.min(rawX, workArea.x + workArea.width - margin - width))
    const y = Math.max(workArea.y + margin, Math.min(rawY, workArea.y + workArea.height - margin - height))
    slots.push({
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height)
    })
  }
  return slots
}

/**
 * 1200ms render-yield throttle per PiP monitor window: guarantees PiP frame repaints
 * never exceed 1 flush per `yieldMs` (default 1200ms) so host apps stay responsive.
 * Uses single-shot `setTimeout` (no recurring intervals) and coalesces intermediate payloads.
 */
export class PipRenderYieldController<TPayload> {
  private readonly yieldMs: number
  private readonly now: () => number
  private readonly deliver: (payload: TPayload) => void
  private lastDeliveredAt = Number.NEGATIVE_INFINITY
  private pendingPayload: TPayload | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(
    deliver: (payload: TPayload) => void,
    options: { yieldMs?: number; now?: () => number } = {}
  ) {
    this.deliver = deliver
    this.yieldMs = options.yieldMs ?? PIP_RENDER_YIELD_MS
    this.now = options.now ?? Date.now
  }

  enqueue(payload: TPayload, options: { immediate?: boolean } = {}): boolean {
    if (this.disposed) {
      return false
    }
    const elapsed = this.now() - this.lastDeliveredAt
    if (options.immediate === true || elapsed >= this.yieldMs) {
      this.clearTimer()
      this.pendingPayload = null
      this.lastDeliveredAt = this.now()
      this.deliver(payload)
      return true
    }

    this.pendingPayload = payload
    if (!this.timer) {
      const delay = Math.max(1, this.yieldMs - elapsed)
      this.timer = setTimeout(() => {
        this.timer = null
        if (this.disposed || this.pendingPayload === null) {
          return
        }
        const next = this.pendingPayload
        this.pendingPayload = null
        this.lastDeliveredAt = this.now()
        this.deliver(next)
      }, delay)
      this.timer.unref?.()
    }
    return false
  }

  cancel(): void {
    this.clearTimer()
    this.pendingPayload = null
  }

  dispose(): void {
    this.disposed = true
    this.cancel()
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}
