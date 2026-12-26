// Strict least-privilege IPC sender guard for the Global Floating Quick Chat window.
// Quick Chat is NEVER admitted by main-only, main-and-space, or all-trusted-ui scopes;
// it is admitted ONLY on its minimal quickChat:* channels via this dedicated verifier.
import type { WebContents } from 'electron'
import {
  isTrustedRendererFrameUrl,
  type TrustedIpcSenderEvent
} from '../../ipc/renderer-requests/main-renderer-sender-trust'

let quickChatWebContentsId: number | null = null

export function setQuickChatWebContentsId(webContentsId: number | null): void {
  quickChatWebContentsId = webContentsId
}

export function clearQuickChatWebContentsId(webContentsId: number): void {
  if (quickChatWebContentsId === webContentsId) {
    quickChatWebContentsId = null
  }
}

export function isQuickChatRenderer(
  sender: Pick<WebContents, 'id' | 'isDestroyed' | 'getType'> | null | undefined
): boolean {
  if (!sender || sender.isDestroyed() || sender.getType() !== 'window') {
    return false
  }
  return quickChatWebContentsId !== null && sender.id === quickChatWebContentsId
}

function hasQuickChatSurfaceParam(rawUrl: string | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return false
  }
  try {
    const parsed = new URL(rawUrl)
    return parsed.searchParams.get('surface') === 'quick-chat'
  } catch {
    return false
  }
}

export function isTrustedQuickChatIpcEvent(
  event: TrustedIpcSenderEvent | null | undefined
): boolean {
  const sender = event?.sender
  if (!sender || !isQuickChatRenderer(sender)) {
    return false
  }
  if (!event.senderFrame || event.senderFrame !== sender.mainFrame) {
    return false
  }
  const frameUrl =
    typeof event.senderFrame.url === 'string' && event.senderFrame.url.length > 0
      ? event.senderFrame.url
      : sender.getURL()
  return (
    isTrustedRendererFrameUrl(frameUrl, ['popout.html']) && hasQuickChatSurfaceParam(frameUrl)
  )
}

export function assertQuickChatIpcSender(
  event: TrustedIpcSenderEvent | null | undefined,
  channel: string
): void {
  if (!isTrustedQuickChatIpcEvent(event)) {
    throw new Error(
      `Unauthorized IPC sender for ${channel} (requires Quick Chat trusted main frame).`
    )
  }
}
