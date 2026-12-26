// Electron-free shared contracts for the Cross-Platform Non-Stealing PiP Agent Monitor Stack.
import type { WindowSurfaceAppearance } from './quick-chat-types'

export const PIP_RENDER_YIELD_MS = 1200
export const PIP_MAX_CURSOR_TRAIL_POINTS = 12

export type PipMonitorKind = 'browser' | 'computer'
export type PipMonitorStatus = 'active' | 'paused' | 'stopped' | 'taken-over'
export type PipCursorAction = 'move' | 'click' | 'type' | 'scroll'

export type PipCursorPoint = {
  /** Normalized horizontal coordinate in [0, 1]. */
  x: number
  /** Normalized vertical coordinate in [0, 1]. */
  y: number
  action: PipCursorAction
  timestamp: number
}

export type PipFrameSnapshot = {
  dataUrl: string
  width: number
  height: number
  capturedAt: number
}

export type PipMonitorItem = {
  id: string
  kind: PipMonitorKind
  title: string
  subtitle?: string
  agentName?: string
  sessionId?: string
  profileId?: string
  currentUrl?: string
  status: PipMonitorStatus
  frame: PipFrameSnapshot | null
  cursorTrail: PipCursorPoint[]
  updatedAt: number
}

export type PipMonitorUpsertInput = {
  id: string
  kind: PipMonitorKind
  title: string
  subtitle?: string
  agentName?: string
  sessionId?: string
  profileId?: string
  currentUrl?: string
  status?: PipMonitorStatus
  frame?: PipFrameSnapshot | null
  cursorPoint?: PipCursorPoint | null
}

export type PipMonitorWindowSnapshot = {
  item: PipMonitorItem
  stackIndex: number
  totalCount: number
  appearance: WindowSurfaceAppearance
}

export type PipActionResult = {
  ok: boolean
  id: string
  action: 'emergency-stop' | 'takeover' | 'dismiss'
  reason?: string
}

export const PIP_CHANNELS = {
  // Main-window control channels ('main-only')
  list: 'pip:list',
  upsert: 'pip:upsert',
  remove: 'pip:remove',
  disposeAll: 'pip:disposeAll',
  // PiP-window & main-window action channels
  getSnapshot: 'pip:getSnapshot',
  emergencyStop: 'pip:emergencyStop',
  takeover: 'pip:takeover',
  dismiss: 'pip:dismiss',
  // Push events
  snapshotChanged: 'pip:snapshotChanged',
  stackChanged: 'pip:stackChanged'
} as const
