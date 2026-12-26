// Bridges Controlled Built-in Browser automation into the Non-Stealing PiP Monitor Stack.
import type {
  ControlledBrowserActionRequest,
  ControlledBrowserActionResponse
} from '../pelago-direct/pelago-direct-browser-port'
import {
  PIP_RENDER_YIELD_MS,
  type PipCursorPoint,
  type PipFrameSnapshot
} from '../../shared/window-surfaces/pip-monitor-types'
import {
  disposeAllPipMonitors,
  isPipMonitorEnabled,
  removePipMonitor,
  upsertPipMonitor
} from '../window/pip/pip-window-stack'
import { openOwnerControlledBrowserWindow } from './electron-controlled-browser-login'
import type { BotBrowserPageState } from './electron-controlled-browser-page'

const lastCaptureBySession = new Map<string, number>()

function monitorIdForSession(sessionId: string): string {
  return `browser:${sessionId}`
}

function cursorHintForAction(request: ControlledBrowserActionRequest): PipCursorPoint | null {
  const now = Date.now()
  if (request.kind === 'click') {
    return { x: 0.52, y: 0.44, action: 'click', timestamp: now }
  }
  if (request.kind === 'type') {
    return { x: 0.48, y: 0.52, action: 'type', timestamp: now }
  }
  if (request.kind === 'scroll') {
    return { x: 0.5, y: request.direction === 'up' ? 0.28 : 0.72, action: 'scroll', timestamp: now }
  }
  if (request.kind === 'open') {
    return { x: 0.5, y: 0.2, action: 'move', timestamp: now }
  }
  return null
}

async function captureThrottledThumbnail(
  page: BotBrowserPageState,
  response: ControlledBrowserActionResponse
): Promise<PipFrameSnapshot | null> {
  const now = Date.now()
  if (response.ok && response.image) {
    lastCaptureBySession.set(page.sessionId, now)
    return {
      dataUrl: `data:${response.image.mediaType};base64,${response.image.data}`,
      width: response.image.width,
      height: response.image.height,
      capturedAt: now
    }
  }
  const prev = lastCaptureBySession.get(page.sessionId) ?? 0
  if (now - prev < PIP_RENDER_YIELD_MS) {
    return null
  }
  if (page.disposed || page.win.isDestroyed() || page.win.webContents.isDestroyed()) {
    return null
  }
  lastCaptureBySession.set(page.sessionId, now)
  try {
    const img = await page.win.webContents.capturePage()
    const resized = img.resize({ width: 480 })
    const size = resized.getSize()
    const jpeg = resized.toJPEG(72)
    return {
      dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
      width: size.width,
      height: size.height,
      capturedAt: now
    }
  } catch {
    return null
  }
}

export async function publishControlledBrowserPipUpdate(
  page: BotBrowserPageState,
  request: ControlledBrowserActionRequest,
  response: ControlledBrowserActionResponse,
  onEmergencyStop: () => void
): Promise<void> {
  if (!isPipMonitorEnabled() || page.disposed) {
    return
  }
  const frame = await captureThrottledThumbnail(page, response)
  const title = (response.ok ? response.pageTitle : page.pageTitle) || 'Controlled Browser'
  const currentUrl = (response.ok ? response.currentUrl : page.currentUrl) || ''
  const monitorId = monitorIdForSession(page.sessionId)
  upsertPipMonitor(
    {
      id: monitorId,
      kind: 'browser',
      title,
      subtitle: currentUrl,
      sessionId: page.sessionId,
      profileId: page.profileId,
      currentUrl,
      status: 'active',
      ...(frame ? { frame } : {}),
      cursorPoint: cursorHintForAction(request)
    },
    {
      onEmergencyStop,
      onTakeover: async () => {
        onEmergencyStop()
        await openOwnerControlledBrowserWindow({
          url: currentUrl || undefined,
          profileId: page.profileId
        })
      }
    }
  )
}

export function clearControlledBrowserPipMonitor(sessionId: string): void {
  lastCaptureBySession.delete(sessionId)
  removePipMonitor(monitorIdForSession(sessionId))
}

export function clearAllControlledBrowserPipMonitors(): void {
  lastCaptureBySession.clear()
  disposeAllPipMonitors()
}
