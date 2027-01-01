// A command that an engine ran without a question and told of only after it had begun. The state before it is gone, so
// it is worked out from the times of the files: what is new and what is older but changed. No earlier content can be
// saved, so there is no undo, and a file that the command deleted is not seen.
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import type { PreExecutionAuditState } from '../pelago-direct/pelago-direct-tool-exec-audit'
import { watchSharedAfterwards } from '../pelago-direct/pelago-direct-shared-watch'
import {
  captureWorkspaceFingerprint,
  type WorkspaceFingerprintSnapshot
} from '../pelago-direct/pelago-direct-workspace-fingerprint'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

const NS_PER_MS = 1_000_000n

async function workspaceBefore(
  folder: string,
  since: number
): Promise<WorkspaceFingerprintSnapshot | null> {
  const now = await captureWorkspaceFingerprint(folder)
  if (!now) {
    return null
  }
  const sinceNs = BigInt(Math.floor(since)) * NS_PER_MS
  const entries = new Map(now.entries)
  for (const [name, stamp] of now.entries) {
    if (stamp.mtimeNs < sinceNs && stamp.ctimeNs < sinceNs) {
      continue
    }
    const info = await lstat(windowsFsPath(join(folder, name))).catch(() => null)
    if (info && info.birthtimeMs >= since) {
      entries.delete(name)
    } else {
      entries.set(name, { ...stamp, mtimeNs: -1n })
    }
  }
  return { rootAbs: now.rootAbs, entries, truncated: now.truncated }
}

/** The state to compare with after the command, as if it had been noted at `since`. */
export async function changedSince(
  since: number,
  ctx: DirectToolDispatchContext
): Promise<PreExecutionAuditState> {
  const [before, sharedWatch] = await Promise.all([
    workspaceBefore(ctx.launchDirectory, since).catch(() => null),
    watchSharedAfterwards(since, ctx).catch(() => null)
  ])
  return { workspaceBefore: before, ...(sharedWatch ? { sharedWatch } : {}) }
}
