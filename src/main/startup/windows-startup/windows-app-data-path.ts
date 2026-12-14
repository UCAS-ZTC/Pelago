import { mkdirSync } from 'node:fs'
import { win32 } from 'node:path'

export const LEGACY_WINDOWS_USER_DATA_DIR = 'Orca'

export type WindowsAppDataPathHost = {
  getPath(name: 'appData'): string
  setPath(name: 'appData' | 'userData', value: string): void
  getName(): string
  isPackaged?: boolean
  commandLine: { hasSwitch(name: string): boolean }
}

/** Pin production Windows userData to %APPDATA%\Orca so v0.1.x upgrades keep existing profiles, SQLite DBs, and encrypted vaults. */
export function resolveWindowsUserDataDirName(
  host: Pick<WindowsAppDataPathHost, 'getName' | 'isPackaged'>
): string {
  const rawName = host.getName().trim()
  const normalized = rawName.toLowerCase()
  if (
    host.isPackaged === true ||
    normalized === '' ||
    normalized === 'orca' ||
    normalized === 'pelago'
  ) {
    return LEGACY_WINDOWS_USER_DATA_DIR
  }
  return rawName
}

export function deriveWindowsAppDataPath(env: NodeJS.ProcessEnv): string {
  const appData = env.APPDATA?.trim()
  if (appData && win32.isAbsolute(appData)) {
    return appData
  }
  const userProfile = env.USERPROFILE?.trim()
  if (userProfile && win32.isAbsolute(userProfile)) {
    return win32.join(userProfile, 'AppData', 'Roaming')
  }
  throw new Error(
    'Pelago could not find the Windows roaming AppData folder: Windows did not report it, and neither APPDATA nor USERPROFILE is set.'
  )
}

function readNativeAppDataPath(host: WindowsAppDataPathHost): string | null {
  try {
    return host.getPath('appData') || null
  } catch {
    return null
  }
}

/** Pin Windows profile paths before resolution: absent SSH/user profiles can make Chromium dereference null before Crashpad connects. */
export function ensureWindowsAppDataPath(
  host: WindowsAppDataPathHost,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): void {
  if (platform !== 'win32') {
    return
  }
  let appData = readNativeAppDataPath(host)
  if (!appData) {
    appData = deriveWindowsAppDataPath(env)
    mkdirSync(appData, { recursive: true })
    host.setPath('appData', appData)
  }
  // Preserve userData already resolved from an explicit switch.
  if (host.commandLine.hasSwitch('user-data-dir')) {
    return
  }
  // Keep packaged userData on %APPDATA%\Orca while bypassing Electron's unsafe provider.
  host.setPath('userData', win32.join(appData, resolveWindowsUserDataDirName(host)))
}
