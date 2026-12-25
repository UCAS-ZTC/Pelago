import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WebContents } from 'electron'
import { desktopRendererHtmlPath } from '../../window/desktop-bundle-paths'
import { isDashboardPopoutRenderer } from '../../window/dashboard-popout-window'
import { isWorkspaceSpaceWindowRenderer } from '../../window/workspace-space-window'
import { isTrustedUIRenderer } from '../ui'

export type MainRendererSender = Pick<WebContents, 'id' | 'isDestroyed' | 'getType' | 'getURL'>

export type TrustedSenderScope = 'main-only' | 'main-and-space' | 'all-trusted-ui'
export type TrustedRendererRole = 'main' | 'space' | 'popout'

export type TrustedIpcSenderEvent = {
  sender: MainRendererSender & { mainFrame?: unknown }
  senderFrame: ({ url?: string } & object) | null
}

const ALL_TRUSTED_HTML_PAGES = ['index.html', 'space.html', 'popout.html'] as const
type TrustedHtmlPage = (typeof ALL_TRUSTED_HTML_PAGES)[number]

const ROLE_HTML_PAGE: Readonly<Record<TrustedRendererRole, TrustedHtmlPage>> = {
  main: 'index.html',
  space: 'space.html',
  popout: 'popout.html'
}

function normalizePathForCompare(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isTrustedMainRendererSender(
  sender: MainRendererSender,
  pinnedWebContentsId: number | null
): boolean {
  if (sender.isDestroyed() || sender.getType() !== 'window') {
    return false
  }
  if (pinnedWebContentsId != null) {
    return sender.id === pinnedWebContentsId
  }

  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (!rendererUrl) {
    // Packaged builds trust only the registered main-window ID, never arbitrary file:// documents.
    return false
  }
  try {
    return new URL(sender.getURL()).origin === new URL(rendererUrl).origin
  } catch {
    return false
  }
}

/** Verifies a frame URL belongs to the packaged renderer bundle directory (`file://`) or dev `ELECTRON_RENDERER_URL` origin. */
export function isTrustedRendererFrameUrl(
  rawUrl: string | undefined,
  allowedPages: readonly TrustedHtmlPage[] = ALL_TRUSTED_HTML_PAGES
): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return false
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    try {
      if (parsed.origin === new URL(devUrl).origin) {
        const pathname = parsed.pathname.toLowerCase()
        if (pathname === '/' || pathname === '') {
          return allowedPages.includes('index.html')
        }
        const leaf = path.posix.basename(pathname)
        if (leaf.endsWith('.html')) {
          return allowedPages.some((p) => p === leaf)
        }
        return true
      }
    } catch {
      // Fall through to packaged file:// check.
    }
  }
  if (parsed.protocol !== 'file:') {
    return false
  }
  try {
    const frameFile = normalizePathForCompare(fileURLToPath(parsed))
    const rendererDir = normalizePathForCompare(path.dirname(desktopRendererHtmlPath('index.html')))
    const rel = path.relative(rendererDir, frameFile)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      return false
    }
    const base = path.basename(frameFile).toLowerCase()
    return allowedPages.some((page) => page === base)
  } catch {
    return false
  }
}

/** Identifies a trusted main-frame Pelago UI sender (`main` | `space` | `popout`) allowed by `scope`, or `null`. */
export function classifyTrustedIpcSender(
  event: TrustedIpcSenderEvent | null | undefined,
  scope: TrustedSenderScope = 'main-only'
): TrustedRendererRole | null {
  const sender = event?.sender
  if (!sender || sender.isDestroyed() || sender.getType() !== 'window') {
    return null
  }
  if (!event.senderFrame || event.senderFrame !== sender.mainFrame) {
    return null
  }
  let role: TrustedRendererRole | null = null
  if (isTrustedUIRenderer(sender)) {
    role = 'main'
  } else if (
    (scope === 'main-and-space' || scope === 'all-trusted-ui') &&
    isWorkspaceSpaceWindowRenderer(sender as WebContents)
  ) {
    role = 'space'
  } else if (
    scope === 'all-trusted-ui' &&
    isDashboardPopoutRenderer(sender as WebContents)
  ) {
    role = 'popout'
  }
  if (!role) {
    return null
  }
  const frameUrl =
    typeof event.senderFrame.url === 'string' && event.senderFrame.url.length > 0
      ? event.senderFrame.url
      : sender.getURL()
  if (!isTrustedRendererFrameUrl(frameUrl, [ROLE_HTML_PAGE[role]])) {
    return null
  }
  return role
}

/** Enforces fail-closed Electron IPC sender trust (window identity, mainFrame equality, and renderer origin/bundle path). */
export function assertTrustedIpcSender(
  event: TrustedIpcSenderEvent | null | undefined,
  scope: TrustedSenderScope = 'main-only',
  channel?: string
): TrustedRendererRole {
  const role = classifyTrustedIpcSender(event, scope)
  if (!role) {
    throw new Error(
      channel
        ? `Unauthorized IPC sender for ${channel} (requires ${scope} trusted main frame).`
        : `Unauthorized IPC sender (requires ${scope} trusted main frame).`
    )
  }
  return role
}

const DESKTOP_TRUSTED_IPC_VERIFIER_KEY = Symbol.for('pelago.desktopTrustedIpcVerifier')
;(globalThis as Record<PropertyKey, unknown>)[DESKTOP_TRUSTED_IPC_VERIFIER_KEY] =
  assertTrustedIpcSender

export type TrustedIpcTier = TrustedSenderScope | 'trusted-desktop' | 'guest-explicit'

export type TrustedIpcHandleTarget = {
  handle: (
    channel: string,
    // oxlint-disable-next-line typescript/no-explicit-any -- Matches Electron IpcMain.handle and IpcHandleRegistrar signatures.
    listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown
  ) => void
  on?: (
    channel: string,
    // oxlint-disable-next-line typescript/no-explicit-any -- Matches Electron IpcMain.on listener signatures.
    listener: (event: Electron.IpcMainEvent, ...args: any[]) => void
  ) => void
}

function resolveTierScope(tier: TrustedIpcTier): TrustedSenderScope | null {
  if (tier === 'guest-explicit') {
    return null
  }
  return tier === 'trusted-desktop' ? 'all-trusted-ui' : tier
}

/**
 * Default-safe IPC registrar wrapper that requires an explicit sender trust tier
 * (`'main-only'` | `'trusted-desktop'` | `'main-and-space'` | `'all-trusted-ui'` | `'guest-explicit'`)
 * on every `handle`/`on` registration and enforces `assertTrustedIpcSender` before executing the handler.
 */
export function createTrustedIpcRegistrar(ipc: TrustedIpcHandleTarget) {
  return {
    handle: <TArgs extends unknown[], TResult>(
      channel: string,
      tier: TrustedIpcTier,
      listener: (event: Electron.IpcMainInvokeEvent, ...args: TArgs) => TResult
    ): void => {
      const scope = resolveTierScope(tier)
      ipc.handle(channel, async (event, ...args) => {
        if (scope !== null) {
          assertTrustedIpcSender(event as TrustedIpcSenderEvent, scope, channel)
        }
        return await listener(event, ...(args as TArgs))
      })
    },
    on: <TArgs extends unknown[]>(
      channel: string,
      tier: TrustedIpcTier,
      listener: (event: Electron.IpcMainEvent, ...args: TArgs) => void
    ): void => {
      if (!ipc.on) {
        throw new Error(`IPC target for ${channel} does not support .on()`)
      }
      const scope = resolveTierScope(tier)
      ipc.on(channel, (event, ...args) => {
        if (scope !== null && !classifyTrustedIpcSender(event as TrustedIpcSenderEvent, scope)) {
          return
        }
        listener(event, ...(args as TArgs))
      })
    }
  }
}
