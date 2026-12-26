import { createHash } from 'node:crypto'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'

/** Maximum safe POSIX `sockaddr_un.sun_path` length on macOS (104 bytes including NUL). */
export const MAX_UNIX_SOCKET_PATH_BYTES = 103
const PIPE_HASH_PREFIX_LENGTH = 16

export type ChannelIsolationIdentity = {
  userId?: string
  sessionId?: string
  channelId?: string
  workspaceId?: string
  profileId?: string
}

export type ComputedChannelIsolation = {
  /** Full 40-character lowercase SHA-1 hex digest. */
  sha1: string
  /** 16-character deterministic prefix suitable for short pipe and socket names. */
  shortHash: string
  /** Canonical normalized key string before hashing. */
  canonicalKey: string
}

export function resolveCurrentUserScope(): string {
  try {
    const info = userInfo()
    if (typeof info.uid === 'number' && info.uid >= 0) {
      return `uid:${info.uid}`
    }
    if (info.username) {
      return `user:${info.username.toLowerCase()}`
    }
  } catch {
    // Fall back to environment variables when OS user info is unavailable.
  }
  const envUser = process.env.USER ?? process.env.USERNAME ?? 'default'
  return `user:${envUser.toLowerCase()}`
}

/**
 * Produces a deterministic SHA-1 isolation digest from user, session, channel, workspace, and
 * profile identity so parallel sessions and multi-user hosts never collide on pipe/socket names.
 */
export function computeChannelIsolationHash(
  identity: ChannelIsolationIdentity
): ComputedChannelIsolation {
  const parts = [
    normalizeSegment(identity.userId ?? resolveCurrentUserScope()),
    normalizeSegment(identity.profileId ?? 'default'),
    normalizeSegment(identity.workspaceId ?? 'global'),
    normalizeSegment(identity.sessionId ?? 'default'),
    normalizeSegment(identity.channelId ?? 'primary')
  ]
  const canonicalKey = parts.join('\0')
  const sha1 = createHash('sha1').update(canonicalKey, 'utf8').digest('hex')
  return {
    sha1,
    shortHash: sha1.slice(0, PIPE_HASH_PREFIX_LENGTH),
    canonicalKey
  }
}

/** Deterministic Windows named pipe path (`\\.\pipe\pelago-cu-<sha1-16>`). */
export function buildWindowsIsolatedPipeName(identity: ChannelIsolationIdentity): string {
  const { shortHash } = computeChannelIsolationHash(identity)
  return `\\\\.\\pipe\\pelago-cu-${shortHash}`
}

/** Deterministic Unix domain socket path bounded within macOS `sun_path` limits. */
export function buildUnixIsolatedSocketPath(
  identity: ChannelIsolationIdentity,
  baseDir: string = tmpdir()
): string {
  const { shortHash } = computeChannelIsolationHash(identity)
  const fileName = `pelago-cu-${shortHash}.sock`
  const candidate = join(baseDir, fileName)
  if (Buffer.byteLength(candidate, 'utf8') <= MAX_UNIX_SOCKET_PATH_BYTES) {
    return candidate
  }
  return join('/tmp', fileName)
}

/** Platform-appropriate isolated endpoint path (named pipe on win32, unix socket elsewhere). */
export function buildIsolatedEndpointPath(
  identity: ChannelIsolationIdentity,
  options: { platform?: NodeJS.Platform; baseDir?: string } = {}
): string {
  const platform = options.platform ?? process.platform
  return platform === 'win32'
    ? buildWindowsIsolatedPipeName(identity)
    : buildUnixIsolatedSocketPath(identity, options.baseDir)
}

export type IsolatedChannelEntry<T> = {
  channelKey: string
  endpoint: string
  identity: ChannelIsolationIdentity
  connection: T
  createdAt: number
  lastUsedAt: number
}

/**
 * Multi-channel session/connection registry keyed by deterministic SHA-1 isolation hashes.
 * Ensures each session/channel owns an isolated transport that cannot clobber sibling sessions.
 */
export class IsolatedChannelPool<T> {
  private readonly channels = new Map<string, IsolatedChannelEntry<T>>()

  constructor(
    private readonly options: {
      platform?: NodeJS.Platform
      baseDir?: string
      now?: () => number
      onDispose?: (entry: IsolatedChannelEntry<T>) => void
    } = {}
  ) {}

  acquire(
    identity: ChannelIsolationIdentity,
    factory: (endpoint: string, channelKey: string) => T
  ): IsolatedChannelEntry<T> {
    const { sha1 } = computeChannelIsolationHash(identity)
    const now = (this.options.now ?? Date.now)()
    const existing = this.channels.get(sha1)
    if (existing) {
      existing.lastUsedAt = now
      return existing
    }
    const endpoint = buildIsolatedEndpointPath(identity, {
      platform: this.options.platform,
      baseDir: this.options.baseDir
    })
    const entry: IsolatedChannelEntry<T> = {
      channelKey: sha1,
      endpoint,
      identity: { ...identity },
      connection: factory(endpoint, sha1),
      createdAt: now,
      lastUsedAt: now
    }
    this.channels.set(sha1, entry)
    return entry
  }

  get(identity: ChannelIsolationIdentity): IsolatedChannelEntry<T> | undefined {
    const { sha1 } = computeChannelIsolationHash(identity)
    return this.channels.get(sha1)
  }

  has(identity: ChannelIsolationIdentity): boolean {
    return this.get(identity) !== undefined
  }

  size(): number {
    return this.channels.size
  }

  listChannels(): IsolatedChannelEntry<T>[] {
    return [...this.channels.values()]
  }

  disposeChannel(identity: ChannelIsolationIdentity): boolean {
    const { sha1 } = computeChannelIsolationHash(identity)
    const entry = this.channels.get(sha1)
    if (!entry) {
      return false
    }
    this.channels.delete(sha1)
    this.options.onDispose?.(entry)
    return true
  }

  evictIdle(maxIdleMs: number): number {
    const now = (this.options.now ?? Date.now)()
    let evicted = 0
    for (const [key, entry] of this.channels) {
      if (now - entry.lastUsedAt >= maxIdleMs) {
        this.channels.delete(key)
        this.options.onDispose?.(entry)
        evicted += 1
      }
    }
    return evicted
  }

  disposeAll(): void {
    for (const entry of this.channels.values()) {
      this.options.onDispose?.(entry)
    }
    this.channels.clear()
  }
}

function normalizeSegment(raw: string): string {
  return raw.trim().replaceAll('\0', '')
}
