// Synchronous in-flight concurrency claims, recent-winner tracking, and shared-dir membership checks.
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { SharedFileAuthorInfo } from '../bots/pelago-org/pelago-shared-file-overwrite-policy'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

const IN_FLIGHT_STALE_MS = 5 * 60_000
const RECENT_WINNER_TTL_MS = 15_000
const MAX_RECENT_WINNERS = 500

export type SharedWriteInFlightClaim = { claimId: string; botId: string; startedAt: number }
type RecentWinner = { botId: string; writtenAt: number }

const inFlightClaims = new Map<string, SharedWriteInFlightClaim>()
const recentWinners = new Map<string, RecentWinner>()

export function canonicalSharedGuardKey(absPath: string): string {
  const norm = resolve(windowsFsPath(absPath))
  return process.platform === 'win32' || process.platform === 'darwin' ? norm.toLowerCase() : norm
}

export function activeSharedReservedPathKeys(): ReadonlySet<string> {
  const now = Date.now()
  for (const [key, claim] of inFlightClaims) {
    if (now - claim.startedAt > IN_FLIGHT_STALE_MS) {
      inFlightClaims.delete(key)
    }
  }
  return new Set(inFlightClaims.keys())
}

/** Synchronously acquires an exclusive in-flight write slot so concurrent same-name creators cannot race. */
export function tryAcquireSharedWriteClaim(
  absPath: string,
  botId: string
):
  | { acquired: true; key: string; claimId: string }
  | { acquired: false; key: string; holder: SharedWriteInFlightClaim } {
  const key = canonicalSharedGuardKey(absPath)
  const now = Date.now()
  const existing = inFlightClaims.get(key)
  if (existing && now - existing.startedAt <= IN_FLIGHT_STALE_MS) {
    return { acquired: false, key, holder: existing }
  }
  const claimId = randomUUID()
  inFlightClaims.set(key, { claimId, botId, startedAt: now })
  return { acquired: true, key, claimId }
}

export function releaseSharedWriteClaim(
  key: string,
  claimId: string,
  succeeded: boolean,
  botId: string
): void {
  const current = inFlightClaims.get(key)
  if (current?.claimId === claimId) {
    inFlightClaims.delete(key)
  }
  if (succeeded) {
    recentWinners.delete(key)
    recentWinners.set(key, { botId, writtenAt: Date.now() })
    if (recentWinners.size > MAX_RECENT_WINNERS) {
      const oldest = recentWinners.keys().next().value
      if (oldest !== undefined) {
        recentWinners.delete(oldest)
      }
    }
  }
}

/** Returns only a completed recent winner (safe to call AFTER acquiring our own in-flight claim). */
export function getRecentSharedWinner(key: string): SharedFileAuthorInfo | null {
  const recent = recentWinners.get(key)
  if (!recent) {
    return null
  }
  if (Date.now() - recent.writtenAt > RECENT_WINNER_TTL_MS) {
    recentWinners.delete(key)
    return null
  }
  return {
    botId: recent.botId,
    actorName: null,
    actorKind: 'bot',
    writtenAt: recent.writtenAt,
    delegationId: null,
    source: 'in_flight'
  }
}

export function getInFlightOrRecentSharedAuthor(key: string): SharedFileAuthorInfo | null {
  const claim = inFlightClaims.get(key)
  if (claim && Date.now() - claim.startedAt <= IN_FLIGHT_STALE_MS) {
    return {
      botId: claim.botId,
      actorName: null,
      actorKind: 'bot',
      writtenAt: claim.startedAt,
      delegationId: null,
      source: 'in_flight'
    }
  }
  return getRecentSharedWinner(key)
}

export function resetSharedFileGuardMemoryForTests(): void {
  inFlightClaims.clear()
  recentWinners.clear()
}

/** True ONLY when `absPath` lies inside an authorized shared writable directory (never private home). */
export async function isPathInWritableSharedDirs(
  absPath: string,
  writableAllowedDirs?: readonly string[]
): Promise<boolean> {
  if (!writableAllowedDirs?.length) {
    return false
  }
  const targetNorm = resolve(windowsFsPath(absPath))
  for (const rawDir of writableAllowedDirs) {
    const trimmed = rawDir.trim()
    if (!trimmed) {
      continue
    }
    const dirNorm = resolve(windowsFsPath(trimmed))
    if (isDescendantOrEqual(targetNorm, dirNorm)) {
      return true
    }
    const realDir = await realpath(dirNorm).catch(() => null)
    if (realDir && isDescendantOrEqual(targetNorm, resolve(realDir))) {
      return true
    }
  }
  return false
}
