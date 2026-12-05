// Async non-blocking probe checking whether OpenCode v2 still has a live background job in opencode.db.
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { getNativeOpenCodeSqliteClient } from '../../ai-vault/scanners/opencode/reader-transport/session-scanner-opencode-sqlite-shared-client'
import { resolveOpenCodeDatabasePath } from '../../opencode/accounts/opencode-data-directory'
import { managedOpenCodeAccountDataDirs } from '../../opencode/accounts/opencode-managed-account-data-dirs'

// Bound active-job checks to recent updates so stale zombie rows never hold an ACP child forever.
const MAX_ACTIVE_JOB_AGE_MS = 2 * 60 * 60 * 1000

async function existingOpenCodeDbPaths(
  environment: NodeJS.ProcessEnv = process.env
): Promise<string[]> {
  const candidates = new Set<string>()
  const primary = resolveOpenCodeDatabasePath(environment)
  if (primary) {
    candidates.add(primary)
  }
  const fallback = resolveOpenCodeDatabasePath(process.env)
  if (fallback) {
    candidates.add(fallback)
  }
  for (const dataDir of managedOpenCodeAccountDataDirs()) {
    candidates.add(join(dataDir, 'opencode.db'))
  }
  const checked = await Promise.all(
    [...candidates].map(async (dbPath) => {
      try {
        await access(dbPath)
        return dbPath
      } catch {
        return null
      }
    })
  )
  return checked.filter((dbPath): dbPath is string => dbPath !== null)
}

/**
 * OpenCode v2 runs background `shell` / image jobs inside its private `serve --stdio` child and
 * records them in `opencode.db`'s `job` table without emitting ACP `task_backgrounded` updates.
 * Returning `true` here tells Orca's idle sweep to treat the session as busy instead of
 * 0ms-evicting and tree-killing the active background job on `end_turn`.
 */
export async function ztcHasOpenCodeRunningJob(
  providerSessionId: string | null | undefined,
  nowMs: number = Date.now(),
  environment: NodeJS.ProcessEnv = process.env
): Promise<boolean> {
  if (!providerSessionId) {
    return false
  }
  const dbPaths = await existingOpenCodeDbPaths(environment)
  if (dbPaths.length === 0) {
    return false
  }
  const cutoffMs = nowMs - MAX_ACTIVE_JOB_AGE_MS
  try {
    const client = await getNativeOpenCodeSqliteClient()
    return await client.hasRunningJob({ dbPaths, sessionId: providerSessionId, cutoffMs })
  } catch {
    return false
  }
}
