// Electron-free trusted-sender registrar for orcad-reachable PTY IPC modules.
// Desktop main registers the verifier on globalThis when main-renderer-sender-trust.ts loads;
// when unregistered (e.g. isolated tests or headless), falls back to mainWindow identity or fails closed.
import type { PtyIpcSurface } from '../pty-host-bindings'
import type { PtyRendererDelivery } from '../session'
import { isMainWindowPtyIpcEvent } from './write-input'

const DESKTOP_TRUSTED_IPC_VERIFIER_KEY = Symbol.for('pelago.desktopTrustedIpcVerifier')
type DesktopTrustedIpcVerifier = (event: unknown, scope: 'main-only', channel: string) => unknown

export function assertTrustedPtyIpcEvent(
  event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent,
  channel: string,
  mainWindow?: PtyRendererDelivery
): void {
  const verifier = (globalThis as Record<PropertyKey, unknown>)[
    DESKTOP_TRUSTED_IPC_VERIFIER_KEY
  ] as DesktopTrustedIpcVerifier | undefined
  if (typeof verifier === 'function') {
    verifier(event, 'main-only', channel)
    return
  }
  if (mainWindow && isMainWindowPtyIpcEvent(event, mainWindow)) {
    return
  }
  throw new Error(
    `Unauthorized IPC sender for ${channel} (requires main-only trusted main frame).`
  )
}

export function isTrustedPtyIpcEvent(
  event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent,
  channel: string,
  mainWindow?: PtyRendererDelivery
): boolean {
  try {
    assertTrustedPtyIpcEvent(event, channel, mainWindow)
    return true
  } catch {
    return false
  }
}

export function createTrustedPtyIpcRegistrar(
  surface: PtyIpcSurface,
  mainWindow?: PtyRendererDelivery
) {
  return {
    handle: <TArgs extends unknown[], TResult>(
      channel: string,
      _tier: 'main-only',
      listener: (event: Electron.IpcMainInvokeEvent, ...args: TArgs) => TResult
    ): void => {
      surface.handle(channel, async (event, ...args) => {
        assertTrustedPtyIpcEvent(event, channel, mainWindow)
        return await listener(event, ...(args as TArgs))
      })
    },
    on: <TArgs extends unknown[]>(
      channel: string,
      _tier: 'main-only',
      listener: (event: Electron.IpcMainEvent, ...args: TArgs) => void
    ): void => {
      surface.on(channel, (event, ...args) => {
        if (!isTrustedPtyIpcEvent(event, channel, mainWindow)) {
          return
        }
        listener(event, ...(args as TArgs))
      })
    }
  }
}
