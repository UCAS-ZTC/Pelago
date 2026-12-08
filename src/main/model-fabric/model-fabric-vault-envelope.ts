// Pure envelope codec and slot validation for the encrypted Model Fabric API key vault.
import {
  isSafeModelFabricKeyId,
  isSafeModelFabricProviderId
} from '../../shared/model-fabric/model-fabric-schemas'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import { isAllZeroBytes } from './lastgood-json-file'

export const VAULT_ENVELOPE_PREFIX = 'pelago-model-fabric-v1:'
export const VAULT_ENCRYPTED_HEAD = `${VAULT_ENVELOPE_PREFIX}encrypted:`
export const VAULT_PLAINTEXT_HEAD = `${VAULT_ENVELOPE_PREFIX}plaintext:`
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/

export type VaultPayload = { version: 1; keys: Record<string, string> }

export class ModelFabricVaultError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ModelFabricVaultError'
  }
}

export const emptyVaultKeys = (): Record<string, string> =>
  Object.create(null) as Record<string, string>

export function vaultSlotOf(providerId: string, keyId: string): string {
  if (!isSafeModelFabricProviderId(providerId) || !isSafeModelFabricKeyId(keyId)) {
    throw new ModelFabricVaultError('Invalid providerId or keyId for vault slot.')
  }
  return `${providerId}:${keyId}`
}

function isValidSlotKey(slot: string): boolean {
  const sep = slot.indexOf(':')
  if (sep === -1 || slot.includes(':', sep + 1)) {
    return false
  }
  return (
    isSafeModelFabricProviderId(slot.slice(0, sep)) && isSafeModelFabricKeyId(slot.slice(sep + 1))
  )
}

function parseVaultPayload(jsonText: string): VaultPayload {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    // Never forward V8 SyntaxError snippets that could contain decrypted API keys.
    throw new ModelFabricVaultError('Vault payload JSON is malformed.')
  }
  const rec = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  if (
    !rec ||
    rec.version !== 1 ||
    !rec.keys ||
    typeof rec.keys !== 'object' ||
    Array.isArray(rec.keys)
  ) {
    throw new ModelFabricVaultError('Vault payload schema is invalid.')
  }
  const clean = emptyVaultKeys()
  for (const [k, v] of Object.entries(rec.keys as Record<string, unknown>)) {
    if (!isValidSlotKey(k) || typeof v !== 'string' || v.length === 0) {
      throw new ModelFabricVaultError('Vault payload contains an invalid key entry.')
    }
    clean[k] = v
  }
  return { version: 1, keys: clean }
}

export function decodeVaultEnvelope(raw: Buffer): {
  kind: 'encrypted' | 'plaintext'
  payload: VaultPayload
} {
  if (raw.length === 0 || isAllZeroBytes(raw)) {
    throw new ModelFabricVaultError('Vault file is empty or zero-filled.')
  }
  const text = raw.toString('utf8')
  const kind = text.startsWith(VAULT_ENCRYPTED_HEAD)
    ? 'encrypted'
    : text.startsWith(VAULT_PLAINTEXT_HEAD)
      ? 'plaintext'
      : null
  if (!kind) {
    throw new ModelFabricVaultError('Vault envelope header malformed.')
  }
  const body = text.slice(
    kind === 'encrypted' ? VAULT_ENCRYPTED_HEAD.length : VAULT_PLAINTEXT_HEAD.length
  )
  if (body.length === 0 || body.length % 4 !== 0 || !STRICT_BASE64_RE.test(body)) {
    throw new ModelFabricVaultError('Vault envelope base64 payload is corrupted.')
  }
  const bytes = Buffer.from(body, 'base64')
  if (kind === 'plaintext') {
    return { kind, payload: parseVaultPayload(bytes.toString('utf8')) }
  }
  const store = getSecretStore()
  if (!store.isEncryptionAvailable()) {
    throw new ModelFabricVaultError(
      'OS secret encryption is unavailable; sealed keys cannot be decrypted.'
    )
  }
  return { kind, payload: parseVaultPayload(store.decryptString(bytes)) }
}

export function encodeVaultEnvelope(payload: VaultPayload): string {
  const json = JSON.stringify({ version: 1, keys: payload.keys })
  const store = getSecretStore()
  if (store.isEncryptionAvailable()) {
    return `${VAULT_ENCRYPTED_HEAD}${store.encryptString(json).toString('base64')}`
  }
  console.warn('[model-fabric] OS secret encryption unavailable — storing vault envelope unsealed')
  return `${VAULT_PLAINTEXT_HEAD}${Buffer.from(json, 'utf8').toString('base64')}`
}
