import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, statSync } from 'node:fs'
import {
  pelagoUserDataFolder,
  toCurrentPelagoPath
} from '../../../main/data-places/data-places-in-force'
import {
  findTransport,
  getRuntimeMetadataPath,
  type RuntimeMetadata
} from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { runtimeAccessDeniedError } from '../connection/runtime-access-denied'
import { RuntimeClientError } from '../connection/types'

export function readMetadata(userDataPath: string): RuntimeMetadata {
  const metadataPath = getRuntimeMetadataPath(userDataPath)
  try {
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf8')) as RuntimeMetadata | null
    if (!metadata || !findTransport(metadata, 'unix', 'named-pipe') || !metadata.authToken) {
      throw new RuntimeClientError(
        'runtime_unavailable',
        `Pelago runtime metadata is incomplete at ${metadataPath}`
      )
    }
    return metadata
  } catch (error) {
    if (error instanceof RuntimeClientError) {
      throw error
    }
    const denied = error instanceof Error ? runtimeAccessDeniedError(error, metadataPath) : null
    throw (
      denied ??
      new RuntimeClientError(
        'runtime_unavailable',
        `Could not read Pelago runtime metadata at ${metadataPath}.`
      )
    )
  }
}

// Offline admission and serve preflight treat a denied read as absent; status opts in to report it.
export function tryReadMetadata(
  userDataPath: string,
  { throwOnAccessDenied = false }: { throwOnAccessDenied?: boolean } = {}
): RuntimeMetadata | null {
  const metadataPath = getRuntimeMetadataPath(userDataPath)
  try {
    return JSON.parse(readFileSync(metadataPath, 'utf8')) as RuntimeMetadata | null
  } catch (error) {
    const denied =
      throwOnAccessDenied && error instanceof Error
        ? runtimeAccessDeniedError(error, metadataPath)
        : null
    if (denied && shouldReportDenial(metadataPath)) {
      throw denied
    }
    return null
  }
}

function shouldReportDenial(path: string): boolean {
  const uid = process.getuid?.()
  // Windows has no uid to compare, and its EPERM can be a transient replace or an elevated run's file.
  if (uid === undefined) {
    return false
  }
  try {
    // Another user's file (e.g. left by sudo) is stale for us; a launch replaces it, as before.
    return statSync(path).uid === uid
  } catch {
    return true
  }
}

const STRUCTURED_OR_AGENT_ENV_MARKERS = [
  'ORCA_SHARED_TOOL_PROCESS_PROVIDER',
  'ORCA_AGENT_SESSION_ID',
  'ORCA_BOT_TOOLS_TOKEN',
  'ORCA_AGENT_SESSION_TOOL_TOKEN',
  'ANTIGRAVITY_CONVERSATION_ID',
  'CODEX_THREAD_ID'
] as const

function isInsideStructuredOrEmployeeSession(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ORCA_STRUCTURED_SESSION?.trim() === '1') {
    return true
  }
  return STRUCTURED_OR_AGENT_ENV_MARKERS.some((key) => Boolean(env[key]?.trim()))
}

export function getDefaultUserDataPath(
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir()
): string {
  if (process.env.ORCA_USER_DATA_PATH) {
    // A tool entry or an old terminal may still name the folder from before a move.
    return toCurrentPelagoPath(process.env.ORCA_USER_DATA_PATH)
  }
  // Fail closed inside structured/employee subprocesses so clearing ORCA_USER_DATA_PATH cannot
  // silently fall back to the owner's profile metadata and impersonate the human CLI.
  if (isInsideStructuredOrEmployeeSession(process.env)) {
    throw new RuntimeClientError(
      'runtime_unavailable',
      'Refusing to fall back to owner runtime profile from an employee or structured session.'
    )
  }
  return getPlatformUserDataPath(platform, homeDir)
}

/** The packaged app's own default profile, ignoring any CLI override. */
export function getPlatformUserDataPath(
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir()
): string {
  if (platform === 'darwin') {
    return join(homeDir, 'Library', 'Application Support', 'orca')
  }
  if (platform === 'win32') {
    const appData = process.env.APPDATA
    if (!appData) {
      throw new RuntimeClientError(
        'runtime_unavailable',
        'APPDATA is not set, so the Pelago runtime metadata path cannot be resolved.'
      )
    }
    return pelagoUserDataFolder(appData, 'orca')
  }
  // Match Electron’s packaged userData path.
  return join(process.env.XDG_CONFIG_HOME || join(homeDir, '.config'), 'orca')
}
