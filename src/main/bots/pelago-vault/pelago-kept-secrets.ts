// Passwords and keys taken out of what the owner pasted, before the text went to the chat. Each waits under a code
// until a tool takes it over. Nobody can list or read them; only the host turns a code back into its value.
import { randomBytes } from 'node:crypto'
import type { PelagoKeptSecretKind } from '../../../shared/ztc-bots/pelago-company-tool'
import { privateKeyLines } from './pelago-credential-vault-computer'
import { PelagoCredentialVaultError, type VaultEnvelopePayload } from './pelago-credential-vault-io'

export const KEPT_SECRET_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_KEPT_SECRETS = 40

export type KeptSecret = {
  ref: string
  kind: PelagoKeptSecretKind
  value: string
  /** The hosts named in the text it came from. */
  hosts: string[]
  createdAt: number
}

/** What is known of a code without its value. */
export type KeptSecretMeta = Pick<KeptSecret, 'ref' | 'kind' | 'hosts'>

const LETTERS = '0123456789abcdefghijklmnopqrstuvwxyz'

function newRef(taken: ReadonlySet<string>): string {
  for (;;) {
    const bytes = randomBytes(7)
    const ref = `k${bytes[0]! % 10}${[...bytes.subarray(1)].map((byte) => LETTERS[byte % LETTERS.length]).join('')}`
    if (!taken.has(ref)) {
      return ref
    }
  }
}

export const isLiveKeptSecret = (secret: KeptSecret, now: number): boolean =>
  now - secret.createdAt < KEPT_SECRET_TTL_MS

/** True when something was too old and went. */
export function pruneKeptSecrets(payload: VaultEnvelopePayload, now: number): boolean {
  const live = payload.kept.filter((secret) => isLiveKeptSecret(secret, now))
  const isChanged = live.length !== payload.kept.length
  payload.kept = live
  return isChanged
}

/** Adds them; beyond the limit the oldest go. Answers the codes in the order given. */
export function keepSecretsIn(
  payload: VaultEnvelopePayload,
  input: { secrets: readonly { kind: PelagoKeptSecretKind; value: string }[]; hosts: readonly string[] },
  now: number
): string[] {
  pruneKeptSecrets(payload, now)
  const taken = new Set(payload.kept.map(({ ref }) => ref))
  const hosts = [...new Set(input.hosts.map((host) => host.trim().toLowerCase()).filter(Boolean))]
  const refs = input.secrets.map(({ kind, value }) => {
    const ref = newRef(taken)
    taken.add(ref)
    payload.kept.push({ ref, kind, value, hosts, createdAt: now })
    return ref
  })
  payload.kept = payload.kept.slice(-MAX_KEPT_SECRETS)
  return refs
}

export function dropKeptSecretsIn(payload: VaultEnvelopePayload, refs: readonly string[]): number {
  const before = payload.kept.length
  payload.kept = payload.kept.filter(({ ref }) => !refs.includes(ref))
  return before - payload.kept.length
}

export function keptSecretIn(payload: VaultEnvelopePayload, ref: string, now: number): KeptSecret {
  const found = payload.kept.find((secret) => secret.ref === ref && isLiveKeptSecret(secret, now))
  if (!found) {
    throw new PelagoCredentialVaultError(
      'not_found',
      `Nothing is kept under the code ${ref}: it was used already, dropped, or older than 7 days. Paste the password again.`
    )
  }
  return found
}

export function keptSecretValues(payload: VaultEnvelopePayload): string[] {
  return payload.kept.flatMap(({ value }) => [value.trim(), ...privateKeyLines(value)])
}
