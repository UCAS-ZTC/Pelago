// Whether reading a protected file could work at all, asked before anybody is asked to approve it.
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { resolveSessionOverflowReadPath } from './pelago-direct-overflow-store'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import { getSessionWorkspaceBridge } from './workspace-bridge/direct-workspace-bridge'

const PATH_ARGUMENT: Readonly<Record<string, string>> = {
  read_file: 'path',
  extract_grounded: 'file_path'
}

/** Why the read fails even when it is approved; null when it can work or only another host knows. */
export async function readFailureReason(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DirectToolDispatchContext
): Promise<string | null> {
  const path = Object.hasOwn(PATH_ARGUMENT, toolName) ? args[PATH_ARGUMENT[toolName]!] : null
  const bridge = getSessionWorkspaceBridge(ctx.sessionId)
  if (typeof path !== 'string' || !path.trim() || (bridge && bridge.kind !== 'local')) {
    return null
  }
  if (toolName === 'read_file') {
    try {
      const overflowRes = await resolveSessionOverflowReadPath(
        ctx.sessionId,
        path.trim(),
        ctx.overflowBaseDir
      )
      if (overflowRes.kind === 'allowed') {
        return null
      }
    } catch (error) {
      return error instanceof Error ? error.message : 'This file cannot be read.'
    }
  }
  try {
    await resolveSandboxedReadPath(ctx.launchDirectory, path.trim(), {
      readonlyAllowedDirs: ctx.readonlyAllowedDirs,
      subordinateHomes: ctx.subordinateHomes,
      readonlyAllowedFiles: ctx.readonlyAllowedFiles,
      writableAllowedDirs: ctx.writableAllowedDirs,
      actsForOwner: ctx.actsForOwner,
      approvedSensitiveRead: true
    })
    return null
  } catch (error) {
    return isENOENT(error)
      ? `There is no file "${path.trim()}".`
      : error instanceof Error
        ? error.message
        : 'This file cannot be read.'
  }
}
