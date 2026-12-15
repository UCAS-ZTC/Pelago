import { access } from 'node:fs/promises'
import { join } from 'node:path'

// Why `orca-ide` on Linux: GNOME Orca ships /usr/bin/orca, so the CLI never claims that name.
export const LINUX_CLI_COMMAND_NAME = 'orca-ide'

export function getBundledLauncherCandidates(
  platform: NodeJS.Platform,
  resourcesPath: string
): string[] {
  if (platform === 'darwin') {
    return [join(resourcesPath, 'bin', 'pelago'), join(resourcesPath, 'bin', 'orca')]
  }
  if (platform === 'linux') {
    return [join(resourcesPath, 'bin', LINUX_CLI_COMMAND_NAME)]
  }
  if (platform === 'win32') {
    return [join(resourcesPath, 'bin', 'pelago.exe'), join(resourcesPath, 'bin', 'orca.exe')]
  }
  return []
}

// Pure path-only helper (zero sync fs); callers needing disk existence probing pass `options.exists` or use async `resolveBundledCliLauncherPath`.
export function getBundledLauncherPath(
  platform: NodeJS.Platform,
  resourcesPath: string,
  options?: { exists?: (candidatePath: string) => boolean }
): string | null {
  const candidates = getBundledLauncherCandidates(platform, resourcesPath)
  if (candidates.length === 0) {
    return null
  }
  if (options?.exists) {
    for (const candidate of candidates) {
      if (options.exists(candidate)) {
        return candidate
      }
    }
    return candidates.at(-1) ?? null
  }
  return candidates[0] ?? null
}

/** Async launcher resolver preferring `pelago(.exe)` over legacy `orca(.exe)` without blocking the event loop. */
export async function resolveBundledCliLauncherPath(
  platform: NodeJS.Platform,
  resourcesPath: string
): Promise<string | null> {
  for (const candidate of getBundledLauncherCandidates(platform, resourcesPath)) {
    try {
      await access(candidate)
      return candidate
    } catch {
      // Fall through to legacy launcher filename if primary binary is absent.
    }
  }
  return null
}
