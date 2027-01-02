import type { App } from 'electron'

export const REGISTERED_PROTOCOL_SCHEMES = ['pelago', 'orca'] as const

type ProtocolRegistrationApp = Pick<
  App,
  | 'isPackaged'
  | 'isDefaultProtocolClient'
  | 'setAsDefaultProtocolClient'
  | 'getApplicationNameForProtocol'
>

/** An original Orca on this computer owns `orca://`; each start of Pelago must not take it away. */
function belongsToOrca(app: ProtocolRegistrationApp, scheme: string): boolean {
  if (scheme !== 'orca') {
    return false
  }
  try {
    return /^orca\b/i.test(app.getApplicationNameForProtocol('orca://'))
  } catch {
    return false
  }
}

function registerProtocol(app: ProtocolRegistrationApp, scheme: string): boolean {
  try {
    if (app.isDefaultProtocolClient(scheme) || belongsToOrca(app, scheme)) {
      return false
    }
    return app.setAsDefaultProtocolClient(scheme)
  } catch (error) {
    console.warn(`[protocol] Failed to register ${scheme}:// links:`, error)
    return false
  }
}

/**
 * Registers `pelago://` and backwards-compatible `orca://` with Windows, which NSIS installs may
 * leave unregistered; macOS reads them from Info.plist and Linux packages from the desktop entry.
 * Only packaged desktop launches register, so dev, test and serve runs never take over the
 * machine's handler.
 */
export function registerOrcaProtocolClient(
  app: ProtocolRegistrationApp,
  options: { platform: NodeJS.Platform; desktopLaunch: boolean }
): boolean {
  if (options.platform !== 'win32' || !app.isPackaged || !options.desktopLaunch) {
    return false
  }
  let registeredAny = false
  for (const scheme of REGISTERED_PROTOCOL_SCHEMES) {
    if (registerProtocol(app, scheme)) {
      registeredAny = true
    }
  }
  return registeredAny
}
