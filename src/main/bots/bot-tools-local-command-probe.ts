// Safe zero-spawn PATH and executable lookup for local MCP config validation (UNC/device & DoS guarded).
import { homedir } from 'node:os'
import path from 'node:path'
import { isRunnableCommandAsync } from '../../shared/shell/command-resolution/cli-fs-reads'

const DEFAULT_WINDOWS_PATHEXT = ['.COM', '.EXE', '.BAT', '.CMD']
const WINDOWS_DRIVE_PREFIX_RE = /^[a-zA-Z]:/
const WINDOWS_ABS_DRIVE_RE = /^[a-zA-Z]:[\\/]/
const WINDOWS_UNC_OR_DEVICE_RE = /^(?:\\\\|\/\/|\\\\[?.]\\|\/\/[?.]\/)/
const MAX_PATH_DIRS = 64
const MAX_PATHEXT_ENTRIES = 16
export const MAX_LOCAL_MCP_RUNNABLE_PROBES = 256

export type LocalMcpValidationOptions = {
  signal?: AbortSignal
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  homeDir?: string
  isRunnable?: (platform: NodeJS.Platform, candidate: string) => Promise<boolean>
}

export function pathApi(platform: NodeJS.Platform) {
  return platform === 'win32' ? path.win32 : path.posix
}

export function isWindowsUncOrDevicePath(value: string): boolean {
  return WINDOWS_UNC_OR_DEVICE_RE.test(value)
}

export function hasPathQualifier(command: string, platform: NodeJS.Platform): boolean {
  if (command.includes('/')) {
    return true
  }
  return platform === 'win32' && (command.includes('\\') || WINDOWS_DRIVE_PREFIX_RE.test(command))
}

export function readEnvCaseInsensitive(
  env: Record<string, string | undefined>,
  name: string,
  platform: NodeJS.Platform
): string | undefined {
  if (platform !== 'win32') {
    return env[name]
  }
  const target = name.toLowerCase()
  let found: string | undefined
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === target && value !== undefined) {
      found = value
    }
  }
  return found
}

/** Merges server PATH override case-insensitively on Windows while keeping PATHEXT host-only. */
export function mergeServerPathEnv(
  hostEnv: NodeJS.ProcessEnv,
  serverEnv: Record<string, string> | undefined,
  platform: NodeJS.Platform
): NodeJS.ProcessEnv {
  if (!serverEnv) {
    return hostEnv
  }
  const serverPath = readEnvCaseInsensitive(serverEnv, 'PATH', platform)
  if (serverPath === undefined) {
    return hostEnv
  }
  if (platform !== 'win32') {
    return { ...hostEnv, PATH: serverPath }
  }
  const merged: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(hostEnv)) {
    if (key.toLowerCase() !== 'path') {
      merged[key] = value
    }
  }
  merged.PATH = serverPath
  return merged
}

function windowsPathExts(pathExt: string | undefined): string[] {
  const source = pathExt?.trim() ? pathExt : DEFAULT_WINDOWS_PATHEXT.join(';')
  return [
    ...new Set(
      source
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => (part.startsWith('.') ? part : `.${part}`))
        .map((part) => part.toUpperCase())
    )
  ].slice(0, MAX_PATHEXT_ENTRIES)
}

function commandCandidates(
  command: string,
  platform: NodeJS.Platform,
  pathExt: string | undefined
): string[] {
  if (platform !== 'win32' || pathApi(platform).extname(command)) {
    return [command]
  }
  return windowsPathExts(pathExt).map((ext) => `${command}${ext}`)
}

function splitPathDirs(pathEnv: string | undefined, platform: NodeJS.Platform): string[] {
  if (!pathEnv) {
    return []
  }
  const delimiter = platform === 'win32' ? ';' : ':'
  return [
    ...new Set(
      pathEnv
        .split(delimiter)
        .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
        .filter((entry) => {
          if (!entry) {
            return false
          }
          if (platform === 'win32') {
            return !isWindowsUncOrDevicePath(entry) && WINDOWS_ABS_DRIVE_RE.test(entry)
          }
          return entry.startsWith('/')
        })
    )
  ].slice(0, MAX_PATH_DIRS)
}

function expandHomePrefix(token: string, platform: NodeJS.Platform, home: string): string {
  if (token === '~') {
    return home
  }
  if (token.startsWith('~/') || (platform === 'win32' && token.startsWith('~\\'))) {
    return pathApi(platform).join(home, token.slice(2))
  }
  return token
}

/** Checks whether a command path or PATH entry resolves to an executable file without spawning it. */
export async function isLocalMcpCommandRunnable(
  command: string,
  options: LocalMcpValidationOptions = {}
): Promise<boolean> {
  const {
    signal,
    platform = process.platform,
    env = process.env,
    homeDir = homedir(),
    isRunnable = (plat, candidate) => isRunnableCommandAsync(plat, candidate, { signal })
  } = options
  signal?.throwIfAborted()
  const trimmed = command.trim()
  if (!trimmed || trimmed !== command || /[\r\n\0]/.test(trimmed)) {
    return false
  }
  if (platform === 'win32' && isWindowsUncOrDevicePath(trimmed)) {
    return false
  }
  const expanded = expandHomePrefix(trimmed, platform, homeDir)
  if (platform === 'win32' && isWindowsUncOrDevicePath(expanded)) {
    return false
  }
  const pathExt = readEnvCaseInsensitive(env, 'PATHEXT', platform)
  let probes = 0
  const tryProbe = async (candidate: string): Promise<boolean> => {
    if (probes >= MAX_LOCAL_MCP_RUNNABLE_PROBES) {
      return false
    }
    probes += 1
    signal?.throwIfAborted()
    return isRunnable(platform, candidate)
  }
  if (hasPathQualifier(expanded, platform)) {
    for (const candidate of commandCandidates(expanded, platform, pathExt)) {
      if (await tryProbe(candidate)) {
        return true
      }
    }
    return false
  }
  const dirs = splitPathDirs(readEnvCaseInsensitive(env, 'PATH', platform), platform)
  const api = pathApi(platform)
  const names = commandCandidates(expanded, platform, pathExt)
  for (const dir of dirs) {
    for (const fileName of names) {
      if (probes >= MAX_LOCAL_MCP_RUNNABLE_PROBES) {
        return false
      }
      if (await tryProbe(api.join(dir, fileName))) {
        return true
      }
    }
  }
  return false
}
