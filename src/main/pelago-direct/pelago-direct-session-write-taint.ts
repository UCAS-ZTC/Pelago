// Durable session write-taint tracking for Pelago Direct (survives app restarts).
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'

const MAX_TRACKED_WRITTEN_SESSIONS = 1_024
const MAX_PERSISTED_WRITTEN_SESSIONS = 8_192
const PERSISTED_WRITE_TAINT_TTL_MS = 30 * 24 * 60 * 60 * 1000
const WRITE_TAINT_FILENAME = 'pelago-direct-session-write-taint.json'
const sessionsWithFileWrites = new Set<string>()
let cachedTaintStorePath: string | null = null
let cachedTaintStoreMtimeMs = -1
let cachedPersistedTaintMap = new Map<string, number>()

function resolveWriteTaintStorePath(): string | null {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    const userData = getAppEnvironment().getPath('userData')
    return userData ? join(userData, WRITE_TAINT_FILENAME) : null
  } catch {
    return null
  }
}

function loadPersistedWriteTaintMap(storePath: string): Map<string, number> {
  try {
    const st = statSync(storePath)
    if (cachedTaintStorePath === storePath && cachedTaintStoreMtimeMs === st.mtimeMs) {
      return cachedPersistedTaintMap
    }
    const raw = JSON.parse(readFileSync(storePath, 'utf8')) as {
      sessions?: Record<string, unknown>
    }
    const now = Date.now()
    const next = new Map<string, number>()
    if (raw && typeof raw === 'object' && raw.sessions && typeof raw.sessions === 'object') {
      for (const [sid, ts] of Object.entries(raw.sessions)) {
        if (typeof ts === 'number' && Number.isFinite(ts) && now - ts < PERSISTED_WRITE_TAINT_TTL_MS) {
          next.set(sid, ts)
        }
      }
    }
    cachedTaintStorePath = storePath
    cachedTaintStoreMtimeMs = st.mtimeMs
    cachedPersistedTaintMap = next
    return next
  } catch {
    if (cachedTaintStorePath !== storePath) {
      cachedTaintStorePath = storePath
      cachedTaintStoreMtimeMs = -1
      cachedPersistedTaintMap = new Map()
    }
    return cachedPersistedTaintMap
  }
}

function savePersistedWriteTaintMap(storePath: string, map: Map<string, number>): void {
  try {
    const now = Date.now()
    const entries = [...map.entries()]
      .filter(([, ts]) => now - ts < PERSISTED_WRITE_TAINT_TTL_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_PERSISTED_WRITTEN_SESSIONS)
    const pruned = new Map(entries)
    mkdirSync(dirname(storePath), { recursive: true })
    const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmpPath, JSON.stringify({ version: 1, sessions: Object.fromEntries(pruned) }), 'utf8')
    try {
      renameSync(tmpPath, storePath)
    } catch {
      writeFileSync(storePath, JSON.stringify({ version: 1, sessions: Object.fromEntries(pruned) }), 'utf8')
      try { unlinkSync(tmpPath) } catch { /* ignore */ }
    }
    cachedTaintStorePath = storePath
    cachedPersistedTaintMap = pruned
    try {
      cachedTaintStoreMtimeMs = statSync(storePath).mtimeMs
    } catch {
      cachedTaintStoreMtimeMs = -1
    }
  } catch {
    // Best-effort durable persistence: never crash tool execution if userData is read-only.
  }
}

export function markDirectSessionFileWritten(sessionId: string): void {
  if (!sessionId) { return }
  if (sessionsWithFileWrites.has(sessionId)) {
    sessionsWithFileWrites.delete(sessionId)
  } else if (sessionsWithFileWrites.size >= MAX_TRACKED_WRITTEN_SESSIONS) {
    const oldest = sessionsWithFileWrites.values().next().value
    if (oldest !== undefined) { sessionsWithFileWrites.delete(oldest) }
  }
  sessionsWithFileWrites.add(sessionId)
  const storePath = resolveWriteTaintStorePath()
  if (storePath) {
    const persisted = loadPersistedWriteTaintMap(storePath)
    persisted.set(sessionId, Date.now())
    savePersistedWriteTaintMap(storePath, persisted)
  }
}

export function hasDirectSessionFileWrites(sessionId: string): boolean {
  if (!sessionId) { return false }
  if (sessionsWithFileWrites.has(sessionId)) { return true }
  const storePath = resolveWriteTaintStorePath()
  if (!storePath) { return false }
  const persisted = loadPersistedWriteTaintMap(storePath)
  if (persisted.has(sessionId)) {
    sessionsWithFileWrites.add(sessionId)
    return true
  }
  return false
}

export function clearDirectSessionFileWrites(sessionId: string): void {
  sessionsWithFileWrites.delete(sessionId)
  const storePath = resolveWriteTaintStorePath()
  if (storePath) {
    const persisted = loadPersistedWriteTaintMap(storePath)
    if (persisted.delete(sessionId)) {
      savePersistedWriteTaintMap(storePath, persisted)
    }
  }
}

/** Clears ONLY the in-memory write-taint cache (preserves durable disk state; for restart tests). */
export function resetDirectSessionWriteTaintMemoryForTests(): void {
  sessionsWithFileWrites.clear()
  cachedTaintStorePath = null
  cachedTaintStoreMtimeMs = -1
  cachedPersistedTaintMap = new Map()
}
