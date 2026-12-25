// Encrypted SecretStore-backed token persistence, legacy migration, and active secret scrubber for ZtcLocalWebhookServer.
import { randomBytes, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { getSecretStore, hasSecretStore } from '../../../shared/secure-storage/secret-store'
import { writeFileDurable } from '../../filesystem/durable-file-write'

const CONFIG_FILE = 'ztc-local-webhook.json'
const TOKEN_FILE = 'ztc-local-webhook-token.enc'
const TOKEN_ENCRYPTED_PREFIX = 'ztc-local-webhook-v1:encrypted:'
const TOKEN_UNSEALED_PREFIX = 'ztc-local-webhook-v1:unsealed:'
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/

export const DEFAULT_LOCAL_WEBHOOK_PORT = 47831

export type LocalWebhookConfig = {
  enabled: boolean
  port: number
  token: string
}

type NonSecretWebhookConfig = {
  enabled: boolean
  port: number
}

const activeServerTokens = new Map<object, string>()
const activeDataDirs = new Set<string>()

export function trackActiveWebhookToken(owner: object, token: string, userDataPath: string): void {
  activeServerTokens.set(owner, token)
  if (userDataPath) {
    activeDataDirs.add(userDataPath)
  }
}

export function untrackActiveWebhookToken(owner: object, userDataPath: string): void {
  activeServerTokens.delete(owner)
  if (userDataPath) {
    activeDataDirs.delete(userDataPath)
  }
}

function configPath(userDataPath: string): string {
  return join(userDataPath, CONFIG_FILE)
}

function tokenPath(userDataPath: string): string {
  return join(userDataPath, TOKEN_FILE)
}

async function writeSecureFile(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomUUID()}`
  await writeFileDurable(tmpPath, filePath, content)
  if (process.platform !== 'win32') {
    await chmod(filePath, 0o600).catch(() => undefined)
  }
}

async function saveSealedToken(userDataPath: string, token: string): Promise<void> {
  const file = tokenPath(userDataPath)
  let existingEncrypted = false
  try {
    const prev = await readFile(file, 'utf8')
    existingEncrypted = prev.startsWith(TOKEN_ENCRYPTED_PREFIX)
  } catch {
    // No prior sealed token file.
  }
  const canEncrypt = hasSecretStore() && getSecretStore().isEncryptionAvailable()
  if (existingEncrypted && !canEncrypt) {
    throw new Error('Refusing to downgrade sealed local webhook token while encryption is unavailable.')
  }
  const encoded = canEncrypt
    ? `${TOKEN_ENCRYPTED_PREFIX}${getSecretStore().encryptString(token).toString('base64')}\n`
    : `${TOKEN_UNSEALED_PREFIX}${Buffer.from(token, 'utf8').toString('base64')}\n`
  await writeSecureFile(file, encoded)
}

export async function readSealedWebhookToken(userDataPath: string): Promise<string | null> {
  const file = tokenPath(userDataPath)
  let raw: string
  try {
    raw = (await readFile(file, 'utf8')).trim()
  } catch {
    return null
  }
  if (raw.startsWith(TOKEN_ENCRYPTED_PREFIX)) {
    const b64 = raw.slice(TOKEN_ENCRYPTED_PREFIX.length)
    if (!b64 || b64.length % 4 !== 0 || !STRICT_BASE64_RE.test(b64)) {
      return null
    }
    if (!hasSecretStore()) {
      return null
    }
    const store = getSecretStore()
    if (!store.isEncryptionAvailable()) {
      return null
    }
    const token = store.decryptString(Buffer.from(b64, 'base64')).trim()
    return token.length >= 16 ? token : null
  }
  if (raw.startsWith(TOKEN_UNSEALED_PREFIX)) {
    const b64 = raw.slice(TOKEN_UNSEALED_PREFIX.length)
    if (!b64 || b64.length % 4 !== 0 || !STRICT_BASE64_RE.test(b64)) {
      return null
    }
    const token = Buffer.from(b64, 'base64').toString('utf8').trim()
    if (token.length < 16) {
      return null
    }
    if (hasSecretStore() && getSecretStore().isEncryptionAvailable()) {
      await saveSealedToken(userDataPath, token).catch(() => undefined)
    }
    return token
  }
  return null
}

async function saveNonSecretConfig(
  userDataPath: string,
  config: NonSecretWebhookConfig
): Promise<void> {
  await writeSecureFile(
    configPath(userDataPath),
    `${JSON.stringify({ enabled: config.enabled, port: config.port }, null, 2)}\n`
  )
}

export async function saveLocalWebhookConfig(
  userDataPath: string,
  config: LocalWebhookConfig
): Promise<void> {
  await saveSealedToken(userDataPath, config.token)
  await saveNonSecretConfig(userDataPath, { enabled: config.enabled, port: config.port })
}

export async function readExistingLocalWebhookConfig(
  userDataPath: string
): Promise<LocalWebhookConfig | null> {
  const file = configPath(userDataPath)
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  const obj = parsed as Partial<LocalWebhookConfig>
  const enabled = obj.enabled === true
  const port =
    typeof obj.port === 'number' && Number.isInteger(obj.port) && obj.port >= 0
      ? obj.port
      : DEFAULT_LOCAL_WEBHOOK_PORT

  // Seamless migration from legacy plaintext `ztc-local-webhook.json`: seal token & strip off JSON.
  if (typeof obj.token === 'string' && obj.token.length >= 16) {
    const migrated: LocalWebhookConfig = { enabled, port, token: obj.token }
    await saveLocalWebhookConfig(userDataPath, migrated)
    return migrated
  }

  const sealedToken = await readSealedWebhookToken(userDataPath)
  if (!sealedToken) {
    return null
  }
  return { enabled, port, token: sealedToken }
}

export async function readOrCreateLocalWebhookConfig(
  userDataPath: string
): Promise<LocalWebhookConfig> {
  const existing = await readExistingLocalWebhookConfig(userDataPath)
  if (existing) {
    return existing
  }
  const fresh: LocalWebhookConfig = {
    enabled: false,
    port: DEFAULT_LOCAL_WEBHOOK_PORT,
    token: randomBytes(24).toString('hex')
  }
  await saveLocalWebhookConfig(userDataPath, fresh)
  return fresh
}

/** Collects all active local webhook bearer tokens for global secret scrubbing across tools/diffs/IM. */
export async function collectZtcLocalWebhookSecrets(): Promise<string[]> {
  const secrets = new Set<string>()
  for (const token of activeServerTokens.values()) {
    if (token.trim().length >= 16) {
      secrets.add(token.trim())
    }
  }
  const dirsToCheck = new Set<string>(activeDataDirs)
  if (hasAppEnvironment()) {
    try {
      const envDir = getAppEnvironment().getPath('userData')
      if (envDir) {
        dirsToCheck.add(envDir)
      }
    } catch {
      // Non-fatal.
    }
  }
  for (const dir of dirsToCheck) {
    try {
      const token = await readSealedWebhookToken(dir)
      if (token && token.trim().length >= 16) {
        secrets.add(token.trim())
      }
    } catch {
      // Non-fatal.
    }
  }
  return [...secrets]
}
