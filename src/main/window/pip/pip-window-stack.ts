// Cross-Platform Non-Stealing Picture-in-Picture (PiP) Agent Monitor Stack coordinator.
import { app, type BrowserWindow, screen, type Rectangle } from 'electron'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import { sendToTrustedUIRenderer } from '../../ipc/ui'
import {
  PIP_CHANNELS,
  PIP_MAX_CURSOR_TRAIL_POINTS,
  PIP_RENDER_YIELD_MS,
  type PipActionResult,
  type PipCursorPoint,
  type PipMonitorItem,
  type PipMonitorUpsertInput,
  type PipMonitorWindowSnapshot
} from '../../../shared/window-surfaces/pip-monitor-types'
import { buildQuickChatAppearance } from '../quick-chat/quick-chat-state'
import {
  clearAllPipMonitorWebContents,
  unregisterPipMonitorWebContents
} from './pip-ipc-trust'
import {
  computePipStackLayout,
  PIP_CARD_HEIGHT,
  PIP_CARD_WIDTH,
  PipRenderYieldController
} from './pip-stack-layout'
import { createPipMonitorWindow } from './pip-window-factory'

export type PipMonitorCallbacks = {
  onEmergencyStop?: () => void | Promise<void>
  onTakeover?: () => void | Promise<void>
}

type PipEntry = {
  item: PipMonitorItem
  win: BrowserWindow | null
  wcId: number | null
  callbacks: PipMonitorCallbacks
  yieldController: PipRenderYieldController<PipMonitorWindowSnapshot>
}

const entries = new Map<string, PipEntry>()
let boundSettings: NativeSettingsProjection | null = null
let unsubscribeSettings: (() => void) | null = null

const resolveAppearance = () => buildQuickChatAppearance(boundSettings)

function resolveWorkArea(): Rectangle {
  try {
    return screen.getPrimaryDisplay().workArea
  } catch {
    return { x: 0, y: 0, width: 1280, height: 800 }
  }
}

export function isPipMonitorEnabled(): boolean {
  return boundSettings?.getSettings().pipMonitorEnabled !== false
}

export function bindPipMonitorStore(nativeSettings: NativeSettingsProjection | null): void {
  unsubscribeSettings?.()
  unsubscribeSettings = null
  boundSettings = nativeSettings
  if (!nativeSettings) {
    return
  }
  unsubscribeSettings = nativeSettings.onSettingsChanged((updates, settings) => {
    if ('pipMonitorEnabled' in updates && settings.pipMonitorEnabled === false) {
      disposeAllPipMonitors()
      return
    }
    if ('theme' in updates || 'appearanceBuiltInPalette' in updates || 'uiLanguage' in updates) {
      broadcastAllSnapshots(true)
    }
  })
}

function buildSnapshotFor(id: string): PipMonitorWindowSnapshot | null {
  const keys = Array.from(entries.keys())
  const idx = keys.indexOf(id)
  const entry = entries.get(id)
  if (!entry || idx === -1) {
    return null
  }
  return {
    item: { ...entry.item, cursorTrail: [...entry.item.cursorTrail] },
    stackIndex: idx,
    totalCount: keys.length,
    appearance: resolveAppearance()
  }
}

function broadcastStackToMain(): void {
  sendToTrustedUIRenderer(PIP_CHANNELS.stackChanged, listPipMonitors())
}

function broadcastAllSnapshots(immediate = false): void {
  for (const [id, entry] of entries) {
    const snap = buildSnapshotFor(id)
    if (snap) {
      entry.yieldController.enqueue(snap, { immediate })
    }
  }
}

function reflowPipWindows(): void {
  const ordered = Array.from(entries.values())
  const slots = computePipStackLayout(ordered.length, resolveWorkArea())
  for (let i = 0; i < ordered.length; i += 1) {
    const win = ordered[i]?.win
    const slot = slots[i]
    if (win && !win.isDestroyed() && slot) {
      win.setBounds(slot)
    }
  }
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0.5
  }
  return Math.max(0, Math.min(1, value))
}

export function upsertPipMonitor(
  input: PipMonitorUpsertInput,
  callbacks: PipMonitorCallbacks = {},
  options: { spawnWindow?: boolean; yieldMs?: number } = {}
): PipMonitorItem | null {
  if (!isPipMonitorEnabled()) {
    return null
  }
  const id = input.id.trim()
  if (!id) {
    return null
  }
  const now = Date.now()
  let entry = entries.get(id)
  const nextTrail = entry ? [...entry.item.cursorTrail] : []
  if (input.cursorPoint) {
    const point: PipCursorPoint = {
      x: clampUnit(input.cursorPoint.x),
      y: clampUnit(input.cursorPoint.y),
      action: input.cursorPoint.action,
      timestamp: input.cursorPoint.timestamp || now
    }
    nextTrail.push(point)
    if (nextTrail.length > PIP_MAX_CURSOR_TRAIL_POINTS) {
      nextTrail.splice(0, nextTrail.length - PIP_MAX_CURSOR_TRAIL_POINTS)
    }
  }

  if (!entry) {
    const item: PipMonitorItem = {
      id,
      kind: input.kind,
      title: input.title,
      subtitle: input.subtitle,
      agentName: input.agentName,
      sessionId: input.sessionId,
      profileId: input.profileId,
      currentUrl: input.currentUrl,
      status: input.status ?? 'active',
      frame: input.frame ?? null,
      cursorTrail: nextTrail,
      updatedAt: now
    }
    const yieldController = new PipRenderYieldController<PipMonitorWindowSnapshot>(
      (snapshot) => {
        const live = entries.get(id)
        if (live?.win && !live.win.isDestroyed() && !live.win.webContents.isDestroyed()) {
          live.win.webContents.send(PIP_CHANNELS.snapshotChanged, snapshot)
        }
      },
      { yieldMs: options.yieldMs ?? PIP_RENDER_YIELD_MS }
    )
    entry = { item, win: null, wcId: null, callbacks, yieldController }
    entries.set(id, entry)
    if (options.spawnWindow !== false && app.isReady()) {
      const slots = computePipStackLayout(entries.size, resolveWorkArea())
      const slot = slots[entries.size - 1] ?? {
        x: 0,
        y: 0,
        width: PIP_CARD_WIDTH,
        height: PIP_CARD_HEIGHT
      }
      entry.win = createPipMonitorWindow({
        id,
        bounds: slot,
        nativeSettings: boundSettings,
        getSnapshot: () => buildSnapshotFor(id),
        onClosed: (closedWin) => {
          const live = entries.get(id)
          if (live && live.win === closedWin) {
            live.win = null
            live.wcId = null
            live.yieldController.dispose()
            entries.delete(id)
            reflowPipWindows()
            broadcastStackToMain()
          }
        }
      })
      entry.wcId = entry.win.webContents.id
      reflowPipWindows()
    }
    broadcastStackToMain()
  } else {
    entry.item = {
      ...entry.item,
      title: input.title || entry.item.title,
      subtitle: input.subtitle !== undefined ? input.subtitle : entry.item.subtitle,
      agentName: input.agentName !== undefined ? input.agentName : entry.item.agentName,
      sessionId: input.sessionId !== undefined ? input.sessionId : entry.item.sessionId,
      profileId: input.profileId !== undefined ? input.profileId : entry.item.profileId,
      currentUrl: input.currentUrl !== undefined ? input.currentUrl : entry.item.currentUrl,
      status: input.status ?? entry.item.status,
      frame: input.frame !== undefined ? input.frame : entry.item.frame,
      cursorTrail: nextTrail,
      updatedAt: now
    }
    if (callbacks.onEmergencyStop) {
      entry.callbacks.onEmergencyStop = callbacks.onEmergencyStop
    }
    if (callbacks.onTakeover) {
      entry.callbacks.onTakeover = callbacks.onTakeover
    }
    const snap = buildSnapshotFor(id)
    if (snap) {
      entry.yieldController.enqueue(snap)
    }
    broadcastStackToMain()
  }
  return { ...entry.item, cursorTrail: [...entry.item.cursorTrail] }
}

export function getPipMonitorSnapshot(id: string): PipMonitorWindowSnapshot | null {
  return buildSnapshotFor(id)
}

export function listPipMonitors(): PipMonitorItem[] {
  return Array.from(entries.values()).map((entry) => ({
    ...entry.item,
    cursorTrail: [...entry.item.cursorTrail]
  }))
}

export function removePipMonitor(id: string): boolean {
  const entry = entries.get(id)
  if (!entry) {
    return false
  }
  entries.delete(id)
  entry.yieldController.dispose()
  if (entry.wcId !== null) {
    unregisterPipMonitorWebContents(entry.wcId)
  }
  if (entry.win && !entry.win.isDestroyed()) {
    entry.win.destroy()
  }
  reflowPipWindows()
  broadcastStackToMain()
  return true
}

export async function triggerPipEmergencyStop(id: string): Promise<PipActionResult> {
  const entry = entries.get(id)
  if (!entry) {
    return { ok: false, id, action: 'emergency-stop', reason: 'not-found' }
  }
  entry.item.status = 'stopped'
  entry.item.updatedAt = Date.now()
  const onStop = entry.callbacks.onEmergencyStop
  removePipMonitor(id)
  if (onStop) {
    await Promise.resolve(onStop()).catch(() => undefined)
  }
  return { ok: true, id, action: 'emergency-stop' }
}

export async function triggerPipTakeover(id: string): Promise<PipActionResult> {
  const entry = entries.get(id)
  if (!entry) {
    return { ok: false, id, action: 'takeover', reason: 'not-found' }
  }
  entry.item.status = 'taken-over'
  entry.item.updatedAt = Date.now()
  const onTakeover = entry.callbacks.onTakeover
  removePipMonitor(id)
  if (onTakeover) {
    await Promise.resolve(onTakeover()).catch(() => undefined)
  }
  return { ok: true, id, action: 'takeover' }
}

export function disposeAllPipMonitors(): void {
  const all = Array.from(entries.values())
  entries.clear()
  clearAllPipMonitorWebContents()
  for (const entry of all) {
    entry.yieldController.dispose()
    if (entry.win && !entry.win.isDestroyed()) {
      entry.win.destroy()
    }
  }
  broadcastStackToMain()
}
