// Encrypted envelope, strong-sealing check, metadata projection, and atomic file persistence for Pelago Credential Vault.
import { readFile, rm, stat } from 'node:fs/promises'
import { getSecretStore, type SecretSealing } from '../../../shared/secure-storage/secret-store'
import {
  isOAuth2VaultAuthScheme,
  matchesVaultAllowedHost,
  normalizeStandingCalls,
  normalizeVaultProxyConfig,
  type PelagoCredentialVaultAuditEntry,
  type PelagoCredentialVaultSecretFields,
  type PelagoCredentialVaultSummary,
  type PelagoVaultToolServer,
  type PelagoVaultUpsertInput
} from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { hardenCredentialFile, stageCredentialFile } from '../../credentials/credential-file-io'
import type { KeptSecret } from './pelago-kept-secrets'
import { nextVaultComputer, privateKeyLines } from './pelago-credential-vault-computer'

const VAULT_HEADER = 'PELAGO-CRED-VAULT-ENC-V1\n'
const MAX_VAULT_BYTES = 4 * 1024 * 1024
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export type StoredVaultEntry = PelagoCredentialVaultSummary & PelagoCredentialVaultSecretFields
/** What the host itself may set beyond the owner's form. */
export type VaultUpsertInput = PelagoVaultUpsertInput & { toolServer?: PelagoVaultToolServer }

export type VaultEnvelopePayload = {
  version: 1
  entries: StoredVaultEntry[]
  audits: PelagoCredentialVaultAuditEntry[]
  /** Not yet taken over by a tool; absent in files of older versions. */
  kept: KeptSecret[]
}

export type PelagoCredentialVaultErrorCode =
  | 'encryption_unavailable' | 'payment_blocked' | 'not_found' | 'limit' | 'corrupt' | 'validation'

export class PelagoCredentialVaultError extends Error {
  readonly code: PelagoCredentialVaultErrorCode
  constructor(code: PelagoCredentialVaultErrorCode, message: string) {
    super(message)
    this.name = 'PelagoCredentialVaultError'
    this.code = code
  }
}

export function emptyVaultPayload(): VaultEnvelopePayload {
  return { version: 1, entries: [], audits: [], kept: [] }
}

/** Verifies real OS keychain / DPAPI sealing; rejects weak basic_text, mock keychains, and protection gaps. */
export function checkStrongVaultSealing(): { available: boolean; protection: SecretSealing | null; reason?: string } {
  const store = getSecretStore()
  if (!store.isEncryptionAvailable()) {
    return { available: false, protection: null, reason: 'OS keychain / DPAPI encryption is unavailable on this host.' }
  }
  if (store.mockKeychain?.()) {
    return {
      available: false,
      protection: { kind: 'none', reason: 'Mock keychain mode is active.' },
      reason: 'OS encryption is running in mock keychain mode; refusing to unlock vault.'
    }
  }
  const gap = store.describeProtectionGap()
  const sealing = store.describeSealing?.()
  if (gap || !sealing || sealing.kind !== 'os-keychain') {
    const detail =
      gap ??
      (sealing?.kind === 'none'
        ? sealing.reason
        : sealing?.kind === 'host-key'
          ? sealing.warning
          : 'OS keychain sealing backend could not be verified.')
    return { available: false, protection: sealing ?? { kind: 'none', reason: detail }, reason: detail }
  }
  return { available: true, protection: sealing }
}

function assertStrongVaultSealing(): void {
  const check = checkStrongVaultSealing()
  if (!check.available) {
    throw new PelagoCredentialVaultError(
      'encryption_unavailable',
      check.reason ??
        'OS keychain / DPAPI encryption is unavailable. Refusing to access credentials unencrypted.'
    )
  }
}

function encodeEncrypted(payload: VaultEnvelopePayload): Buffer {
  assertStrongVaultSealing()
  const cipher = getSecretStore().encryptString(JSON.stringify(payload)).toString('base64')
  return Buffer.from(`${VAULT_HEADER}${cipher}\n`, 'utf8')
}

function decodeEncrypted(raw: Buffer): VaultEnvelopePayload {
  const text = raw.toString('utf8')
  if (!text.startsWith(VAULT_HEADER)) {
    throw new PelagoCredentialVaultError(
      'corrupt',
      'Unrecognized encrypted credential vault format.'
    )
  }
  assertStrongVaultSealing()
  const b64 = text.slice(VAULT_HEADER.length).trim()
  let parsed: Partial<VaultEnvelopePayload> | null = null
  try {
    const plain = getSecretStore().decryptString(Buffer.from(b64, 'base64'))
    parsed = JSON.parse(plain, (key, value) =>
      FORBIDDEN_JSON_KEYS.has(key) ? undefined : value
    ) as Partial<VaultEnvelopePayload>
  } catch {
    throw new PelagoCredentialVaultError('corrupt', 'Could not decrypt or parse credential vault.')
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.version !== 1 ||
    !Array.isArray(parsed.entries)
  ) {
    throw new PelagoCredentialVaultError('corrupt', 'Credential vault payload is malformed.')
  }
  return {
    version: 1,
    entries: parsed.entries,
    audits: Array.isArray(parsed.audits) ? parsed.audits : [],
    kept: Array.isArray(parsed.kept) ? parsed.kept : []
  }
}

async function readBounded(filePath: string): Promise<Buffer | null> {
  try {
    const info = await stat(filePath)
    if (info.size > MAX_VAULT_BYTES) {
      throw new PelagoCredentialVaultError('corrupt', 'Credential vault file exceeds size limit.')
    }
    return await readFile(filePath)
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      return null
    }
    throw err
  }
}

export async function readEncryptedVaultPayload(
  vaultPath: string,
  bakPath: string
): Promise<{ payload: VaultEnvelopePayload; raw: Buffer | null }> {
  const raw = await readBounded(vaultPath)
  if (!raw) {
    const bak = await readBounded(bakPath).catch(() => null)
    if (bak) {
      await hardenCredentialFile(bakPath).catch(() => undefined)
      return { payload: decodeEncrypted(bak), raw: bak }
    }
    return { payload: emptyVaultPayload(), raw: null }
  }
  await hardenCredentialFile(vaultPath)
  try {
    return { payload: decodeEncrypted(raw), raw }
  } catch (primaryErr) {
    if (primaryErr instanceof PelagoCredentialVaultError && primaryErr.code === 'encryption_unavailable') {
      throw primaryErr
    }
    const bak = await readBounded(bakPath).catch(() => null)
    if (bak) {
      await hardenCredentialFile(bakPath).catch(() => undefined)
      return { payload: decodeEncrypted(bak), raw: bak }
    }
    throw primaryErr
  }
}

export function collectEntrySecretValues(
  entry: PelagoCredentialVaultSecretFields,
  minLength = 6
): string[] {
  const out = new Set<string>()
  for (const candidate of [entry.secretValue, entry.secondarySecret, entry.recoveryNotes]) {
    const trimmed = candidate?.trim() ?? ''
    if (trimmed.length >= minLength) {
      out.add(trimmed)
    }
    for (const line of privateKeyLines(trimmed)) {
      out.add(line)
    }
  }
  if (entry.recoveryNotes) {
    for (const line of entry.recoveryNotes.split(/[\r\n]+/)) {
      const trimmed = line.trim()
      if (trimmed.length >= Math.max(minLength, 8)) {
        out.add(trimmed)
      }
    }
  }
  return [...out]
}

export function buildUpsertedVaultEntry(
  input: VaultUpsertInput,
  existing: StoredVaultEntry | null,
  newId: string,
  now: number
): { nextEntry: StoredVaultEntry; aclChanged: boolean; secretsMutated: boolean } {
  const visibility = input.visibility ?? existing?.visibility ?? 'owner_only'
  const authorizedDepartmentIds =
    visibility === 'departments'
      ? [...new Set(input.authorizedDepartmentIds ?? existing?.authorizedDepartmentIds ?? [])]
      : []
  const authorizedBotIds =
    visibility === 'bots'
      ? [...new Set(input.authorizedBotIds ?? existing?.authorizedBotIds ?? [])]
      : []
  const normSecret = (incoming: string | null | undefined, prev: string | null): string | null =>
    incoming === undefined ? prev : incoming === null || incoming.length === 0 ? null : incoming
  const normRecovery = (incoming: string | null | undefined, prev: string | null): string | null =>
    incoming === undefined
      ? prev
      : incoming === null || incoming.trim().length === 0
        ? null
        : incoming
  const secretValue = normSecret(input.secretValue, existing?.secretValue ?? null)
  const recoveryNotes = normRecovery(input.recoveryNotes, existing?.recoveryNotes ?? null)
  const alias =
    input.alias !== undefined ? input.alias?.trim().toLowerCase() || null : (existing?.alias ?? null)
  let proxy: ReturnType<typeof normalizeVaultProxyConfig>
  let server: ReturnType<typeof nextVaultComputer>
  try {
    proxy = normalizeVaultProxyConfig(input.proxy, existing?.proxy ?? null)
    server = nextVaultComputer(input, existing, proxy !== null)
  } catch (err) {
    throw new PelagoCredentialVaultError(
      'validation',
      err instanceof Error ? err.message : 'Invalid controlled proxy configuration.'
    )
  }
  const { computer } = server
  const secondarySecret = normSecret(
    input.secondarySecret,
    server.isOther ? null : (existing?.secondarySecret ?? null)
  )
  const loginIdentifier = (
    computer?.user ?? input.loginIdentifier ?? existing?.loginIdentifier ?? ''
  ).trim()
  if (!loginIdentifier && proxy && (proxy.authScheme === 'basic' || isOAuth2VaultAuthScheme(proxy.authScheme))) {
    throw new PelagoCredentialVaultError('validation', 'Account / App ID is required for this way of sending the key.')
  }
  const howToUse = (input.howToUse === undefined ? existing?.howToUse : input.howToUse)?.trim() || null
  const standingCalls = proxy
    ? normalizeStandingCalls(input.standingCalls ?? existing?.standingCalls ?? [], (url) =>
        matchesVaultAllowedHost(url, proxy.allowedHosts, proxy.allowPrivateNetwork)
      )
    : []
  const toolServer = input.toolServer ?? existing?.toolServer
  const nextEntry: StoredVaultEntry = {
    id: existing?.id ?? input.id ?? newId,
    ...(alias ? { alias } : {}),
    label: input.label.trim(),
    category: input.category,
    serviceName: input.serviceName.trim(),
    loginIdentifier,
    url: input.url !== undefined ? input.url?.trim() || null : (existing?.url ?? null),
    notesNonSecret:
      input.notesNonSecret !== undefined
        ? input.notesNonSecret?.trim() || null
        : (existing?.notesNonSecret ?? null),
    ...(howToUse ? { howToUse } : {}),
    tags:
      input.tags !== undefined
        ? [...new Set(input.tags.map((tag) => tag.trim()).filter(Boolean))]
        : (existing?.tags ?? []),
    visibility,
    authorizedDepartmentIds,
    authorizedBotIds,
    ...(proxy ? { proxy } : {}),
    ...(standingCalls.length > 0 ? { standingCalls } : {}),
    ...(toolServer ? { toolServer } : {}),
    ...(computer ? { computer } : {}),
    secretValue,
    secondarySecret,
    recoveryNotes,
    hasSecret: Boolean(secretValue),
    hasSecondarySecret: Boolean(secondarySecret),
    hasRecoveryNotes: Boolean(recoveryNotes),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  }
  const aclChanged =
    existing !== null &&
    (existing.visibility !== nextEntry.visibility ||
      existing.authorizedDepartmentIds.join(',') !== nextEntry.authorizedDepartmentIds.join(',') ||
      existing.authorizedBotIds.join(',') !== nextEntry.authorizedBotIds.join(',') ||
      JSON.stringify([existing.proxy ?? null, existing.standingCalls ?? [], existing.computer ?? null]) !==
        JSON.stringify([nextEntry.proxy ?? null, standingCalls, computer]))
  const secretsMutated =
    existing !== null &&
    (existing.secretValue !== nextEntry.secretValue ||
      existing.secondarySecret !== nextEntry.secondarySecret ||
      existing.recoveryNotes !== nextEntry.recoveryNotes)
  return { nextEntry, aclChanged, secretsMutated }
}

export async function writeEncryptedVaultPayload(
  vaultPath: string,
  bakPath: string,
  payload: VaultEnvelopePayload,
  priorRaw: Buffer | null,
  options: { purgePriorBackup?: boolean } = {}
): Promise<void> {
  if (payload.entries.length === 0 && payload.audits.length === 0 && payload.kept.length === 0) {
    await rm(vaultPath, { force: true })
    await rm(bakPath, { force: true })
    return
  }
  const nextBuf = encodeEncrypted(payload)
  if (priorRaw && !options.purgePriorBackup) {
    await stageCredentialFile(bakPath, priorRaw, { durable: true, createDirectory: true })
  }
  await stageCredentialFile(vaultPath, nextBuf, { durable: true, createDirectory: true })
  if (options.purgePriorBackup) {
    await rm(bakPath, { force: true })
  }
}
