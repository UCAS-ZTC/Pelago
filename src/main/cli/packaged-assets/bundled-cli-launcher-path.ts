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

// Pure path-only helper (zero sync fs); async callers needing pelago->orca fallback use resolveBundledCliLauncherPath.
export function getBundledLauncherPath(
  platform: NodeJS.Platform,
  resourcesPath: string
): string | null {
  if (platform === 'darwin') {
    return join(resourcesPath, 'bin', 'orca')
  }
  if (platform === 'linux') {
    return join(resourcesPath, 'bin', LINUX_CLI_COMMAND_NAME)
  }
  if (platform === 'win32') {
    return join(resourcesPath, 'bin', 'orca.exe')
  }
  return null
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
