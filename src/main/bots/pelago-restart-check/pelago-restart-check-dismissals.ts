// Host-side persistent dismissal store for Pelago post-restart self-check findings.
// Suppresses an identical (id + fingerprint) finding across restarts; re-alerts if fingerprint changes,
// and prunes entries automatically once the underlying issue disappears.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PelagoRestartCheckFinding } from '../../../shared/ztc-bots/pelago-restart-check-contract'

const DISMISSED_FILENAME = 'pelago-restart-check-dismissed.json'

export type RestartCheckDismissedEntry = {
  fingerprint: string
  dismissedAt: number
}

export type RestartCheckDismissedFile = {
  version: 1
  dismissed: Record<string, RestartCheckDismissedEntry>
}

export function restartCheckDismissedFilePath(userDataPath: string): string {
  return join(userDataPath, DISMISSED_FILENAME)
}

export function emptyDismissedFile(): RestartCheckDismissedFile {
  return { version: 1, dismissed: {} }
}

export async function readRestartCheckDismissals(
  filePath: string
): Promise<RestartCheckDismissedFile> {
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyDismissedFile()
    }
    const obj = parsed as { dismissed?: unknown }
    if (!obj.dismissed || typeof obj.dismissed !== 'object' || Array.isArray(obj.dismissed)) {
      return emptyDismissedFile()
    }
    const dismissed: Record<string, RestartCheckDismissedEntry> = {}
    for (const [id, entry] of Object.entries(obj.dismissed as Record<string, unknown>)) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as { fingerprint?: unknown }).fingerprint === 'string' &&
        (entry as { fingerprint: string }).fingerprint.length > 0
      ) {
        const dismissedAt = (entry as { dismissedAt?: unknown }).dismissedAt
        dismissed[id] = {
          fingerprint: (entry as { fingerprint: string }).fingerprint,
          dismissedAt: typeof dismissedAt === 'number' && Number.isFinite(dismissedAt) ? dismissedAt : 0
        }
      }
    }
    return { version: 1, dismissed }
  } catch {
    return emptyDismissedFile()
  }
}

export async function writeRestartCheckDismissals(
  filePath: string,
  state: RestartCheckDismissedFile
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  const content = `${JSON.stringify(state, null, 2)}\n`
  try {
    await writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 })
    await rename(tmpPath, filePath)
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * Applies saved dismissals to the latest raw findings:
 * - Matching id + fingerprint -> marked `dismissed: true` and hidden from active `findings`.
 * - Matching id + changed fingerprint -> dismissal cleared so the changed issue alerts again.
 * - Absent id (issue resolved) -> pruned ONLY when `pruneMissing` is true (every source was checked).
 */
export function applyRestartCheckDismissals(
  rawFindings: readonly PelagoRestartCheckFinding[],
  saved: RestartCheckDismissedFile,
  options: { pruneMissing?: boolean } = {}
): {
  activeFindings: PelagoRestartCheckFinding[]
  allFindings: PelagoRestartCheckFinding[]
  nextSaved: RestartCheckDismissedFile
  changed: boolean
} {
  const pruneMissing = options.pruneMissing !== false
  const nextDismissed: Record<string, RestartCheckDismissedEntry> = {}
  const seenFindingIds = new Set<string>()
  const activeFindings: PelagoRestartCheckFinding[] = []
  const allFindings: PelagoRestartCheckFinding[] = []
  let changed = false

  for (const finding of rawFindings) {
    seenFindingIds.add(finding.id)
    const existing = saved.dismissed[finding.id]
    if (existing && existing.fingerprint === finding.fingerprint) {
      nextDismissed[finding.id] = existing
      allFindings.push({ ...finding, dismissed: true })
    } else {
      if (existing) {
        changed = true
      }
      const active: PelagoRestartCheckFinding = { ...finding, dismissed: false }
      activeFindings.push(active)
      allFindings.push(active)
    }
  }

  for (const [id, entry] of Object.entries(saved.dismissed)) {
    if (Object.hasOwn(nextDismissed, id)) {
      continue
    }
    if (!pruneMissing && !seenFindingIds.has(id)) {
      nextDismissed[id] = entry
    } else {
      changed = true
    }
  }

  return {
    activeFindings,
    allFindings,
    nextSaved: { version: 1, dismissed: nextDismissed },
    changed
  }
}
