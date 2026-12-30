// Single-source-of-truth declarative tool registry for Pelago Direct built-in & collaboration tools (R1-19).
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  BUILTIN_DIRECT_TOOL_DESCRIPTORS,
  type DirectToolAccessKind,
  type DirectToolDescriptor
} from './pelago-direct-tool-descriptors'

export type { DirectToolAccessKind, DirectToolDescriptor }

export class DirectToolRegistry {
  private readonly byName = new Map<string, DirectToolDescriptor>()

  constructor(initial: readonly DirectToolDescriptor[] = []) {
    for (const d of initial) {
      this.byName.set(d.name, d)
    }
  }

  register(descriptor: DirectToolDescriptor): this {
    this.byName.set(descriptor.name, descriptor)
    return this
  }

  get(name: string): DirectToolDescriptor | undefined { return this.byName.get(name) }
  has(name: string): boolean { return this.byName.has(name) }
  list(): DirectToolDescriptor[] { return [...this.byName.values()] }

  namesByPredicate(pred: (d: DirectToolDescriptor) => boolean): ReadonlySet<string> {
    const out = new Set<string>()
    for (const d of this.byName.values()) {
      if (pred(d)) {
        out.add(d.name)
      }
    }
    return out
  }

  isStrictReadOnly(name: string): boolean {
    return this.byName.get(name)?.accessKind === 'strict_read_only'
  }

  isReadOnly(name: string): boolean {
    const kind = this.byName.get(name)?.accessKind
    return kind === 'strict_read_only' || kind === 'read_only'
  }

  isEditTool(name: string): boolean {
    return this.byName.get(name)?.accessKind === 'edit'
  }

  isUntrustedOutput(name: string): boolean {
    return this.byName.get(name)?.untrustedOutput === true
  }
}

export function createDefaultDirectToolRegistry(): DirectToolRegistry {
  return new DirectToolRegistry(BUILTIN_DIRECT_TOOL_DESCRIPTORS)
}

export const defaultDirectToolRegistry: DirectToolRegistry = createDefaultDirectToolRegistry()

const SAFE_ENV_TEMPLATE_NAMES = new Set(['.env.example', '.env.sample', '.env.template'])
const SENSITIVE_GIT_SUBPATHS = new Set(['config', 'credentials', 'hooks', 'fetch_head', 'info', 'modules'])
const SENSITIVE_SECRET_NAMES = new Set([
  '.env', '.envrc', '.npmrc', '.pypirc', '.netrc', '.pgpass', '.gitconfig', '.git-credentials',
  '.orca', '.ssh', '.aws', '.kube', '.docker', '.gnupg',
  'credentials', 'auth.json', 'bot-tool-credentials.json', 'orca-runtime.json',
  'pelago-model-providers.json', 'pelago-web-search-config.json', 'ztc-local-webhook.json'
])
const SENSITIVE_SECRET_PREFIXES = [
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa',
  'bot-tool-credentials', 'pelago-model-fabric-keys', 'pelago-web-search-keys',
  'pelago-credential-vault', 'pelago-im-bridge-keys', 'pelago-a2a-keys',
  'model-fabric-vault', 'pelago-secrets', 'pelago-vault', 'runtime-auth'
]
const SENSITIVE_SECRET_EXTS = [
  '.env', '.pem', '.key', '.p12', '.pfx', '.p8', '.ppk', '.kdbx', '.jks', '.keystore',
  '.sqlite', '.sqlite3', '.sqlite-wal', '.sqlite-shm', '.db', '.db-wal', '.db-shm', '.enc', '.enc.bak'
]

function canonicalizeRelPathForSensitivity(rawPath: string): string {
  const slashNorm = rawPath.replace(/\\/g, '/').trim()
  if (!slashNorm) { return '' }
  return posix.normalize(slashNorm)
}

function normalizeSegmentForSensitivity(seg: string): string {
  const lower = seg.toLowerCase()
  if (lower === '.' || lower === '..') { return lower }
  // Strip Windows NTFS trailing dots/spaces (e.g. `.env.` -> `.env`).
  return lower.replace(/[. ]+$/, '')
}

/** Unified workspace sensitive-credential path classifier (canonicalizes traversal segments; blocks `.env*` except templates, keys, `.orca`, `.git/config`, `.git/FETCH_HEAD`, DBs). */
export function isSensitiveWorkspaceSecretPath(relPath: string): boolean {
  const normalized = canonicalizeRelPathForSensitivity(relPath)
  if (!normalized) { return false }
  const segments = normalized.split('/').filter((s) => s && s !== '.')
  for (let i = 0; i < segments.length; i += 1) {
    const seg = normalizeSegmentForSensitivity(segments[i]!)
    if (!seg || seg === '..') { continue }
    if (seg === '.git') {
      const nextRaw = segments[i + 1]
      const next = nextRaw ? normalizeSegmentForSensitivity(nextRaw) : undefined
      if (!next || SENSITIVE_GIT_SUBPATHS.has(next)) { return true }
      continue
    }
    if (seg.startsWith('.env.')) {
      if (SAFE_ENV_TEMPLATE_NAMES.has(seg)) { continue }
      return true
    }
    if (
      SENSITIVE_SECRET_NAMES.has(seg) ||
      SENSITIVE_SECRET_PREFIXES.some((p) => seg.startsWith(p)) ||
      SENSITIVE_SECRET_EXTS.some((ext) => seg.endsWith(ext))
    ) {
      return true
    }
  }
  return false
}

/** Canonicalizes a relative workspace path for stable approval keys & sensitive-read matching. */
export function normalizeDirectPolicyPath(rawPath: string): string {
  const normalized = canonicalizeRelPathForSensitivity(rawPath)
  if (!normalized || normalized === '.') { return '' }
  return normalized.replace(/^\.\//, '')
}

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
    const raw = readFileSync(storePath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    const sessionsObj =
      parsed && typeof parsed === 'object' && 'sessions' in parsed
        ? (parsed as { sessions?: unknown }).sessions
        : null
    const next = new Map<string, number>()
    const cutoff = Date.now() - PERSISTED_WRITE_TAINT_TTL_MS
    if (sessionsObj && typeof sessionsObj === 'object' && !Array.isArray(sessionsObj)) {
      for (const [id, ts] of Object.entries(sessionsObj as Record<string, unknown>)) {
        if (id && typeof ts === 'number' && Number.isFinite(ts) && ts >= cutoff) {
          next.set(id, ts)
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
    const cutoff = Date.now() - PERSISTED_WRITE_TAINT_TTL_MS
    const entries = [...map.entries()]
      .filter(([, ts]) => ts >= cutoff)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_PERSISTED_WRITTEN_SESSIONS)
    const pruned = new Map(entries)
    mkdirSync(dirname(storePath), { recursive: true })
    const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmpPath, JSON.stringify({ version: 1, sessions: Object.fromEntries(pruned) }), 'utf8')
    try {
      renameSync(tmpPath, storePath)
    } catch {
      // Fallback overwrite on Windows transient lock, removing orphaned temp file.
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
