// Host singleton service managing the Pelago Browser MV3 local bridge & persisted extension allowlist.
// Strictly async node:fs/promises + zero electron imports for headless/orcad runtime safety.
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { isValidChromeExtensionId } from '../../security/local-http-origin-guard'
import { MV3_BRIDGE_DEFAULT_PORT, PelagoMv3BrowserBridge } from './mv3-bridge-server'

type PersistedMv3BridgeConfig = {
  allowedExtensionIds?: string[]
  port?: number
}

let singletonBridge: PelagoMv3BrowserBridge | null = null
let startPromise: Promise<PelagoMv3BrowserBridge> | null = null

function resolveConfigPath(): string | null {
  try {
    const userData = getAppEnvironment().getPath('userData')
    if (!userData) {
      return null
    }
    return path.join(userData, 'pelago-browser-mv3-bridge.json')
  } catch {
    return null
  }
}

async function loadPersistedConfig(): Promise<PersistedMv3BridgeConfig> {
  const configPath = resolveConfigPath()
  if (!configPath) {
    return {}
  }
  try {
    const raw = await readFile(configPath, 'utf8')
    const parsed = JSON.parse(raw) as PersistedMv3BridgeConfig
    const ids = Array.isArray(parsed.allowedExtensionIds)
      ? parsed.allowedExtensionIds.filter(
          (id): id is string => typeof id === 'string' && isValidChromeExtensionId(id)
        )
      : []
    const port =
      typeof parsed.port === 'number' && parsed.port > 0 && parsed.port < 65536
        ? parsed.port
        : undefined
    return { allowedExtensionIds: ids, port }
  } catch {
    return {}
  }
}

export async function persistMv3AllowedExtensionIds(ids: readonly string[]): Promise<void> {
  const configPath = resolveConfigPath()
  if (!configPath) {
    return
  }
  try {
    await mkdir(path.dirname(configPath), { recursive: true })
    const existing = await loadPersistedConfig()
    await writeFile(
      configPath,
      JSON.stringify({ ...existing, allowedExtensionIds: [...ids] }, null, 2),
      { mode: 0o600 }
    )
    await chmod(configPath, 0o600).catch(() => {})
  } catch {
    // Non-fatal in read-only or ephemeral environments.
  }
}

export async function ensurePelagoMv3BrowserBridgeStarted(): Promise<PelagoMv3BrowserBridge> {
  if (singletonBridge && singletonBridge.getPort() !== null) {
    return singletonBridge
  }
  if (!startPromise) {
    startPromise = (async () => {
      if (!singletonBridge) {
        const persisted = await loadPersistedConfig()
        const envIds = (process.env.PELAGO_MV3_ALLOWED_EXTENSION_IDS ?? '')
          .split(/[,\s]+/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0 && isValidChromeExtensionId(s))
        singletonBridge = new PelagoMv3BrowserBridge({
          port: persisted.port ?? MV3_BRIDGE_DEFAULT_PORT,
          allowedExtensionIds: [...(persisted.allowedExtensionIds ?? []), ...envIds],
          extensionInstallPath: 'extensions/pelago-browser-mv3'
        })
      }
      try {
        await singletonBridge.start()
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException | null)?.code
        if (code === 'EADDRINUSE') {
          console.warn(
            '[mv3-bridge] unable to bind local bridge port (EADDRINUSE); continuing without MV3 bridge.'
          )
          return singletonBridge
        }
        throw err
      }
      return singletonBridge
    })().finally(() => {
      startPromise = null
    })
  }
  return startPromise
}

export function getPelagoMv3BrowserBridgeIfStarted(): PelagoMv3BrowserBridge | null {
  return singletonBridge
}

export async function stopPelagoMv3BrowserBridge(): Promise<void> {
  if (!singletonBridge) {
    return
  }
  const active = singletonBridge
  singletonBridge = null
  startPromise = null
  await active.stopServer()
}
