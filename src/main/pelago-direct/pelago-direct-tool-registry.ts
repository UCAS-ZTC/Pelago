// Single-source-of-truth declarative tool registry for Pelago Direct built-in & collaboration tools (R1-19).
import { posix } from 'node:path'
import { isPelagoDataDirName } from '../../shared/app-lifecycle/pelago-data-places'
import {
  BUILTIN_DIRECT_TOOL_DESCRIPTORS,
  type DirectToolAccessKind,
  type DirectToolDescriptor
} from './pelago-direct-tool-descriptors'

export type { DirectToolAccessKind, DirectToolDescriptor }

export {
  clearDirectSessionFileWrites,
  hasDirectSessionFileWrites,
  markDirectSessionFileWritten,
  resetDirectSessionWriteTaintMemoryForTests
} from './pelago-direct-session-write-taint'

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
  '.ssh', '.aws', '.kube', '.docker', '.gnupg',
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

/** Unified workspace sensitive-credential path classifier (canonicalizes traversal segments; blocks `.env*` except templates, keys, Pelago's data folders, `.git/config`, `.git/FETCH_HEAD`, DBs). */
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
      isPelagoDataDirName(seg) ||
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
