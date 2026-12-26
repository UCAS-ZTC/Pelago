// Strict least-privilege IPC sender guard for Non-Stealing PiP Monitor windows.
// PiP windows are NEVER admitted by main-only, main-and-space, or all-trusted-ui scopes;
// each PiP window is bound to its own `monitorId` and admitted ONLY on minimal pip:* channels.
import type { WebContents } from 'electron'
import {
  isTrustedRendererFrameUrl,
  type TrustedIpcSenderEvent
} from '../../ipc/renderer-requests/main-renderer-sender-trust'

const pipMonitorIdByWebContentsId = new Map<number, string>()

export function registerPipMonitorWebContents(webContentsId: number, monitorId: string): void {
  pipMonitorIdByWebContentsId.set(webContentsId, monitorId)
}

export function unregisterPipMonitorWebContents(webContentsId: number): void {
  pipMonitorIdByWebContentsId.delete(webContentsId)
}

export function clearAllPipMonitorWebContents(): void {
  pipMonitorIdByWebContentsId.clear()
}

export function isPipMonitorRenderer(
  sender: Pick<WebContents, 'id' | 'isDestroyed' | 'getType'> | null | undefined
): boolean {
  if (!sender || sender.isDestroyed() || sender.getType() !== 'window') {
    return false
  }
  return pipMonitorIdByWebContentsId.has(sender.id)
}

export function getPipMonitorIdForSender(
  sender: Pick<WebContents, 'id' | 'isDestroyed' | 'getType'> | null | undefined
): string | null {
  if (!sender || !isPipMonitorRenderer(sender)) {
    return null
  }
  return pipMonitorIdByWebContentsId.get(sender.id) ?? null
}

function readPipSurfaceParams(
  rawUrl: string | undefined
): { surface: string | null; monitorId: string | null } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { surface: null, monitorId: null }
  }
  try {
    const parsed = new URL(rawUrl)
    return {
      surface: parsed.searchParams.get('surface'),
      monitorId: parsed.searchParams.get('monitorId')
    }
  } catch {
    return { surface: null, monitorId: null }
  }
}

/**
 * Verifies the IPC sender is a live PiP monitor window's mainFrame loaded from `popout.html?surface=pip`
 * and returns the monitor ID bound to that window.
 */
export function assertPipMonitorIpcSender(
  event: TrustedIpcSenderEvent | null | undefined,
  channel: string,
  requestedMonitorId?: string
): string {
  const sender = event?.sender
  const boundMonitorId = getPipMonitorIdForSender(sender)
  if (!sender || !boundMonitorId) {
    throw new Error(
      `Unauthorized IPC sender for ${channel} (requires PiP monitor trusted main frame).`
    )
  }
  if (!event.senderFrame || event.senderFrame !== sender.mainFrame) {
    throw new Error(`Unauthorized IPC subframe sender for ${channel}.`)
  }
  const frameUrl =
    typeof event.senderFrame.url === 'string' && event.senderFrame.url.length > 0
      ? event.senderFrame.url
      : sender.getURL()
  const params = readPipSurfaceParams(frameUrl)
  if (
    !isTrustedRendererFrameUrl(frameUrl, ['popout.html']) ||
    params.surface !== 'pip' ||
    (params.monitorId !== null && params.monitorId !== boundMonitorId)
  ) {
    throw new Error(`Unauthorized PiP surface URL for ${channel}.`)
  }
  if (requestedMonitorId !== undefined && requestedMonitorId !== boundMonitorId) {
    throw new Error(`PiP monitor ${boundMonitorId} may not act on monitor ${requestedMonitorId}.`)
  }
  return boundMonitorId
}
