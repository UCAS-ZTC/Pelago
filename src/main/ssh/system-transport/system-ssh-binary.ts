import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import {
  deriveGitSshFromGitPath,
  isSlowWindowsOpenSshVersion,
  parseWindowsSshAddHasKeys,
  probeWindowsSystemSsh,
  selectWindowsSystemSsh,
  WINDOWS_SSH_PROBE_TIMEOUT_MS,
  type WindowsSshCommandResult,
  type WindowsSystemSshProbe,
  type WindowsSystemSshProbeDeps
} from './windows-ssh-binary-probe'

export {
  deriveGitSshFromGitPath,
  isSlowWindowsOpenSshVersion,
  parseWindowsSshAddHasKeys,
  probeWindowsSystemSsh,
  selectWindowsSystemSsh,
  WINDOWS_SSH_PROBE_TIMEOUT_MS,
  type WindowsSshCommandResult,
  type WindowsSystemSshProbe,
  type WindowsSystemSshProbeDeps
}

export const WINDOWS_SSH_CACHE_TTL_MS = 60_000

export type ResolveSystemSshOptions = WindowsSystemSshProbeDeps & {
  platform?: NodeJS.Platform
}

type WindowsSshCacheEntry = {
  key: string
  resolved: string | null | undefined
  expiresAt: number
  inFlight: Promise<string | null> | null
}

export type WindowsSystemSshCache = {
  resolve: (
    env: NodeJS.ProcessEnv,
    probe: () => Promise<string | null>
  ) => Promise<string | null>
  peek: (env: NodeJS.ProcessEnv) => {
    hasValue: boolean
    value: string | null
    expired: boolean
    inFlight: boolean
  }
  reset: () => void
}

/**
 * Bounded-TTL memoization cache for Windows OpenSSH resolution so post-launch `ssh-add` keys
 * are picked up cleanly without restarting Pelago while avoiding per-command probe overhead.
 */
export function createWindowsSystemSshCache(
  ttlMs = WINDOWS_SSH_CACHE_TTL_MS,
  now: () => number = Date.now
): WindowsSystemSshCache {
  let entry: WindowsSshCacheEntry | null = null

  return {
    resolve(env, probe) {
      const key = windowsCacheKey(env)
      const currentTime = now()
      if (entry?.key === key) {
        if (entry.inFlight) {
          return entry.inFlight
        }
        if (entry.resolved !== undefined && currentTime < entry.expiresAt) {
          return Promise.resolve(entry.resolved)
        }
      }

      const next: WindowsSshCacheEntry = {
        key,
        resolved: entry?.key === key ? entry.resolved : undefined,
        expiresAt: 0,
        inFlight: null
      }
      const promise = probe()
        .then((resolved) => {
          if (entry === next) {
            next.resolved = resolved
            next.expiresAt = now() + ttlMs
            next.inFlight = null
          }
          return resolved
        })
        .catch(() => {
          if (entry === next) {
            next.inFlight = null
            next.expiresAt = 0
          }
          return null
        })
      next.inFlight = promise
      entry = next
      return promise
    },
    peek(env) {
      const key = windowsCacheKey(env)
      if (!entry || entry.key !== key || entry.resolved === undefined) {
        return { hasValue: false, value: null, expired: true, inFlight: Boolean(entry?.inFlight) }
      }
      return {
        hasValue: true,
        value: entry.resolved,
        expired: now() >= entry.expiresAt,
        inFlight: entry.inFlight !== null
      }
    },
    reset() {
      entry = null
    }
  }
}

const defaultWindowsSshCache = createWindowsSystemSshCache()

function systemSshPaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform !== 'win32') {
    return ['/usr/bin/ssh', '/usr/local/bin/ssh', '/opt/homebrew/bin/ssh']
  }
  const systemRoot = env.SystemRoot || env.WINDIR
  return systemRoot ? [win32.join(systemRoot, 'System32', 'OpenSSH', 'ssh.exe')] : []
}

function windowsCacheKey(env: NodeJS.ProcessEnv): string {
  return [
    env.SystemRoot ?? '',
    env.WINDIR ?? '',
    env.PATH ?? env.Path ?? '',
    env.ProgramW6432 ?? '',
    env.ProgramFiles ?? '',
    env['ProgramFiles(x86)'] ?? '',
    env.LOCALAPPDATA ?? '',
    env.USERPROFILE ?? ''
  ].join('\0')
}

function findSshOnPath(platform: NodeJS.Platform): string | null {
  const pathValue = process.env.PATH
  if (!pathValue) {
    return null
  }
  const pathApi = platform === 'win32' ? win32 : posix
  const executable = platform === 'win32' ? 'ssh.exe' : 'ssh'
  for (const entry of pathValue.split(pathApi.delimiter)) {
    const directory = entry.trim().replace(/^"|"$/g, '')
    if (!directory) {
      continue
    }
    const candidate = pathApi.join(directory, executable)
    try {
      if (!statSync(candidate).isFile()) {
        continue
      }
      if (platform !== 'win32') {
        accessSync(candidate, constants.X_OK)
      }
      return candidate
    } catch {
      continue
    }
  }
  return null
}

async function defaultIsExecutableFile(
  candidate: string,
  platform: NodeJS.Platform
): Promise<boolean> {
  try {
    if (!(await stat(candidate)).isFile()) {
      return false
    }
    if (platform !== 'win32') {
      await access(candidate, constants.X_OK)
    }
    return true
  } catch {
    return false
  }
}

async function findSshOnPathAsync(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  isFile: (filePath: string) => Promise<boolean>
): Promise<string | null> {
  const pathValue = env.PATH ?? (platform === 'win32' ? env.Path : undefined)
  if (!pathValue) {
    return null
  }
  const pathApi = platform === 'win32' ? win32 : posix
  const executable = platform === 'win32' ? 'ssh.exe' : 'ssh'
  for (const entry of pathValue.split(pathApi.delimiter)) {
    const directory = entry.trim().replace(/^"|"$/g, '')
    if (!directory) {
      continue
    }
    const candidate = pathApi.join(directory, executable)
    if (await isFile(candidate)) {
      return candidate
    }
  }
  return null
}

function isCustomProbeInvocation(options: ResolveSystemSshOptions | undefined): boolean {
  return Boolean(
    options &&
      (options.platform !== undefined ||
        options.env !== undefined ||
        options.isFile !== undefined ||
        options.runCommand !== undefined)
  )
}

async function resolveWindowsSystemSshUncached(
  env: NodeJS.ProcessEnv,
  deps: WindowsSystemSshProbeDeps
): Promise<string | null> {
  const isFile = deps.isFile ?? ((candidate: string) => defaultIsExecutableFile(candidate, 'win32'))
  const candidates = systemSshPaths('win32', env)
  for (const candidate of candidates) {
    if (await isFile(candidate)) {
      const probe = await probeWindowsSystemSsh(candidate, { ...deps, env, isFile })
      return selectWindowsSystemSsh(probe)
    }
  }
  return findSshOnPathAsync('win32', env, isFile)
}

/**
 * Resolves the system SSH binary asynchronously. On Windows, detects the slow built-in OpenSSH 7.x
 * (`System32\OpenSSH\ssh.exe`) and transparently prefers Git for Windows' newer `ssh.exe` when
 * Windows `ssh-agent` holds no managed keys. Results are memoized per process environment.
 */
export async function resolveSystemSsh(options?: ResolveSystemSshOptions): Promise<string | null> {
  const env = options?.env ?? process.env
  if (env.ORCA_SYSTEM_SSH_PATH) {
    return env.ORCA_SYSTEM_SSH_PATH
  }
  const platform = options?.platform ?? process.platform
  const isFile =
    options?.isFile ?? ((candidate: string) => defaultIsExecutableFile(candidate, platform))

  if (platform !== 'win32') {
    for (const candidate of systemSshPaths(platform, env)) {
      if (await isFile(candidate)) {
        return candidate
      }
    }
    return findSshOnPathAsync(platform, env, isFile)
  }

  // Only memoize the default process environment (or explicit test calls that share default deps).
  if (isCustomProbeInvocation(options)) {
    return resolveWindowsSystemSshUncached(env, options ?? {})
  }

  return defaultWindowsSshCache.resolve(env, () => resolveWindowsSystemSshUncached(env, {}))
}

export function resetSystemSshCacheForTests(): void {
  defaultWindowsSshCache.reset()
}

/**
 * Synchronous system SSH lookup. Respects explicit `ORCA_SYSTEM_SSH_PATH` overrides and immediately
 * returns the memoized Windows fast-path binary once resolved (warming/refreshing the async probe
 * without blocking the main event loop).
 */
export function findSystemSsh(): string | null {
  if (process.env.ORCA_SYSTEM_SSH_PATH) {
    return process.env.ORCA_SYSTEM_SSH_PATH
  }
  if (process.platform === 'win32') {
    const cached = defaultWindowsSshCache.peek(process.env)
    if (cached.hasValue) {
      if (cached.expired && !cached.inFlight) {
        void resolveSystemSsh()
      }
      return cached.value
    }
    // Warm the non-blocking OpenSSH 7.x probe for subsequent calls without stalling the event loop.
    void resolveSystemSsh()
  }
  for (const candidate of systemSshPaths(process.platform)) {
    if (existsSync(candidate)) {
      return candidate
    }
  }
  return findSshOnPath(process.platform)
}
