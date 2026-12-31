// Session-bound local CLI runtime auth tokens isolating bot/agent child shells from the owner token.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import {
  getRuntimeMetadataPath,
  type RuntimeMetadata
} from '../../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { writeSecureJsonFile } from '../../../../shared/secure-storage/secure-file'

const BOT_CLI_TOKEN_PREFIX = 'orca_botcli_'
const BOT_CLI_PROFILES_SUBDIR = 'bot-cli-sessions'
const MAX_BOT_CLI_TOKENS = 2_000

export type BotCliAuthSession =
  | { kind: 'session'; sessionId: string }
  | { kind: 'shared-tool-process'; sessionId: null }
  | { kind: 'workspace'; sessionId: null }

type SingletonBotCliKind = 'shared-tool-process' | 'workspace'

type PublicRuntimeMeta = Omit<RuntimeMetadata, 'authToken'>

type StoredBotCliToken = {
  session: BotCliAuthSession
  token: string
  userDataKey: string
  profileDir: string
  scopeKey: string
}

const liveMetaByUserDataKey = new Map<string, PublicRuntimeMeta>()
const digestByScopeKey = new Map<string, string>()

function removeProfileDirBestEffort(profileDir: string): void {
  if (!profileDir) {
    return
  }
  try {
    rmSync(profileDir, { recursive: true, force: true })
  } catch {
    // Non-fatal cleanup.
  }
}

const singletonTokensByDigest = new Map<string, StoredBotCliToken>()
const tokensByDigest = new BoundedMap<string, StoredBotCliToken>({
  maxEntries: MAX_BOT_CLI_TOKENS,
  onEvict: (stored, digest) => {
    if (digestByScopeKey.get(stored.scopeKey) === digest) {
      digestByScopeKey.delete(stored.scopeKey)
    }
    removeProfileDirBestEffort(stored.profileDir)
  }
})
const activeBotCliAuth = new AsyncLocalStorage<BotCliAuthSession | null>()
const contextBotCliAuth = new WeakMap<object, BotCliAuthSession | null>()

function storedTokenEntries(): Iterable<[string, StoredBotCliToken]> {
  return [...singletonTokensByDigest.entries(), ...tokensByDigest.entries()]
}

export function normalizeUserDataKey(
  userDataPath: string,
  platform: NodeJS.Platform = process.platform
): string {
  if (!userDataPath) {
    return ''
  }
  const resolved = resolve(userDataPath)
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

function digestToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function scopeLabelFor(
  sessionId: string | null,
  singletonKind: SingletonBotCliKind = 'shared-tool-process'
): string {
  return sessionId ? `session:${sessionId}` : singletonKind
}

function scopeKeyFor(
  userDataKey: string,
  sessionId: string | null,
  singletonKind: SingletonBotCliKind = 'shared-tool-process'
): string {
  return `${userDataKey}\0${scopeLabelFor(sessionId, singletonKind)}`
}

function profileDirFor(
  userDataPath: string,
  sessionId: string | null,
  singletonKind: SingletonBotCliKind = 'shared-tool-process'
): string {
  const leaf = createHash('sha256')
    .update(scopeLabelFor(sessionId, singletonKind))
    .digest('hex')
    .slice(0, 24)
  return join(userDataPath, BOT_CLI_PROFILES_SUBDIR, leaf)
}

/** Deterministic isolated runtime profile directory shared across ordinary workspace code chats. */
export function getWorkspaceCliProfileDir(userDataPath: string): string {
  return profileDirFor(resolve(userDataPath), null, 'workspace')
}

function writeProfileFile(profileDir: string, meta: PublicRuntimeMeta, token: string): void {
  writeSecureJsonFile(getRuntimeMetadataPath(profileDir), {
    ...meta,
    authToken: token
  })
}

/** Records live runtime metadata (excluding owner authToken) and refreshes active bot-cli profiles. */
export function registerRuntimeMetadataForBotCli(
  userDataPath: string,
  metadata: RuntimeMetadata
): void {
  const rootKey = normalizeUserDataKey(userDataPath)
  const { authToken: _ownerToken, ...publicMeta } = metadata
  liveMetaByUserDataKey.set(rootKey, publicMeta)
  for (const [, stored] of storedTokenEntries()) {
    if (stored.userDataKey === rootKey && stored.profileDir) {
      try {
        writeProfileFile(stored.profileDir, publicMeta, stored.token)
      } catch {
        // Best-effort refresh for active bot-cli profiles; next seal will re-provision.
      }
    }
  }
}

/** Clears live runtime metadata and invalidates bot-cli tokens bound to `userDataPath`.
 *  When `expectedRuntimeId` is given, only clears if that runtime currently owns the metadata entry. */
export function clearRuntimeMetadataForBotCli(
  userDataPath: string,
  expectedRuntimeId?: string
): void {
  const root = resolve(userDataPath)
  const rootKey = normalizeUserDataKey(userDataPath)
  if (expectedRuntimeId !== undefined) {
    const current = liveMetaByUserDataKey.get(rootKey)
    if (!current || current.runtimeId !== expectedRuntimeId) {
      return
    }
  }
  liveMetaByUserDataKey.delete(rootKey)
  for (const [digest, stored] of storedTokenEntries()) {
    if (stored.userDataKey === rootKey) {
      tokensByDigest.delete(digest)
      singletonTokensByDigest.delete(digest)
      if (digestByScopeKey.get(stored.scopeKey) === digest) {
        digestByScopeKey.delete(stored.scopeKey)
      }
    }
  }
  removeProfileDirBestEffort(join(root, BOT_CLI_PROFILES_SUBDIR))
}

function mintScopedBotCliAuthToken(
  sessionId: string | null,
  userDataPath: string,
  singletonKind: SingletonBotCliKind
): { token: string; session: BotCliAuthSession } {
  const root = userDataPath ? resolve(userDataPath) : ''
  const rootKey = normalizeUserDataKey(userDataPath)
  const scopeKey = scopeKeyFor(rootKey, sessionId, singletonKind)
  const existingDigest = digestByScopeKey.get(scopeKey)
  const existing = existingDigest
    ? (singletonTokensByDigest.get(existingDigest) ?? tokensByDigest.get(existingDigest))
    : undefined
  if (existing) {
    return { token: existing.token, session: existing.session }
  }
  const session: BotCliAuthSession = sessionId
    ? { kind: 'session', sessionId }
    : { kind: singletonKind, sessionId: null }
  const token = `${BOT_CLI_TOKEN_PREFIX}${randomBytes(24).toString('hex')}`
  const digest = digestToken(token)
  const profileDir = root ? profileDirFor(root, sessionId, singletonKind) : ''
  const entry: StoredBotCliToken = { session, token, userDataKey: rootKey, profileDir, scopeKey }
  if (session.kind === 'session') {
    tokensByDigest.set(digest, entry)
  } else {
    singletonTokensByDigest.set(digest, entry)
  }
  digestByScopeKey.set(scopeKey, digest)
  return { token, session }
}

/** Mints a session-bound CLI auth token without touching disk (useful for tests & direct verification). */
export function mintBotCliAuthToken(
  sessionId: string | null,
  userDataPath = ''
): { token: string; session: BotCliAuthSession } {
  return mintScopedBotCliAuthToken(sessionId, userDataPath, 'shared-tool-process')
}

/** Mints the shared least-privilege workspace CLI auth token without touching disk. */
export function mintWorkspaceCliAuthToken(
  userDataPath = ''
): { token: string; session: { kind: 'workspace'; sessionId: null } } {
  const minted = mintScopedBotCliAuthToken(null, userDataPath, 'workspace')
  return {
    token: minted.token,
    session: minted.session as { kind: 'workspace'; sessionId: null }
  }
}

function provisionScopedBotCliRuntimeProfile(
  userDataPath: string,
  sessionId: string | null,
  singletonKind: SingletonBotCliKind
): { token: string; profileDir: string } | null {
  const root = resolve(userDataPath)
  const rootKey = normalizeUserDataKey(userDataPath)
  const meta = liveMetaByUserDataKey.get(rootKey)
  if (!meta) {
    return null
  }
  const { token } = mintScopedBotCliAuthToken(sessionId, root, singletonKind)
  const profileDir = profileDirFor(root, sessionId, singletonKind)
  try {
    writeProfileFile(profileDir, meta, token)
    return { token, profileDir }
  } catch (error) {
    console.warn('[runtime] failed to provision bot-cli runtime profile:', error)
    return null
  }
}

/**
 * Provisions an isolated `orca-runtime.json` with a bot/agent-scoped auth token under
 * `<userDataPath>/bot-cli-sessions/<hash>/` so sealed child shells never receive the owner token.
 * Returns null if no live runtime server has registered metadata for `userDataPath`.
 */
export function provisionBotCliRuntimeProfile(
  userDataPath: string,
  sessionId: string | null
): { token: string; profileDir: string } | null {
  return provisionScopedBotCliRuntimeProfile(userDataPath, sessionId, 'shared-tool-process')
}

/**
 * Provisions the shared isolated `orca-runtime.json` holding a least-privilege `kind: 'workspace'`
 * token under `<userDataPath>/bot-cli-sessions/<hash>/` for verified normal workspace code chats.
 */
export function provisionWorkspaceCliRuntimeProfile(
  userDataPath: string
): { token: string; profileDir: string } | null {
  return provisionScopedBotCliRuntimeProfile(userDataPath, null, 'workspace')
}

/** Verifies a transport `authToken` against active session-bound and singleton bot-cli tokens. */
export function verifyBotCliAuthToken(token: string): BotCliAuthSession | null {
  if (!token.startsWith(BOT_CLI_TOKEN_PREFIX)) {
    return null
  }
  const digest = digestToken(token)
  const stored = singletonTokensByDigest.get(digest) ?? tokensByDigest.get(digest)
  return stored ? stored.session : null
}

/** Revokes all bot-cli auth tokens issued for `sessionId` and removes its isolated profile file. */
export function revokeBotCliAuthSession(sessionId: string): void {
  for (const [digest, stored] of tokensByDigest.entries()) {
    if (stored.session.kind === 'session' && stored.session.sessionId === sessionId) {
      tokensByDigest.delete(digest)
      if (digestByScopeKey.get(stored.scopeKey) === digest) {
        digestByScopeKey.delete(stored.scopeKey)
      }
      removeProfileDirBestEffort(stored.profileDir)
    }
  }
}

/** Runs an RPC dispatch with verified transport-level bot-cli identity bound via AsyncLocalStorage. */
export function runWithBotCliAuth<T>(session: BotCliAuthSession | null, fn: () => T): T {
  return activeBotCliAuth.run(session, fn)
}

/** Returns the active transport-verified bot-cli session for the current async RPC dispatch. */
export function getActiveBotCliAuth(): BotCliAuthSession | null {
  return activeBotCliAuth.getStore() ?? null
}

/** Attaches transport-verified bot-cli identity to an RpcContext object (for tests & bridges). */
export function attachBotCliAuthToContext(
  context: object,
  session: BotCliAuthSession | null
): void {
  contextBotCliAuth.set(context, session)
}

/** Resolves transport-verified bot-cli identity from an RpcContext or the active async dispatch. */
export function getContextBotCliAuth(context: object | undefined): BotCliAuthSession | null {
  if (context && contextBotCliAuth.has(context)) {
    return contextBotCliAuth.get(context) ?? null
  }
  return getActiveBotCliAuth()
}
