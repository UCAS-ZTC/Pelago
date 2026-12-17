import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { windowsPowerShellPath } from '@orca/process-host/windows-system-binary'
import { writeShellWrapperFiles } from '../../pty/shell-startup/shell-wrapper-file-writer'
import {
  getBundledLauncherCandidates,
  LINUX_CLI_COMMAND_NAME
} from '../packaged-assets/bundled-cli-launcher-path'
import { DEV_COMMAND_NAME } from '../installation/cli-install-constants'
import { buildColocatedWslLauncher, buildWslBridgeScript } from './wsl-cli-scripts'

export const PELAGO_WSL_CLI_COMMAND_NAME = 'pelago'

/** Packaged builds expose `pelago` as the primary command (keeping `orca-ide` for compatibility); dev builds use `DEV_COMMAND_NAME`. */
export function getWslCliCommandName(isPackaged: boolean): string {
  return isPackaged ? PELAGO_WSL_CLI_COMMAND_NAME : DEV_COMMAND_NAME
}

/** Command shims published inside the managed WSL CLI directory (primary + legacy compatibility aliases). */
export function getWslCliCommandNames(isPackaged: boolean): readonly string[] {
  const primary = getWslCliCommandName(isPackaged)
  const aliases = isPackaged
    ? [LINUX_CLI_COMMAND_NAME]
    : [PELAGO_WSL_CLI_COMMAND_NAME, LINUX_CLI_COMMAND_NAME]
  return [...new Set([primary, ...aliases])]
}

let warnedMissingRuntime = false

// Content-addressed, atomically published files let builds share userData without overwriting peers.
export function getManagedWslCliDir(opts: {
  isPackaged: boolean
  userDataPath: string
  resourcesPath?: string
}): string | null {
  const cliEntryPath = opts.isPackaged
    ? undefined
    : join(getAppEnvironment().getAppPath(), 'out', 'cli', 'index.js')
  const candidates =
    opts.isPackaged && opts.resourcesPath
      ? getBundledLauncherCandidates('win32', opts.resourcesPath)
      : opts.isPackaged
        ? []
        : [cliEntryPath ?? process.execPath]
  const matchedPath = candidates.find((candidate) => existsSync(candidate)) ?? null
  const launcherPath = matchedPath ? (opts.isPackaged ? matchedPath : process.execPath) : null
  if (!launcherPath) {
    if (!warnedMissingRuntime) {
      warnedMissingRuntime = true
      console.warn('[WSL CLI] Pelago CLI runtime is missing; WSL terminals will not provide it.')
    }
    return null
  }
  const commandNames = getWslCliCommandNames(opts.isPackaged)
  const launcher = buildColocatedWslLauncher(launcherPath, windowsPowerShellPath())
  const bridge = buildWslBridgeScript({ userDataPath: opts.userDataPath, cliEntryPath })
  const digest = createHash('sha256')
    .update(commandNames.join(','))
    .update('\0')
    .update(launcher)
    .update(bridge)
    .digest('hex')
    .slice(0, 20)
  const directory = join(opts.userDataPath, 'wsl-managed-cli', digest)
  const files: readonly (readonly [string, string])[] = [
    ...commandNames.map((name) => [join(directory, name), launcher] as const),
    [join(directory, 'orca-wsl-bridge.ps1'), bridge] as const
  ]
  const ready =
    files.every(([path]) => existsSync(path)) ||
    writeShellWrapperFiles(files, '[WSL CLI]', 'WSL terminals will start without the Pelago CLI')
  return ready ? directory : null
}
